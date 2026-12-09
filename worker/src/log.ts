/**
 * Structured logs for Workers Logs (Cloudflare dashboard → Workers & Pages → unearthed → Observability, or
 * `npx wrangler tail --config worker/wrangler.jsonc`). Each line is one JSON object with an
 * `event` name, which Workers Logs indexes, so any field can be filtered on: `event`, `app`
 * (which GitHub App was used), `id` (a submission), `pr`, `delivery` (a webhook delivery, as shown
 * in the App's Recent deliveries on GitHub) and so on.
 *
 * Each line also has a `message`, the one-line summary the Observability list shows. It starts
 * with what the line is about (a submission, pull request, issue, listing, product…), such as
 * `Submission 2026-12-08-ymtf: opened PR #66`, then the event name in brackets. Events in
 * MESSAGES get their own wording; any other event gets its fields as `key=value`. Either way it's
 * made from the (scrubbed) fields, so it holds nothing they don't. A caller can pass its own
 * `message` field instead.
 *
 * Never log email addresses, tokens or other secrets, names, IP addresses, request bodies, or
 * anything a person wrote. GitHub account numbers, references (submission IDs, pull request
 * numbers, commit SHAs, listing IDs), outcomes and counts are fine. The privacy page says so.
 */

import type { AnalyticsEngineLike } from './env.ts';

export type Level = 'info' | 'warn' | 'error';
export type Value = string | number | boolean | null | undefined | string[] | number[];
export type Fields = Record<string, Value>;

/** Where lines go; tests swap it. Quiet under Vitest unless swapped, so test output stays readable. */
export const logSink: { write: (level: Level, line: Record<string, unknown>) => void } = {
  write(level, line) {
    if ((globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.VITEST) return;
    if (level === 'error') console.error(line);
    else if (level === 'warn') console.warn(line);
    else console.log(line);
  },
};

/** Anything shaped like an email address, in case one turns up in an error message. */
const ADDRESS = /[^\s<>"'@]+@[^\s<>"'@]+\.[^\s<>"'@]+/g;
const scrub = (v: Value): Value =>
  typeof v === 'string' ? v.replace(ADDRESS, '[address]') : Array.isArray(v) ? (v as (string | number)[]).map((x) => (typeof x === 'string' ? x.replace(ADDRESS, '[address]') : x)) as Value : v;

export function log(event: string, fields: Fields = {}, level: Level = 'info'): void {
  const line: Record<string, unknown> = { event };
  for (const [k, v] of Object.entries(fields)) if (v !== undefined) line[k] = scrub(v);
  if (typeof line.message !== 'string') line.message = describe(event, line);
  logSink.write(level, line);
  count(event, level, line);
}

/**
 * Every event is also counted in Workers Analytics Engine (dataset `unearthed_worker_events`,
 * kept 3 months), so there are counts per day or week long after the logs have gone:
 *   blob1 event, blob2 level, blob3 app, blob4 outcome (one short label: see LABELS);
 *   double1 the event's `ms` (how long the stage took: queue wait, review, a cron run), or 0;
 *   index event.
 * Never an ID, a name or an error message: only what's above. `npm run stats:worker` reads it.
 */
let metrics: AnalyticsEngineLike | undefined;
/** The field each event's outcome label comes from, in order of preference. */
const LABELS = ['outcome', 'code', 'reason', 'to', 'kind', 'result'] as const;
export function outcomeOf(line: Record<string, unknown>): string {
  if (typeof line.ok === 'boolean') return line.ok ? 'passed' : 'failed';
  for (const k of LABELS) if (typeof line[k] === 'string' || typeof line[k] === 'number') return String(line[k]).slice(0, 64);
  return '';
}
function count(event: string, level: Level, line: Record<string, unknown>) {
  try {
    metrics?.writeDataPoint({
      blobs: [event, level, typeof line.app === 'string' ? line.app : '', outcomeOf(line)],
      doubles: [typeof line.ms === 'number' && Number.isFinite(line.ms) ? Math.max(0, Math.round(line.ms)) : 0],
      indexes: [event],
    });
  } catch {
    // Counting is never in the way of anything.
  }
}

/**
 * A gauge: how many of something there are right now, measured (not counted up and down, which
 * drifts if an event is missed). Same dataset as the events, told apart by blob2 = 'gauge':
 *   blob1 the gauge's name, blob4 which part (such as a state); double1 the age of the oldest (ms),
 *   double2 how many.
 */
export function gauge(name: string, part: string, value: number, oldestMs = 0): void {
  try {
    metrics?.writeDataPoint({ blobs: [name, 'gauge', '', part], doubles: [Math.max(0, Math.round(oldestMs)), value], indexes: [name] });
  } catch {
    // Never in the way of anything.
  }
}

/** Once per request, queue batch or cron run: name the Apps and say where counts go. */
export function setupLogging(env: { GITHUB_APP_ID?: string; REVIEW_APP_ID?: string; METRICS?: AnalyticsEngineLike }): void {
  nameApps({ submission: env.GITHUB_APP_ID, review: env.REVIEW_APP_ID });
  metrics = env.METRICS;
}

const MESSAGE_MAX = 300;
const FIELD_MAX = 80;
const short = (v: unknown): string => {
  const s = Array.isArray(v) ? v.join(',') : String(v);
  return s.length > FIELD_MAX ? `${s.slice(0, FIELD_MAX - 1)}…` : s;
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- fields are read loosely, only to build text
type Line = Record<string, any>;

const n = (v: unknown, one: string, many = `${one}s`) => `${v} ${v === 1 ? one : many}`;
const list = (v: unknown) => (Array.isArray(v) ? v.join(', ') : String(v));
const sub = (l: Line) => `Submission ${l.id}`;
/** "Submission <id>: " before a line about a pull request that came from the web form. */
const subOf = (l: Line) => (l.id ? `${sub(l)}: ` : '');
/** 95 → "1m 35s", 90_000_000 → "1d 1h". */
export const duration = (ms: unknown): string => {
  const s = Math.round(Number(ms) / 1000);
  if (!Number.isFinite(s)) return '?';
  const [d, h, m] = [Math.floor(s / 86_400), Math.floor((s % 86_400) / 3600), Math.floor((s % 3600) / 60)];
  return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : m ? `${m}m ${s % 60}s` : `${s}s`;
};
const took = (l: Line, what: string) => (typeof l.ms === 'number' ? ` ${what} ${duration(l.ms)}` : '');
const err = (l: Line) => (l.error !== undefined ? `: ${l.error}` : '');
const delivery = (l: Line) => `Webhook ${l.ghEvent || '?'}${l.action ? `.${l.action}` : ''} (delivery ${l.delivery ?? '?'})`;

/** Wording for each event we log, leading with what it's about. */
const MESSAGES: Record<string, (l: Line) => string> = {
  'submission.accepted': (l) => `${sub(l)}: accepted from GitHub account ${l.userId} for listing ${l.listing}, ${n(l.photos, 'photo')}`,
  'submission.scheduled': (l) => `${sub(l)}: queued to open its PR at ${l.at}`,
  'submission.paused': (l) => `${sub(l)}: paused by GitHub's rate limit until ${l.until}`,
  'submission.rate-limited': (l) => `${sub(l)}: GitHub asked us to slow down (retry after ${l.retryAfter}s)`,
  'submission.pr-opened': (l) => `${sub(l)}: opened PR #${l.pr} (attempt ${l.attempt})${took(l, ', after a queue wait of')}`,
  'submission.attempt-failed': (l) => `${sub(l)}: attempt ${l.attempt} of ${l.of} to open its PR failed${l.github ? ` (GitHub ${l.github})` : ''}${err(l)}`,
  'submission.failed': (l) => `${sub(l)}: failed (${l.reason})${err(l)}`,
  'submission.issue-failed': (l) => `${sub(l)}: couldn't open its "failed" issue${err(l)}`,
  'submission.state': (l) => `${sub(l)}: PR #${l.pr} ${l.to === 'open' ? 'reopened' : l.to}${took(l, 'after')}${l.via ? ` (seen by ${l.via === 'webhook' ? 'webhook' : 'hourly check'})` : ''}`,
  'submission.refresh-failed': (l) => `${sub(l)}: couldn't read PR #${l.pr} from GitHub${err(l)}`,
  'queue.retry': (l) => `${sub(l)}: queue message will be retried${err(l)}`,

  'auth.signed-in': (l) => `GitHub account ${l.userId}: signed in`,
  'auth.sign-in-failed': (l) => `Sign-in failed (${l.reason})`,
  'api.refused': (l) => `${l.method} ${l.path}: ${l.status}${l.code ? ` ${l.code}` : ''}`,
  'api.error': (l) => `${l.method} ${l.path}: unexpected error${l.github ? ` (GitHub ${l.github})` : ''}${l.version ? ` (version ${l.version})` : ''}${err(l)}`,

  'github.token': (l) => `${l.app} App: installation token (${list(l.permissions)})`,
  'github.rate-limit-low': (l) => `GitHub ${l.resource ?? 'API'} rate limit low: ${l.remaining} of ${l.limit} left`,
  'github.rate-limited': (l) => `GitHub ${l.method} ${l.path}: rate limited (${l.status}, retry after ${l.retryAfter}s)`,
  'github.auto-merge-failed': (l) => `PR #${l.pr}: couldn't turn on auto-merge${err(l)}`,
  'github.pr-opened': (l) => `PR #${l.pr}: opened from ${l.branch}${l.files !== undefined ? `, ${n(l.files, 'file')}` : ''}`,
  'github.issue': (l) => `Issue #${l.issue}: ${l.existing ? 'already open' : 'opened'} (${l.label}) "${l.title}"`,

  'review.checked': (l) =>
    `${subOf(l)}${l.pr !== undefined ? `PR #${l.pr}` : `Merge group ${l.group}`} @ ${String(l.sha).slice(0, 7)}: Review rules ${l.ok ? 'passed' : 'failed'} "${l.title}"${l.posted === false ? ' (unchanged, not posted)' : ''}`,
  'review.webhook-ping': (l) => `${delivery(l)}: ping`,
  'review.webhook-ignored': (l) => `${subOf(l)}${l.pr !== undefined ? `PR #${l.pr}: ` : ''}${delivery(l)} ignored (${l.reason})`,
  'review.webhook-refused': (l) => `${delivery(l)}: refused ${l.status}${err(l)}`,
  'review.webhook-failed': (l) => `${subOf(l)}${l.pr !== undefined ? `PR #${l.pr}: ` : ''}${delivery(l)} failed${err(l)}`,
  'review.backstop': (l) => `Review rules backstop: checked ${n(l.checked, 'open PR')}, posted ${l.posted}`,
  'review.backstop-failed': (l) => `Review rules backstop failed${err(l)}`,

  'submissions.in-progress': (l) =>
    `Submissions in progress: ${l.open} in review${l.openOldestMs ? ` (oldest ${duration(l.openOldestMs)})` : ''}, ${l.queued} queued, ${l.waiting} waiting, ${l.failed} failed`,
  'health.problems': (l) => `Health: issue open for ${list(l.problems)}`,
  'health.issue-failed': (l) => `Health: couldn't open the issue "${l.issue}"${err(l)}`,
  'health.failed': (l) => `Health check failed${err(l)}`,
  'cron.start': (l) => `Cron ${l.cron}: started${l.version ? ` (version ${l.version})` : ''}`,
  'cron.done': (l) => `Cron ${l.cron}: done in ${l.ms} ms`,
  'photos.cleanup': (l) =>
    `Photo cleanup: submissions ${l.submissions?.length ? list(l.submissions) : 'none'} done; ${l.removed} deleted, ${l.kept} kept, ${l.hidden} hidden` +
    (l.cancelled?.length ? `; cancelled for ${list(l.cancelled)}` : ''),
  'photos.cleanup-skipped': (l) => `Photo cleanup skipped (${l.reason})`,
  'photos.cleanup-failed': (l) => `Photo cleanup failed${err(l)}`,
  'photos.moved': (l) => `Photos: ${l.moved} moved to the public bucket${l.skipped?.length ? `, skipped ${list(l.skipped)}` : ''}`,
  'photos.move-failed': (l) => `Photo move failed${err(l)}`,
  'listing-check': (l) => `Listing ${l.listing}: ${l.outcome}${l.from && l.to && l.from !== l.to ? `, ${l.from} → ${l.to}` : ''}${l.summary ? ` (${l.summary})` : ''}`,
  'listing-checks.run': (l) =>
    `Listing checks: ${l.recorded} recorded, ${l.unchanged} unchanged, ${l.skipped} skipped${l.pr !== undefined ? `, PR #${l.pr}` : ''}${l.leftOut ? `; left out ${list(l.leftOut)}` : ''}`,
  'listing-checks.not-run': (l) => `Listing checks not run: ${l.reason}${l.waitingFor ? ` (${list(l.waitingFor)})` : ''}`,
  'listing-checks.issue-failed': (l) => `Listing checks: couldn't open the "${l.issue}" issue${err(l)}`,
  'ai.embeddings': (l) => `Embeddings: ${l.made} made, ${l.removed} removed`,
  'ai.embeddings-failed': (l) => `Embeddings failed${err(l)}`,
  'ai.timeout': (l) => `AI ${l.model}: timed out after ${l.ms} ms (no suggestion)`,
  'ai.unavailable': (l) => `AI ${l.model}: unavailable (no suggestion)${err(l)}`,

  'email.sent': (l) => `${l.about ? `${l.about}: ` : ''}${l.kind} email sent`,
  'email.not-sent': (l) => `${l.about ? `${l.about}: ` : l.id ? `${sub(l)}: ` : ''}${l.kind} email not sent${err(l)}`,
  'email.cap-reached': (l) => `${l.about ? `${l.about}: ` : ''}${l.kind} email not sent: daily cap reached`,
  'watch.requested': (l) => `Product ${l.product}: watch requested (${l.result})`,
  'watch.confirmed': (l) => `Product ${l.product}: watch confirmed`,
  'watch.stopped': (l) => `${l.product === 'all' ? 'All products' : `Product ${l.product}`}: watch stopped${l.oneClick ? ' (one-click)' : ''}`,
  'watch.digest': (l) => `Watch digest: ${n(l.changed, 'product')} changed, ${n(l.emails, 'email')} sent`,
  'watch.digest-failed': (l) => `Watch digest failed${err(l)}`,
  'contact.received': (l) => `Contact email received: forwarded${l.replied ? ', replied' : ''}${l.automated ? ' (automated sender)' : ''}`,
  'contact.rejected': (l) => `Contact email rejected (${l.reason})`,
  'contact.reply-failed': (l) => `Contact email: auto-reply failed${err(l)}`,
};

function describe(event: string, line: Line): string {
  let text: string;
  try {
    text = MESSAGES[event] ? `${MESSAGES[event](line)} [${event}]` : summarise(event, line);
  } catch {
    text = summarise(event, line);
  }
  return text.length > MESSAGE_MAX ? `${text.slice(0, MESSAGE_MAX - 1)}…` : text;
}

/** `event METHOD path status k=v … — error`: the request first, the error last, everything else between. */
function summarise(event: string, line: Record<string, unknown>): string {
  const parts = [event];
  const { method, path, status, error } = line;
  if (typeof method === 'string' && typeof path === 'string') parts.push(`${method} ${path}`);
  if (typeof status === 'number') parts.push(String(status));
  for (const [k, v] of Object.entries(line)) {
    if (k === 'event' || k === 'error' || (k === 'status' && typeof status === 'number')) continue;
    if ((k === 'method' || k === 'path') && typeof method === 'string' && typeof path === 'string') continue;
    parts.push(`${k}=${short(v)}`);
  }
  let text = parts.join(' ');
  if (error !== undefined) text += ` — ${String(error)}`;
  return text;
}

/** An error's message, short enough for a log line. */
export const errorText = (e: unknown): string => String((e as Error)?.message ?? e).slice(0, 500);

/** Which GitHub App an installation token belongs to, by App ID (set once per Worker from env). */
const appNames = new Map<string, string>();
export function nameApps(apps: Record<string, string | undefined>): void {
  for (const [name, id] of Object.entries(apps)) if (id) appNames.set(String(id), name);
}
export const appName = (appId: string): string => appNames.get(String(appId)) ?? `app ${appId}`;
