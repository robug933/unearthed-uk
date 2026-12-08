/**
 * npm run stats:listing-checks [-- --days 30] — what people checked with "Is it already on
 * Unearthed?" (worker/src/events.ts): totals by outcome, the websites we don't cover yet, and the
 * unrecorded listings people check most.
 *
 * Reads Workers Analytics Engine, so it needs CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN (a
 * token with Account → Account Analytics: Read).
 */
export {};

const DATASET = 'unearthed_listing_checks';

const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const days = Number(arg('days') ?? 30);
if (!Number.isInteger(days) || days < 1 || days > 92) {
  console.error('--days must be a whole number from 1 to 92 (Analytics Engine keeps 3 months).');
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

const since = `timestamp > NOW() - INTERVAL '${days}' DAY`;
const table = (title: string, rows: { label: string; n: number }[]) => {
  console.log(`\n${title}`);
  if (!rows.length) console.log('  (none)');
  for (const r of rows) console.log(`  ${String(Math.round(r.n)).padStart(6)}  ${r.label || '(none)'}`);
};

const outcomes = await sql<{ outcome: string; n: number }>(
  `SELECT blob1 AS outcome, SUM(_sample_interval) AS n FROM ${DATASET} WHERE ${since} GROUP BY outcome ORDER BY n DESC`,
);
const unknown = await sql<{ host: string; n: number }>(
  `SELECT blob2 AS host, SUM(_sample_interval) AS n FROM ${DATASET} WHERE ${since} AND blob1 = 'unknown-marketplace' GROUP BY host ORDER BY n DESC LIMIT 40`,
);
const unrecorded = await sql<{ listing: string; n: number }>(
  `SELECT blob3 AS listing, SUM(_sample_interval) AS n FROM ${DATASET} WHERE ${since} AND blob1 = 'new' GROUP BY listing ORDER BY n DESC LIMIT 25`,
);

console.log(`Listing checks, last ${days} days`);
table('By outcome', outcomes.map((r) => ({ label: r.outcome, n: Number(r.n) })));
table('Websites we don’t cover yet', unknown.map((r) => ({ label: r.host, n: Number(r.n) })));
table('Unrecorded listings checked most (nobody has sent evidence yet)', unrecorded.map((r) => ({ label: r.listing, n: Number(r.n) })));
