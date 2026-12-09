/**
 * The last of .github/workflows/slim.yml's jobs: the only one with the submission App's key, so it
 * runs with plain `node` (Node strips the types) and installs nothing from npm. It imports only
 * Node's own modules and two files with no dependencies (scripts/lib/verify-plan.ts, verify-github.ts).
 *
 * Checks the plan the prepare job wrote against the pull request as GitHub lists it now, and that
 * nobody has pushed since; makes one GitHub-signed commit on top of main on a verified/ branch;
 * checks again; moves the pull request's branch to that commit; labels and replies.
 *
 * Env: REPO, PR_NUMBER, PLAN_DIR (default "slim"), APP_TOKEN (contents: write), GITHUB_TOKEN
 * (comments and labels), PHOTOS_URL (for the reply's links).
 */
import fs from 'node:fs';
import path from 'node:path';
import { apiPath, getPull, gh, mainSha, prFiles, staleFiles } from './lib/verify-github.ts';
import { STALE_MESSAGE, VERIFIED_LABEL, checkPlan, coAuthor, planProblems, verifiedMarker, workBranch, type SlimPlan } from './lib/verify-plan.ts';

const env = (k: string) => {
  const v = process.env[k];
  if (!v) throw new Error(`${k} is not set`);
  return v;
};
const repo = env('REPO');
const pr = Number(env('PR_NUMBER'));
const dir = path.resolve(process.env.PLAN_DIR || 'slim');
const app = env('APP_TOKEN');
const comments = env('GITHUB_TOKEN');
const photosUrl = (process.env.PHOTOS_URL || 'https://api.unearthed.org.uk/photos').replace(/\/+$/, '');

/** Stopped on purpose, having said why on the pull request. */
class Stopped extends Error {}
const reply = (text: string) => gh(comments, 'POST', `/repos/${repo}/issues/${pr}/comments`, { body: text });
const stop = async (text: string): Promise<never> => {
  await reply(text);
  throw new Stopped();
};
const MOVED = 'New commits arrived while this was being slimmed, so nothing was changed. Comment `/verify` again.';

async function commit() {
  const plan = JSON.parse(fs.readFileSync(path.join(dir, 'plan.json'), 'utf8')) as SlimPlan;
  const shape = planProblems(plan, pr);
  if (shape.length) throw new Error(shape.join('\n'));

  const pull = await getPull(app, repo, pr);
  if (pull.state !== 'open' || pull.head.repo?.full_name !== repo || pull.head.ref !== plan.headRef) {
    await stop('This pull request changed before it could be slimmed, so nothing was changed. Comment `/verify` again.');
  }
  if (pull.head.sha !== plan.sha) await stop(MOVED);
  const files = await prFiles(app, repo, pr);
  const problems = checkPlan(plan, files);
  if (problems.length) throw new Error(`the plan doesn't match the pull request:\n${problems.join('\n')}`);
  // Checked against the very commit of main the new commit is built on.
  const main = await mainSha(app, repo);
  const stale = await staleFiles(app, repo, plan.sha, main, files);
  if (stale.length) await stop(STALE_MESSAGE(stale));

  const work = workBranch(pr);
  // Built on a branch of its own: moving the pull request's branch to main first could make GitHub
  // think the pull request had merged. Only the App can create verified/ branches.
  await gh(app, 'POST', `/repos/${repo}/git/refs`, { ref: `refs/heads/${work}`, sha: main }).catch(() =>
    gh(app, 'PATCH', `/repos/${repo}/git/refs/heads/${apiPath(work)}`, { sha: main, force: true }),
  );
  try {
    const credit = pull.user.type === 'Bot' ? '' : `\n\n${coAuthor(pull.user)}`;
    const res = await gh<{ data?: { createCommitOnBranch?: { commit: { oid: string } } }; errors?: { message: string }[] }>(app, 'POST', '/graphql', {
      query: 'mutation($input: CreateCommitOnBranchInput!) { createCommitOnBranch(input: $input) { commit { oid } } }',
      variables: {
        input: {
          branch: { repositoryNameWithOwner: repo, branchName: work },
          expectedHeadOid: main,
          message: {
            headline: `Slim #${pr}: previews in place of full photos`,
            body: `The full photos are stored in R2 by SHA-256. Made by /verify for ${plan.by} from ${plan.sha}.${credit}`,
          },
          fileChanges: {
            additions: plan.additions.map((a) => ({ path: a.path, contents: fs.readFileSync(path.join(dir, 'files', a.file)).toString('base64') })),
            deletions: plan.deletions.map((p) => ({ path: p })),
          },
        },
      },
    });
    const oid = res.data?.createCommitOnBranch?.commit.oid;
    if (!oid) throw new Error(`createCommitOnBranch: ${res.errors?.map((e) => e.message).join('; ') ?? 'no commit'}`);

    // Last look before moving the branch: a push since would be lost.
    if ((await getPull(app, repo, pr)).head.sha !== plan.sha) await stop(MOVED);
    await gh(app, 'PATCH', `/repos/${repo}/git/refs/heads/${apiPath(plan.headRef)}`, { sha: oid, force: true });

    await gh(comments, 'POST', `/repos/${repo}/issues/${pr}/labels`, { labels: [VERIFIED_LABEL] });
    const links = plan.photos.map((p) => `- \`${p.path}\`: ${photosUrl}/${p.sha256}.jpg`).join('\n');
    const what = `Set \`verification: ${plan.level}\`${plan.note ? ' with a note' : ''}, and slimmed it:`;
    await reply(
      `${what} ${plan.photos.length} full photo(s) are now in R2, with previews in their place. The branch is now one commit on top of \`main\` ` +
        `(${oid.slice(0, 7)}), made from ${plan.sha.slice(0, 7)}. Approve it, then add it to the merge queue. ` +
        `If anything is pushed after this, comment \`/verify\` again: a new full photo is slimmed then, and the new commit needs approving like any other.\n\nFull photos:\n${links}\n\n${verifiedMarker(pr, plan.sha, plan.by)}`,
    );
  } finally {
    await gh(app, 'DELETE', `/repos/${repo}/git/refs/heads/${apiPath(work)}`).catch(() => undefined);
  }
}

try {
  await commit();
} catch (e) {
  if (!(e instanceof Stopped)) throw e;
}
