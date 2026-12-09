/**
 * The plan `/verify` slims a pull request by (docs/submission-store.md, phase 3), and the checks
 * the commit job makes before acting on one. No dependencies, so the job holding the App's key
 * runs it with plain `node`, without installing anything from npm (scripts/verify-commit.ts).
 */

/** A file in a pull request, as GitHub's "list pull request files" gives it. */
export interface PrFile {
  filename: string;
  status: 'added' | 'removed' | 'modified' | 'renamed' | 'copied' | 'changed' | 'unchanged';
  previous_filename?: string;
}

/** Written by the prepare job (scripts/verify-slim.ts) as plan.json, next to files/ and photos/. */
export interface SlimPlan {
  pr: number;
  /** The commit everything was read at. */
  sha: string;
  headRef: string;
  /** Files of the new commit; `file` is a name in files/. */
  additions: { path: string; file: string }[];
  deletions: string[];
  /** Full photos to store; `file` is a name in photos/. */
  photos: { sha256: string; path: string; file: string }[];
  level: string;
  note?: string;
  /** Who commented `/verify`. */
  by: string;
}

const UNDER_DATA = /^data\/(?!(?:.*\/)?\.\.?(?:\/|$))[^\0\\]+$/;
const SHA256 = /^[a-f0-9]{64}$/;

export const isUnderData = (path: string) => UNDER_DATA.test(path);

/** Every path a pull request file touches: its own, and the old one of a rename. */
export const touchedPaths = (files: PrFile[]) => [...new Set(files.flatMap((f) => [f.filename, ...(f.previous_filename ? [f.previous_filename] : [])]))];

/** Paths outside data/: `/verify` only slims data pull requests. */
export const outsideData = (files: PrFile[]) => touchedPaths(files).filter((p) => !isUnderData(p));

/**
 * Files the pull request touches that `main` has changed since the pull request branched from it:
 * each path's blob at the merge base against at `main` (null where it doesn't exist). Exact, file
 * by file, rather than from a list of what changed on main, which GitHub cuts off at 300 files.
 */
export async function staleWith(prFiles: PrFile[], blobAt: (ref: string, path: string) => Promise<string | null>, mergeBase: string, main: string): Promise<string[]> {
  const out: string[] = [];
  for (const p of touchedPaths(prFiles)) if ((await blobAt(mergeBase, p)) !== (await blobAt(main, p))) out.push(p);
  return out;
}

/** The plan's own shape: for this pull request, at a full commit SHA, with file names that stay in the plan directory. */
export function planProblems(plan: SlimPlan, pr: number): string[] {
  const out: string[] = [];
  if (plan.pr !== pr) out.push('the plan is for another pull request');
  if (!/^[0-9a-f]{40}$/.test(plan.sha)) out.push('the plan has no commit SHA');
  for (const a of plan.additions) if (!/^\d+$/.test(a.file)) out.push(`bad file name in the plan: ${a.file}`);
  for (const p of plan.photos) if (!SHA256.test(p.sha256) || p.file !== `${p.sha256}.jpg`) out.push(`bad photo in the plan: ${p.file}`);
  return out;
}

/**
 * The plan against the pull request as GitHub lists it now: every path is under data/ and one the
 * pull request touches, each change is the kind the pull request makes (an addition for a file it
 * adds or changes, a deletion for one it removes or renames away), nothing it changes is left out,
 * and every photo stored replaces one of its files. Returns the problems.
 */
export function checkPlan(plan: Pick<SlimPlan, 'additions' | 'deletions' | 'photos'>, prFiles: PrFile[]): string[] {
  const out: string[] = [];
  const live = new Set(prFiles.filter((f) => f.status !== 'removed').map((f) => f.filename));
  const gone = new Set(touchedPaths(prFiles).filter((p) => !live.has(p)));
  for (const a of plan.additions) {
    if (!isUnderData(a.path)) out.push(`${a.path} is outside data/`);
    else if (!live.has(a.path)) out.push(`${a.path} isn't a file the pull request adds or changes`);
  }
  for (const d of plan.deletions) {
    if (!isUnderData(d)) out.push(`${d} is outside data/`);
    else if (!gone.has(d)) out.push(`${d} isn't a file the pull request removes`);
  }
  const added = new Set(plan.additions.map((a) => a.path));
  for (const p of plan.photos) if (!added.has(p.path)) out.push(`the photo for ${p.path} isn't one of the pull request's files`);
  for (const p of live) if (!added.has(p)) out.push(`${p} is missing from the plan`);
  for (const p of gone) if (!plan.deletions.includes(p)) out.push(`${p} should be deleted`);
  return out;
}

/** GitHub's noreply address, as web submissions credit people (worker/src/jobs.ts). */
export const coAuthor = (a: { login: string; id: number }) => `Co-authored-by: ${a.login} <${a.id}+${a.login}@users.noreply.github.com>`;

/** Ends the bot's reply, so later steps (and phase 5) know which commit was verified. */
export const verifiedMarker = (pr: number, sha: string, by: string) => `<!-- unearthed:verified pr=${pr} sha=${sha} by=${by} -->`;

/** The temporary branch the commit is built on: only the App can create verified/ branches. */
export const workBranch = (pr: number) => `verified/slim-${pr}`;

/** On a pull request /verify has slimmed (and, from PR 7, on a replacement). */
export const VERIFIED_LABEL = 'verified';

export const STALE_MESSAGE = (paths: string[]) =>
  `\`main\` has changed ${paths.map((p) => `\`${p}\``).join(', ')} since this branch was made, and a slimmed commit on top of \`main\` would undo that. ` +
  'Update the branch from `main` (merge or rebase), then comment `/verify` again. Nothing was changed.';
