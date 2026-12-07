/**
 * Daily listing checks (cron): fetch each recorded listing's page, append a check to its YAML when
 * the status or price changed or a week has passed, snapshot it in the Wayback Machine when
 * something changed, and commit all the changes to the default branch in one commit (which
 * redeploys the site). See scripts/lib/listing-check.ts for the rules.
 */
import { byLastCheck, checkListing, archivePage, type CheckDeps, type ListingCheckResult } from '../../scripts/lib/listing-check.ts';
import { fetchPage } from '../../scripts/lib/listing-page.ts';
import type { Env } from './env.ts';
import { commitToBranch, gh, listFiles, readFile } from './github.ts';

export interface CheckRunOptions {
  today: string;
  /** Pages fetched per run (the rest wait for the next day, oldest-checked first). */
  maxPages?: number;
  /** Wayback snapshots per run (slow, and rate-limited for anonymous use). */
  maxArchives?: number;
  deps?: CheckDeps;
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
  if (!changed.length) return { results, commit: null, skipped: [] };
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
  return { results, commit: out.sha, skipped: out.skipped };
}
