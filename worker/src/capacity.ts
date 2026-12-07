/**
 * Can we take a submission right now? Submissions are queued, so GitHub being slow or limiting us
 * only delays the pull request; these guards are about abuse:
 *   - per-account daily limit (KV, DAILY_LIMIT, default 5)
 *   - a global hourly cap (KV, HOURLY_LIMIT, default 20)
 */
import type { Env } from './env.ts';
import { GitHubError } from './github.ts';
import type { Session } from './tokens.ts';

export type Reason = 'busy' | 'account-limit' | 'already-submitted';
export interface Status {
  open: boolean;
  reason?: Reason;
  message?: string;
  fallbackUrl: string;
}

export const fallbackUrl = (env: Env) => `https://github.com/${env.GITHUB_REPO}/issues/new?template=submit-evidence.yml`;

export const MESSAGES: Record<Reason, string> = {
  busy: 'Online submission is very busy right now.',
  'account-limit': 'That’s the most submissions we can take online from one account in a day.',
  'already-submitted': 'You already have a submission in progress for this listing.',
};

const hourKey = (now = new Date()) => `global:${now.toISOString().slice(0, 13)}`;
const dayKey = (user: Session, now = new Date()) => `submit:${user.id}:${now.toISOString().slice(0, 10)}`;
const count = async (env: Env, key: string) => Number((await env.RATE_LIMIT?.get(key)) ?? 0);

let cached: { at: number; status: Status } | null = null;

/** Overall capacity, cached for a minute per Worker instance. */
export async function capacity(env: Env, now = Date.now()): Promise<Status> {
  if (cached && now - cached.at < 60_000) return cached.status;
  const status: Status =
    (await count(env, hourKey())) >= Number(env.HOURLY_LIMIT || 20)
      ? { open: false, reason: 'busy', message: MESSAGES.busy, fallbackUrl: fallbackUrl(env) }
      : { open: true, fallbackUrl: fallbackUrl(env) };
  cached = { at: now, status };
  return status;
}

export async function underAccountLimit(env: Env, user: Session): Promise<boolean> {
  return (await count(env, dayKey(user))) < Number(env.DAILY_LIMIT || 5);
}

/** Count an accepted submission against the account's day and the global hour. */
export async function recordSubmission(env: Env, user: Session): Promise<void> {
  if (!env.RATE_LIMIT) return;
  const bump = async (key: string, ttl: number) => env.RATE_LIMIT!.put(key, String((await count(env, key)) + 1), { expirationTtl: ttl });
  await Promise.all([bump(dayKey(user), 2 * 86_400), bump(hourKey(), 2 * 3_600)]);
  if (cached) cached.at = 0; // re-check capacity on the next request
}

export function isRateLimit(e: unknown): boolean {
  return e instanceof GitHubError && (e.status === 429 || (e.status === 403 && /rate limit|abuse/i.test(e.message)));
}

/** For tests. */
export const resetCapacityCache = () => (cached = null);
