/**
 * Daily listing checks (cron): fetch each recorded listing's page, append a check to its YAML when
 * the status or price changed or a week has passed, snapshot it in the Wayback Machine when
 * something changed, and propose all the changes in one pull request, which merges itself through
 * the merge queue once CI passes (and so redeploys the site). The App never commits to the default
 * branch itself. While yesterday's pull request is still open, a run does nothing: the listings it
 * would have checked are still due tomorrow. See scripts/lib/listing-check.ts for the rules.
 */
import { byLastCheck, checkListing, archivePage, type CheckDeps, type ListingCheckResult } from '../../scripts/lib/listing-check.ts';
import type { WorkerData } from '../../scripts/lib/worker-data.ts';
import data from './generated/data.json' with { type: 'json' };
import type { Env } from './env.ts';
import { errorText, log } from './log.ts';
import { lookupContext, recordLookup } from './lookups.ts';
import { gh, listFiles, openIssueOnce, openPullRequestsFrom, proposeChanges, readFile, githubFields } from './github.ts';

/** Branches of the daily check's pull requests. */
export const CHECK_BRANCH_PREFIX = 'checks/';

export interface CheckRunOptions {
  today: string;
  /** Pages fetched per run (the rest wait for the next day, oldest-checked first). */
  maxPages?: number;
  /** Wayback snapshots per run (slow, and rate-limited for anonymous use). */
  maxArchives?: number;
  deps?: Partial<CheckDeps>;
}

export interface CheckRun {
  results: ListingCheckResult[];
  /** The pull request with the changes, if any. */
  pr: { url: string; number: number; sha: string } | null;
  /** Listings edited on the default branch while the check ran, left out. */
  skipped: string[];
  /** Set when the run did nothing because an earlier pull request is still open. */
  waitingFor?: string;
}

export async function runListingChecks(env: Env, token: string, opts: CheckRunOptions): Promise<CheckRun> {
  const repo = env.GITHUB_REPO;
  const branch = env.GITHUB_BASE_BRANCH || 'main';
  const dataPath = env.DATA_PATH || 'data';
  const open = await openPullRequestsFrom(token, repo, CHECK_BRANCH_PREFIX);
  if (open.length) return { results: [], pr: null, skipped: [], waitingFor: open[0]!.url };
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
      ...(opts.deps?.fetchPage && { fetchPage: opts.deps.fetchPage }),
      // Each listing read (page or API) counts towards the run's limit.
      lookup: lookupContext(env, 'check', {
        timeoutMs: 15_000,
        record: (e) => {
          if (e.what === 'listing') pages++;
          recordLookup(env, e);
        },
      }),
      archive: async (url) => (archives < maxArchives ? (archives++, archive(url)) : undefined),
    });
    results.push(r);
    log('listing-check', { listing: r.id, outcome: r.outcome, summary: r.summary, from: r.previousStatus, to: r.status });
  }

  const changed = results.filter((r) => r.outcome === 'recorded' && r.newText);
  if (!changed.length) {
    await alertIfBlocked(env, token, results);
    return { results, pr: null, skipped: [] };
  }
  const byPath = new Map(files.map((f) => [f.id, f.path]));
  const linesFor = (kept: { path: string }[]) => {
    const keptPaths = new Set(kept.map((k) => k.path));
    return changed.filter((r) => keptPaths.has(byPath.get(r.id)!)).map((r) => `- ${r.id}: ${r.summary}`);
  };
  const out = await proposeChanges(token, {
    repo,
    base: branch,
    branch: `${CHECK_BRANCH_PREFIX}${opts.today}-${readAt.slice(0, 7)}`,
    readAt,
    files: changed.map((r) => ({ path: byPath.get(r.id)!, content: r.newText! })),
    title: (kept) => `Listing checks ${opts.today}: ${linesFor(kept).length} updated`,
    message: (kept) => {
      const lines = linesFor(kept);
      return `Listing checks ${opts.today}: ${lines.length} updated\n\n${lines.join('\n')}\n\nBy the daily checker (worker/src/checks.ts). Merges itself once CI passes.`;
    },
    labels: [CHECK_LABEL],
  });
  const kept = changed.filter((r) => !out.skipped.includes(byPath.get(r.id)!));
  await alertStatusChanges(env, token, opts.today, kept, dataPath);
  await alertIfBlocked(env, token, results);
  return { results, pr: out.pr, skipped: out.skipped };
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
  }).catch((e) => log('listing-checks.issue-failed', { app: 'submission', issue: 'status changes', error: errorText(e), ...githubFields(e) }, 'error'));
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
  }).catch((e) => log('listing-checks.issue-failed', { app: 'submission', issue: 'blocked', error: errorText(e), ...githubFields(e) }, 'error'));
}
