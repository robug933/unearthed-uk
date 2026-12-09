/**
 * Is the Worker doing its jobs, and does anything need a maintainer?
 *
 *  - Each cron run records when it ran (KV TRACKING, key `health`): any run, the daily listing
 *    check and the daily watch digest. GET /api/health says whether any is late (503 if so). The
 *    Health workflow (.github/workflows/health.yml) asks every hour from outside, so a stopped cron
 *    or a broken Worker fails the workflow, and GitHub emails about it.
 *  - Each hourly run also opens one issue (label `health`) for each problem a maintainer should
 *    deal with: submissions waiting for review too long, and a daily job that hasn't run. One issue
 *    per problem while it's open (openIssueOnce); close it when it's dealt with. GitHub is only
 *    asked when there's a problem.
 *
 * Failed submissions already open their own issue (jobs.ts), and the listing check reports when
 * marketplaces block it (checks.ts).
 */
import type { Env, KVLike } from './env.ts';
import { openIssueOnce } from './github.ts';
import { duration, log } from './log.ts';
import type { SubmissionRecord } from './tracking.ts';

export interface Health {
  /** Any cron run (hourly, and the daily ones). */
  cron?: string;
  listingChecks?: string;
  watchDigest?: string;
}
type Part = keyof Health;

const KEY = 'health';
const HOUR = 3600_000;
/** How long after its last run each job is late. */
export const LATE_AFTER: Record<Part, number> = { cron: 2 * HOUR, listingChecks: 26 * HOUR, watchDigest: 26 * HOUR };
const NAMES: Record<Part, string> = { cron: 'The hourly job', listingChecks: 'The daily listing check', watchDigest: 'The daily email digest for product watchers' };
export const HEALTH_LABEL = 'health';

export async function readHealth(kv: KVLike): Promise<Health> {
  try {
    return (JSON.parse((await kv.get(KEY)) ?? '{}') as Health) ?? {};
  } catch {
    return {};
  }
}

/**
 * Record that these jobs ran now. A job not seen before starts its clock now too, so a new
 * deploy isn't late before its first daily run.
 */
export async function recordRuns(kv: KVLike, parts: Part[], now = new Date()): Promise<Health> {
  const h = await readHealth(kv);
  const at = now.toISOString();
  const next: Health = { ...h };
  for (const p of Object.keys(LATE_AFTER) as Part[]) if (parts.includes(p) || !next[p]) next[p] = at;
  await kv.put(KEY, JSON.stringify(next));
  return next;
}

/** The jobs that haven't run for longer than they should. */
export function lateJobs(h: Health, now = new Date()): Part[] {
  return (Object.keys(LATE_AFTER) as Part[]).filter((p) => !h[p] || now.getTime() - Date.parse(h[p]!) > LATE_AFTER[p]);
}

/** GET /api/health: 200 if every job ran recently enough, 503 if not. Public: only times and the commit. */
export async function healthRequest(_req: Request, env: Env): Promise<Response> {
  const h = await readHealth(env.TRACKING);
  const late = lateJobs(h);
  const body = { ok: late.length === 0, ...(late.length && { error: 'late' }), late, lastRuns: h, commit: env.GIT_COMMIT || null };
  return new Response(JSON.stringify(body), {
    status: late.length ? 503 : 200,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

/** Open an issue for each problem a maintainer should deal with. Never throws. */
export async function raiseProblems(
  env: Env,
  token: () => Promise<string>,
  o: { health: Health; active: SubmissionRecord[]; now?: Date },
): Promise<string[]> {
  const now = o.now ?? new Date();
  const days = Number(env.REVIEW_ALERT_DAYS || 7);
  const problems: { title: string; body: string }[] = [];

  const waiting = o.active
    .filter((r) => r.state === 'open' && r.pr)
    .map((r) => ({ r, ms: now.getTime() - Date.parse(r.prOpenedAt || r.createdAt) }))
    .filter((w) => Number.isFinite(w.ms) && w.ms > days * 24 * HOUR)
    .sort((a, b) => b.ms - a.ms);
  if (waiting.length) {
    problems.push({
      title: `Submissions waiting for review for over ${days} days`,
      body: [
        `These web submissions' pull requests have been open for over ${days} days:`,
        '',
        ...waiting.map((w) => `- #${w.r.pr!.number} (submission \`${w.r.id}\`): ${duration(w.ms)}`),
        '',
        'Review, merge or close them. This issue lists them as they were when it opened; close it once they’re dealt with, and it will open again if any are still waiting.',
      ].join('\n'),
    });
  }

  // The hourly job is running (this is it), so only the daily ones can be late here.
  for (const p of lateJobs(o.health, now).filter((p) => p !== 'cron')) {
    problems.push({
      title: `${NAMES[p]} hasn’t run for over a day`,
      body: [
        `${NAMES[p]} last ran at ${o.health[p] ?? 'an unknown time'}. Look at the Worker's logs (Observability, \`cron.*\` events) for errors.`,
        '',
        'Close this issue once it runs again.',
      ].join('\n'),
    });
  }

  const raised: string[] = [];
  for (const p of problems) {
    try {
      await openIssueOnce(await token(), env.GITHUB_REPO, { ...p, label: HEALTH_LABEL });
      raised.push(p.title);
    } catch (e) {
      log('health.issue-failed', { app: 'submission', issue: p.title, error: String((e as Error)?.message ?? e).slice(0, 300) }, 'error');
    }
  }
  return raised;
}
