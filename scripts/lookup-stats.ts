/**
 * npm run stats:lookups [-- --days 7] [--caller lookup|check] — how the Worker's requests to
 * marketplaces and the Wayback Machine went (worker/src/lookups.ts): for each marketplace and kind
 * of request, how many, how many worked, what went wrong, and how long they took (median, 90th and
 * 99th percentile, and a histogram).
 *
 * Reads Workers Analytics Engine, so it needs CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN (a
 * token with Account → Account Analytics: Read). Outcomes are listed in
 * scripts/lib/marketplaces/types.ts.
 */
export {};
const DATASET = 'unearthed_lookups';
/** Histogram buckets, in milliseconds (upper bounds; the last is "and slower"). */
const BUCKETS = [250, 500, 1000, 2000, 4000, 8000];

const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const days = Number(arg('days') ?? 7);
if (!Number.isInteger(days) || days < 1 || days > 92) {
  console.error('--days must be a whole number from 1 to 92 (Analytics Engine keeps 3 months).');
  process.exit(2);
}
const caller = arg('caller');
if (caller && !['lookup', 'check'].includes(caller)) {
  console.error('--caller is "lookup" (the online form) or "check" (the daily check).');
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

const where = `timestamp > NOW() - INTERVAL '${days}' DAY${caller ? ` AND blob1 = '${caller}'` : ''}`;
const group = 'blob2, blob3, blob4';
const label = (r: { marketplace: string; what: string; via: string }) => `${r.marketplace} ${r.what} (${r.via})`;

type Row = { marketplace: string; what: string; via: string; n: number; ok: number; p50: number; p90: number; p99: number } & Record<string, number | string>;
const rows = await sql<Row>(
  `SELECT blob2 AS marketplace, blob3 AS what, blob4 AS via,
     SUM(_sample_interval) AS n,
     sumIf(_sample_interval, blob5 = 'ok') AS ok,
     quantileExactWeighted(0.5)(double1, _sample_interval) AS p50,
     quantileExactWeighted(0.9)(double1, _sample_interval) AS p90,
     quantileExactWeighted(0.99)(double1, _sample_interval) AS p99,
     ${BUCKETS.map((b, i) => `sumIf(_sample_interval, double1 >= ${BUCKETS[i - 1] ?? 0} AND double1 < ${b}) AS b${i}`).join(',\n     ')},
     sumIf(_sample_interval, double1 >= ${BUCKETS.at(-1)}) AS b${BUCKETS.length}
   FROM ${DATASET} WHERE ${where} GROUP BY ${group} ORDER BY n DESC`,
);
const outcomes = await sql<{ marketplace: string; what: string; via: string; outcome: string; n: number }>(
  `SELECT blob2 AS marketplace, blob3 AS what, blob4 AS via, blob5 AS outcome, SUM(_sample_interval) AS n
   FROM ${DATASET} WHERE ${where} AND blob5 != 'ok' GROUP BY ${group}, blob5 ORDER BY n DESC`,
);

const ms = (v: number) => (v >= 1000 ? `${(v / 1000).toFixed(1)}s` : `${Math.round(v)}ms`);
const pct = (a: number, b: number) => (b ? `${Math.round((100 * a) / b)}%` : '–');

console.log(`Requests to marketplaces and the Wayback Machine, last ${days} days${caller ? ` (${caller})` : ''}`);
if (!rows.length) console.log('\n  (none)');
for (const r of rows) {
  const n = Number(r.n);
  const ok = Number(r.ok);
  console.log(`\n${label(r)}: ${Math.round(n)} requests, ${pct(ok, n)} worked; median ${ms(Number(r.p50))}, 90% within ${ms(Number(r.p90))}, 99% within ${ms(Number(r.p99))}`);
  const failed = outcomes.filter((o) => label(o) === label(r));
  if (failed.length) console.log(`  went wrong: ${failed.map((o) => `${o.outcome} ${Math.round(Number(o.n))}`).join(', ')}`);
  const counts = [...BUCKETS, Infinity].map((_, i) => Number(r[`b${i}`] ?? 0));
  const most = Math.max(...counts, 1);
  counts.forEach((c, i) => {
    const range = i === BUCKETS.length ? `≥ ${ms(BUCKETS.at(-1)!)}` : `< ${ms(BUCKETS[i]!)}`;
    console.log(`  ${range.padStart(8)} ${'█'.repeat(Math.round((20 * c) / most)).padEnd(20)} ${Math.round(c)}`);
  });
}
