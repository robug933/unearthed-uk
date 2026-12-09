/**
 * npm run stats:worker [-- --days 28] [--by day|week] — counts of what the Worker did
 * (worker/src/log.ts counts every event it logs):
 *   - web submissions per day or week: accepted, PRs opened, merged, closed, failed, with the
 *     median queue wait (accepted → PR opened) and review time (PR opened → merged or closed);
 *   - every event over the period, by outcome, with how many were warnings or errors.
 *
 * Reads Workers Analytics Engine (dataset unearthed_worker_events, kept 3 months), so it needs
 * CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN (a token with Account → Account Analytics: Read),
 * like npm run stats:lookups.
 */
import { duration } from '../worker/src/log.ts';

const DATASET = 'unearthed_worker_events';

const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const days = Number(arg('days') ?? 28);
if (!Number.isInteger(days) || days < 1 || days > 92) {
  console.error('--days must be a whole number from 1 to 92 (Analytics Engine keeps 3 months).');
  process.exit(2);
}
const by = arg('by') ?? (days > 14 ? 'week' : 'day');
if (by !== 'day' && by !== 'week') {
  console.error('--by is "day" or "week".');
  process.exit(2);
}
const { CLOUDFLARE_ACCOUNT_ID: account, CLOUDFLARE_API_TOKEN: token } = process.env;
if (!account || !token) {
  console.error('Set CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN (Account Analytics: Read).');
  process.exit(2);
}

async function sql<T>(query: string): Promise<T[]> {
  const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/analytics_engine/sql`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: query,
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`Analytics Engine: ${res.status} ${text.slice(0, 300)}`);
  return (JSON.parse(text) as { data: T[] }).data;
}

const where = `timestamp > NOW() - INTERVAL '${days}' DAY`;
// toStartOfInterval is the bucketing function the Analytics Engine SQL docs list. Its 7-day buckets
// count from 1 January 1970, so each "week" starts on a Thursday.
const period = `toStartOfInterval(timestamp, INTERVAL '${by === 'week' ? 7 : 1}' DAY)`;

// --- Web submissions, per period ---
type Period = { period: string; accepted: number; opened: number; merged: number; closed: number; failed: number };
const periods = await sql<Period>(
  `SELECT ${period} AS period,
     sumIf(_sample_interval, blob1 = 'submission.accepted') AS accepted,
     sumIf(_sample_interval, blob1 = 'submission.pr-opened') AS opened,
     sumIf(_sample_interval, blob1 = 'submission.state' AND blob4 = 'merged') AS merged,
     sumIf(_sample_interval, blob1 = 'submission.state' AND blob4 = 'closed') AS closed,
     sumIf(_sample_interval, blob1 = 'submission.failed') AS failed
   FROM ${DATASET} WHERE ${where} GROUP BY period ORDER BY period`,
);
/** Median of double1 (ms) per period, for the events matched. */
const medians = async (match: string) =>
  new Map(
    (
      await sql<{ period: string; p50: number }>(
        `SELECT ${period} AS period, quantileExactWeighted(0.5)(double1, _sample_interval) AS p50
         FROM ${DATASET} WHERE ${where} AND double1 > 0 AND ${match} GROUP BY period`,
      )
    ).map((r) => [String(r.period), Number(r.p50)]),
  );
const queue = await medians(`blob1 = 'submission.pr-opened'`);
const review = await medians(`blob1 = 'submission.state' AND (blob4 = 'merged' OR blob4 = 'closed')`);

const n = (v: unknown) => String(Math.round(Number(v) || 0));
const median = (v: unknown) => (Number(v) > 0 ? duration(v) : '–');
const row = (cells: string[], widths: number[]) => cells.map((c, i) => (i ? c.padStart(widths[i]!) : c.padEnd(widths[i]!))).join('  ');

console.log(`Web submissions, last ${days} days, by ${by}\n`);
const widths = [12, 9, 6, 7, 7, 7, 11, 11];
console.log(row(['', 'accepted', 'PRs', 'merged', 'closed', 'failed', 'queue wait', 'review'], widths));
if (!periods.length) console.log('  (none)');
for (const p of periods) {
  console.log(row([String(p.period).slice(0, 10), n(p.accepted), n(p.opened), n(p.merged), n(p.closed), n(p.failed), median(queue.get(String(p.period))), median(review.get(String(p.period)))], widths));
}
console.log('\n(queue wait and review are medians; review is PR opened → merged or closed)');

// --- In progress: measured hourly (a gauge), so the most and the average per period ---
type Gauge = { period: string; state: string; most: number; average: number; oldest: number };
const gauges = await sql<Gauge>(
  `SELECT ${period} AS period, blob4 AS state, max(double2) AS most, avg(double2) AS average, max(double1) AS oldest
   FROM ${DATASET} WHERE ${where} AND blob2 = 'gauge' AND blob1 = 'submissions.in-progress'
   GROUP BY period, state ORDER BY period`,
);
const latest = await sql<{ state: string; count: number; oldest: number; at: string }>(
  `SELECT blob4 AS state, double2 AS count, double1 AS oldest, timestamp AS at
   FROM ${DATASET} WHERE timestamp > NOW() - INTERVAL '2' HOUR AND blob2 = 'gauge' AND blob1 = 'submissions.in-progress'
   ORDER BY timestamp DESC LIMIT 4`,
);
console.log(`\nIn progress (measured hourly)\n`);
if (latest.length) {
  console.log(`  now: ${latest.map((g) => `${n(g.count)} ${g.state === 'open' ? 'in review' : g.state}${Number(g.oldest) > 0 ? ` (oldest ${duration(g.oldest)})` : ''}`).join(', ')}\n`);
}
const gw = [12, 18, 12, 12, 12];
console.log(row(['', 'in review (most)', 'average', 'oldest', 'queued (most)'], gw));
if (!gauges.length) console.log('  (none yet)');
for (const p of [...new Set(gauges.map((g) => String(g.period)))]) {
  const g = (state: string) => gauges.find((x) => String(x.period) === p && x.state === state);
  const open = g('open');
  console.log(row([p.slice(0, 10), n(open?.most), (Number(open?.average) || 0).toFixed(1), median(open?.oldest), n(g('queued')?.most)], gw));
}
console.log('\n(oldest: the longest any submission had been waiting for review in that period)');

// --- Every event, by outcome ---
type EventRow = { event: string; outcome: string; n: number; warn: number; error: number };
const events = await sql<EventRow>(
  `SELECT blob1 AS event, blob4 AS outcome,
     SUM(_sample_interval) AS n,
     sumIf(_sample_interval, blob2 = 'warn') AS warn,
     sumIf(_sample_interval, blob2 = 'error') AS error
   FROM ${DATASET} WHERE ${where} AND blob2 != 'gauge' GROUP BY event, outcome ORDER BY event, n DESC`,
);
const timed = new Map(
  (
    await sql<{ event: string; outcome: string; p50: number }>(
      `SELECT blob1 AS event, blob4 AS outcome, quantileExactWeighted(0.5)(double1, _sample_interval) AS p50
       FROM ${DATASET} WHERE ${where} AND blob2 != 'gauge' AND double1 > 0 GROUP BY event, outcome`,
    )
  ).map((r) => [`${r.event} ${r.outcome}`, Number(r.p50)]),
);

console.log(`\nEvents, last ${days} days\n`);
if (!events.length) console.log('  (none)');
let last = '';
for (const e of events) {
  if (e.event !== last) {
    const all = events.filter((x) => x.event === e.event);
    const total = all.reduce((s, x) => s + Number(x.n), 0);
    const warn = all.reduce((s, x) => s + Number(x.warn), 0);
    const error = all.reduce((s, x) => s + Number(x.error), 0);
    const flags = [warn && `${n(warn)} warnings`, error && `${n(error)} errors`].filter(Boolean).join(', ');
    console.log(`${e.event}: ${n(total)}${flags ? ` (${flags})` : ''}`);
    last = e.event;
  }
  const p50 = timed.get(`${e.event} ${e.outcome}`);
  if (e.outcome || p50) console.log(`  ${e.outcome || '(all)'}: ${n(e.n)}${p50 ? `, median ${duration(p50)}` : ''}`);
}
