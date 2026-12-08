/**
 * Pacing the submission queue to GitHub's limits, so a rush of submissions makes pull requests
 * slower rather than failing them.
 *
 * GitHub allows an App about 500 "content-creating" requests an hour (and 80 a minute). Each
 * submission costs a few writes plus one per photo (`writesFor`). The queue consumer runs one
 * message at a time; before opening a pull request it books the next free slot in a shared budget
 * (`GITHUB_WRITES_PER_HOUR`, default 400, leaving room for the daily listing checks and cleanup).
 * A message whose slot is later goes back on the queue, delayed until then, and keeps its slot, so
 * submissions are handled in the order they were booked and each one only wakes up once or twice.
 *
 * When GitHub limits us anyway, everything pauses until it says we may carry on (`pause`). Waiting
 * for a slot or a pause never counts as a failed attempt; only real errors do (jobs.ts).
 *
 * State is one small KV value (`github:pace`). The consumer runs one message at a time, so there's
 * no race on it; KV reads see the writes made in the same place.
 */
import type { KVLike } from './env.ts';

export interface Pace {
  /** When the next submission may start (ms since the epoch). */
  nextFreeAt: number;
  /** GitHub asked us to stop until then. */
  pausedUntil: number;
  /** Pauses in a row without a success in between: each doubles the wait GitHub didn't specify. */
  pauses: number;
}

export const DEFAULT_WRITES_PER_HOUR = 400;
/** Queues can delay a message by at most 12 hours; longer waits are done in steps. */
export const MAX_DELAY_SECONDS = 12 * 60 * 60;
const KEY = 'github:pace';
const HOUR = 3_600_000;

/** GitHub writes to open one submission's pull request: a blob per photo, then tree, commit, branch, pull request and labels, plus one spare. */
export const writesFor = (photos: number) => photos + 6;

export const writesPerHour = (value: string | undefined) => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_WRITES_PER_HOUR;
};

const EMPTY: Pace = { nextFreeAt: 0, pausedUntil: 0, pauses: 0 };
/** Used when there's no KV (local tests of other parts); one Worker instance only. */
let memory: Pace = { ...EMPTY };

export async function readPace(kv: KVLike | undefined): Promise<Pace> {
  if (!kv) return { ...memory };
  try {
    const v = JSON.parse((await kv.get(KEY)) ?? '{}') as Partial<Pace>;
    const num = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : 0);
    return { nextFreeAt: num(v.nextFreeAt), pausedUntil: num(v.pausedUntil), pauses: num(v.pauses) };
  } catch {
    return { ...EMPTY };
  }
}

export async function savePace(kv: KVLike | undefined, pace: Pace): Promise<void> {
  if (!kv) {
    memory = { ...pace };
    return;
  }
  // Kept a day past anything it refers to, then forgotten.
  const ttl = Math.max(86_400, Math.ceil((Math.max(pace.nextFreeAt, pace.pausedUntil) - Date.now()) / 1000) + 86_400);
  await kv.put(KEY, JSON.stringify(pace), { expirationTtl: ttl });
}

/** Book the next free slot for a job of `writes` GitHub writes. */
export function book(pace: Pace, writes: number, perHour: number, now: number): { at: number; pace: Pace } {
  const at = Math.max(now, pace.nextFreeAt, pace.pausedUntil);
  return { at, pace: { ...pace, nextFreeAt: at + Math.ceil((writes * HOUR) / perHour) } };
}

/**
 * GitHub limited us: stop everything until it says we may carry on. Its figure is used as given;
 * without one (0) we wait a minute, doubling with each pause in a row, up to an hour.
 */
export function pause(pace: Pace, retryAfterSeconds: number, now: number): Pace {
  const wait = (retryAfterSeconds > 0 ? retryAfterSeconds : Math.min(60 * 2 ** pace.pauses, 3600)) * 1000;
  const until = Math.max(pace.pausedUntil, now + wait);
  return { nextFreeAt: Math.max(pace.nextFreeAt, until), pausedUntil: until, pauses: pace.pauses + 1 };
}

/** A pull request opened: the pause streak is over. */
export const succeeded = (pace: Pace): Pace => (pace.pauses ? { ...pace, pauses: 0 } : pace);

/** For tests. */
export const resetPaceMemory = () => {
  memory = { ...EMPTY };
};
