/**
 * Daily listing checks (cron): fetch each recorded listing's page, append a check to its YAML when
 * the status or price changed or a week has passed, snapshot it in the Wayback Machine when
 * something changed, and commit all the changes to the default branch in one commit (which
 * redeploys the site). See scripts/lib/listing-check.ts for the rules.
 */
import { byLastCheck, checkListing, archivePage, type CheckDeps, type ListingCheckResult } from '../../scripts/lib/listing-check.ts';
import { fetchPage } from '../../scripts/lib/listing-page.ts';
import type { WorkerData } from '../../scripts/lib/worker-data.ts';
import data from './generated/data.json' with { type: 'json' };
import type { Env } from './env.ts';
import { commitToBranch, gh, listFiles, openIssueOnce, readFile } from './github.ts';

export interface CheckRunOptions {
  today: string;
  /** Pages fetched per run (the rest wait for the next day, oldest-checked first). */
  maxPages?: number;
  /** Wayback snapshots per run (slow, and rate-limited for anonymous use). */
  maxArchives?: number;
  deps?: Partial<CheckDeps>;
}

export async function runListingChecks(env: Env, token: string, opts: CheckRunOptions): Promise<{ results: ListingCheckResult[]; commit: string | null; skipped: string[] }> {
  const repo = env.GITHUB_REPO;
  const branch = env.GITHUB_BASE_BRANCH || 'main';
  const dataPath = env.DATA_PATH || 'data';
  const head = await gh<{ object: { sha: string } }>(token, 'GET', `/repos/${repo}/git/ref/heads/${encodeURIComponent(branch)}`);
  const readAt = head.object.sha;
  const paths = (await listFiles(token, repo, readAt, `${dataPath}/listings/`)).filter((p) => /\/listings\/[^/]+\/[^/]+\.yaml$/.test(p));
  const files = [];
  for (const path of paths) {
    const text = await readFile(token, repo, readAt, path);
    if (text !== null) files.push({ path, text, id: path.slice(`${dataPath}/listings/`.length, -'.yaml'.length) });
  }

  let pages = 0;
  let archives = 0;
  const maxPages = opts.maxPages ?? 60;
  const maxArchives = opts.maxArchives ?? 5;
  const archive = opts.deps?.archive ?? archivePage;
  const results: ListingCheckResult[] = [];
  for (const f of byLastCheck(files)) {
    if (pages >= maxPages) break;
    const r = await checkListing(f.id, f.text, opts.today, {
      marketplaces: opts.deps?.marketplaces ?? (data as WorkerData).marketplaces,
      fetchPage: async (url, timeout) => {
        pages++;
        return (opts.deps?.fetchPage ?? fetchPage)(url, timeout);
      },
      archive: async (url) => (archives < maxArchives ? (archives++, archive(url)) : undefined),
    });
    results.push(r);
    console.log(`check ${r.id}: ${r.outcome}, ${r.summary}`);
  }

  const changed = results.filter((r) => r.outcome === 'recorded' && r.newText);
  if (!changed.length) {
    await alertIfBlocked(env, token, results);
    return { results, commit: null, skipped: [] };
  }
  const byPath = new Map(files.map((f) => [f.id, f.path]));
  const out = await commitToBranch(token, {
    repo,
    branch,
    readAt,
    files: changed.map((r) => ({ path: byPath.get(r.id)!, content: r.newText! })),
    message: (kept) => {
      const keptPaths = new Set(kept.map((k) => k.path));
      const lines = changed.filter((r) => keptPaths.has(byPath.get(r.id)!)).map((r) => `- ${r.id}: ${r.summary}`);
      return `Listing checks ${opts.today}: ${lines.length} updated\n\n${lines.join('\n')}\n\nBy the daily checker (worker/src/checks.ts).`;
    },
  });
  const kept = changed.filter((r) => !out.skipped.includes(byPath.get(r.id)!));
  await alertStatusChanges(env, token, opts.today, kept, dataPath);
  await alertIfBlocked(env, token, results);
  return { results, commit: out.sha, skipped: out.skipped };
}

export const CHECK_LABEL = 'listing-check';

const STATUS_WORDS: Record<string, string> = { live: 'back on sale', unavailable: 'unavailable', removed: 'removed' };

/** One issue per run that changed a listing's status (removed, unavailable, back on sale), so maintainers hear about it. */
async function alertStatusChanges(env: Env, token: string, today: string, kept: ListingCheckResult[], dataPath: string) {
  const moved = kept.filter((r) => r.previousStatus && r.status && r.previousStatus !== r.status);
  if (!moved.length) return;
  const counts = Object.entries(
    moved.reduce<Record<string, number>>((acc, r) => ((acc[STATUS_WORDS[r.status!]!] = (acc[STATUS_WORDS[r.status!]!] ?? 0) + 1), acc), {}),
  )
    .map(([w, n]) => `${n} ${w}`)
    .join(', ');
  const repoUrl = `https://github.com/${env.GITHUB_REPO}/blob/${env.GITHUB_BASE_BRANCH || 'main'}`;
  await openIssueOnce(token, env.GITHUB_REPO, {
    title: `Listing checks ${today}: ${counts}`,
    label: CHECK_LABEL,
    body: [
      'The daily listing check found listings whose status changed:',
      '',
      ...moved.map((r) => `- [\`${r.id}\`](${repoUrl}/${dataPath}/listings/${r.id}.yaml): ${r.previousStatus} → **${r.status}** (${r.summary})`),
      '',
      'Worth a look: a removal may follow a report (record it as an action outcome), and a listing back on sale may be a relisting.',
    ].join('\n'),
  }).catch((e) => console.error('couldn’t open the listing-check issue:', e));
}

/** If every page the check fetched was unreadable, the marketplace is probably blocking the Worker. */
async function alertIfBlocked(env: Env, token: string, results: ListingCheckResult[]) {
  const fetched = results.filter((r) => r.outcome !== 'not-due');
  if (fetched.length < 3 || fetched.some((r) => r.outcome !== 'skipped')) return;
  await openIssueOnce(token, env.GITHUB_REPO, {
    title: 'The daily listing check can’t read listing pages',
    label: CHECK_LABEL,
    body: [
      `None of the ${fetched.length} listing pages fetched could be read, so nothing was recorded. The marketplaces are probably blocking the Worker. Recent reasons:`,
      '',
      ...[...new Set(fetched.map((r) => r.summary))].slice(0, 5).map((s) => `- ${s}`),
      '',
      'Run `npm run check:listings` from your own computer to catch up, and close this issue when the daily check works again.',
    ].join('\n'),
  }).catch((e) => console.error('couldn’t open the blocked-check issue:', e));
}
