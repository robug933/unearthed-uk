/**
 * Commit the working tree's changes to a new branch through GitHub's API, so GitHub signs the
 * commit (main requires signed commits; a commit made and pushed with git on a runner isn't).
 * Used by .github/workflows/photos.yml with the submission App's token.
 *
 *   GH_TOKEN=… REPO=owner/name npx tsx scripts/commit-changes.ts <branch> <message>
 *
 * The branch starts at HEAD, which must be a commit GitHub already has (the checked-out base).
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { commitOnNewBranch, type NewFile } from '../worker/src/github.ts';

const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8' });
const [branch, message] = process.argv.slice(2);
const token = process.env.GH_TOKEN;
const repo = process.env.REPO;
if (!branch || !message || !token || !repo) {
  console.error('Usage: GH_TOKEN=… REPO=owner/name npx tsx scripts/commit-changes.ts <branch> <message>');
  process.exit(2);
}

const base = git('rev-parse', 'HEAD').trim();
// Tracked files changed or deleted since HEAD, like `git commit -a` (new files aren't included).
// -z: names as they are.
const changed = git('diff', '--name-status', '--no-renames', '-z', 'HEAD').split('\0').filter(Boolean);
const additions: NewFile[] = [];
const deletions: string[] = [];
for (let i = 0; i < changed.length; i += 2) {
  const [status, path] = [changed[i]!, changed[i + 1]!];
  if (status === 'D') deletions.push(path);
  else additions.push({ path, content: new Uint8Array(fs.readFileSync(path)) });
}
if (!additions.length && !deletions.length) {
  console.log('Nothing to commit.');
  process.exit(0);
}

const sha = await commitOnNewBranch(token, repo, branch, base, message, additions, deletions);
console.log(`Committed ${additions.length} changed and ${deletions.length} deleted files to ${branch} as ${sha} (signed by GitHub).`);
