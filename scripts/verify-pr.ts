/**
 * Run by .github/workflows/verify.yml when a maintainer comments `/verify …` on a pull request.
 * Sets `verification` in every report.md the pull request adds or changes, as one commit per file
 * made with the GitHub App's token (so CI re-runs), then replies on the pull request.
 *
 * Env: REPO, PR_NUMBER, COMMENT_BODY, COMMENT_ID, ACTOR, APP_TOKEN (contents: write), GITHUB_TOKEN (comments).
 * Runs code from the default branch only; nothing from the pull request is executed.
 */
import { parseVerifyCommand, publishBlockers, setVerification } from './lib/verify-command.ts';

const env = (k: string) => {
  const v = process.env[k];
  if (!v) throw new Error(`${k} is not set`);
  return v;
};
const repo = env('REPO');
const pr = env('PR_NUMBER');

async function gh<T>(token: string, method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`https://api.github.com${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'unearthed-verify',
      ...(body !== undefined && { 'Content-Type': 'application/json' }),
    },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${await res.text()}`);
  return (await res.json()) as T;
}
const reply = (text: string) => gh(env('GITHUB_TOKEN'), 'POST', `/repos/${repo}/issues/${pr}/comments`, { body: text });
const react = (content: string) =>
  gh(env('GITHUB_TOKEN'), 'POST', `/repos/${repo}/issues/comments/${env('COMMENT_ID')}/reactions`, { content }).catch(() => undefined);

const cmd = parseVerifyCommand(env('COMMENT_BODY'));
if (!cmd) process.exit(0);
if ('error' in cmd) {
  await react('confused');
  await reply(`@${env('ACTOR')} ${cmd.error}`);
  process.exit(0);
}

const app = env('APP_TOKEN');
const pull = await gh<{ state: string; head: { ref: string; repo: { full_name: string } | null } }>(app, 'GET', `/repos/${repo}/pulls/${pr}`);
if (pull.state !== 'open') {
  await reply('This pull request is closed, so nothing was changed.');
  process.exit(0);
}
if (pull.head.repo?.full_name !== repo) {
  // Forks are replaced by slim.yml; this is only reached if that didn't plan or refuse.
  await reply('This pull request is from a fork, so `/verify` makes a replacement pull request instead, and that didn\'t happen. See the workflow run for why.');
  process.exit(0);
}

const files = await gh<{ filename: string; status: string }[]>(app, 'GET', `/repos/${repo}/pulls/${pr}/files?per_page=100`);
const reports = files.filter((f) => f.status !== 'removed' && /^data\/reports\/\d{4}\/[^/]+\/report\.md$/.test(f.filename)).map((f) => f.filename);
if (!reports.length) {
  await reply('This pull request has no report.md to verify.');
  process.exit(0);
}

const ref = encodeURIComponent(pull.head.ref);
const current = await Promise.all(
  reports.map(async (path) => {
    const file = await gh<{ content: string; sha: string }>(app, 'GET', `/repos/${repo}/contents/${path}?ref=${ref}`);
    return { path, sha: file.sha, text: Buffer.from(file.content, 'base64').toString('utf8') };
  }),
);

// Publishing levels make the strict checks apply; don't commit something CI is bound to reject.
if (cmd.level !== 'pending') {
  const problems = current.flatMap((r) => publishBlockers(r.text).map((p) => `- \`${r.path}\`: ${p}`));
  if (problems.length) {
    await react('confused');
    await reply(
      `@${env('ACTOR')} Not verified yet, because it would fail the published-report checks:\n\n${problems.join('\n')}\n\n` +
        'Ask the contributor to fix these (or edit the branch), then comment `/verify` again. Nothing was changed.',
    );
    process.exit(0);
  }
}

const done: string[] = [];
for (const { path, sha, text: before } of current) {
  const after = setVerification(before, cmd);
  if (after === before) continue;
  await gh(app, 'PUT', `/repos/${repo}/contents/${path}`, {
    message: `Set verification: ${cmd.level} on ${path.split('/')[3]}\n\nRequested by @${env('ACTOR')} in #${pr}.`,
    content: Buffer.from(after, 'utf8').toString('base64'),
    sha,
    branch: pull.head.ref,
  });
  done.push(path);
}

await react('+1');
await reply(
  done.length
    ? `Set \`verification: ${cmd.level}\`${cmd.note ? ' with a note' : ''} in ${done.map((p) => `\`${p}\``).join(', ')}. CI will check it again; merge when it passes.`
    : `Already \`verification: ${cmd.level}\`; nothing to change.`,
);
