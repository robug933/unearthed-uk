/**
 * `/verify` slimming a pull request from a branch in this repository: the first two of
 * .github/workflows/slim.yml's jobs (the third is scripts/verify-commit.ts).
 *
 *   prepare  no secrets (GH_TOKEN read-only). Reads the pull request once, at its head SHA, and
 *            writes a plan to PLAN_DIR (scripts/lib/verify-slim.ts), or says why not.
 *            Outputs slim=true|false and refuse=<message>.
 *   upload   R2 only. Stores the plan's full photos in the public bucket, each checked against its hash.
 *
 * Env: REPO, PR_NUMBER, PLAN_DIR (default "slim"); prepare: GH_TOKEN, ACTOR, and COMMENT_BODY or
 * RESLIM=true (a re-slim after a push); upload: PHOTOS_URL, CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID.
 * Runs code from the default branch only; nothing from the pull request is executed.
 */
import fs from 'node:fs';
import path from 'node:path';
import { storeFullPhoto } from './lib/slim-photos.ts';
import { parseVerifyCommand, publishBlockers } from './lib/verify-command.ts';
import { apiPath, getPull, gh, prFiles, staleFiles } from './lib/verify-github.ts';
import { STALE_MESSAGE, outsideData, planProblems, type SlimPlan } from './lib/verify-plan.ts';
import { planSlim } from './lib/verify-slim.ts';

const env = (k: string) => {
  const v = process.env[k];
  if (!v) throw new Error(`${k} is not set`);
  return v;
};
const repo = env('REPO');
const pr = Number(env('PR_NUMBER'));
const dir = path.resolve(process.env.PLAN_DIR || 'slim');

function output(values: Record<string, string>) {
  const out = process.env.GITHUB_OUTPUT;
  for (const [k, v] of Object.entries(values)) {
    if (!out) console.log(`${k}=${v}`);
    else fs.appendFileSync(out, `${k}<<__END_${k}__\n${v}\n__END_${k}__\n`);
  }
}
const none = (): never => {
  output({ slim: 'false', refuse: '' });
  process.exit(0);
};
const refuse = (message: string): never => {
  output({ slim: 'false', refuse: message });
  process.exit(0);
};

async function prepare() {
  const token = env('GH_TOKEN');
  // A re-slim after a push to a verified pull request has no comment, and changes no level.
  const comment = process.env.RESLIM === 'true' ? undefined : (process.env.COMMENT_BODY ?? '');
  const parsed = comment === undefined ? undefined : parseVerifyCommand(comment);
  // Not a command, a bad one, or `pending`: verify-pr.ts answers, as before. Slimming is for accepting.
  if (comment !== undefined && (!parsed || 'error' in parsed || parsed.level === 'pending')) none();
  const cmd = parsed && !('error' in parsed) ? parsed : undefined;

  const pull = await getPull(token, repo, pr);
  if (pull.state !== 'open' || pull.head.repo?.full_name !== repo) none(); // forks: verify-pr.ts says why
  const sha = pull.head.sha;
  const files = await prFiles(token, repo, pr);
  if ((await getPull(token, repo, pr)).head.sha !== sha) refuse('The branch changed while it was being read. Comment `/verify` again.');
  if (outsideData(files).length) none(); // not a data pull request: nothing to slim

  const read = (p: string) => gh<Uint8Array>(token, 'GET', `/repos/${repo}/contents/${apiPath(p)}?ref=${sha}`, undefined, 'application/vnd.github.raw');
  const planned = (await planSlim(files, read, cmd)) ?? none();

  if (cmd) {
    const problems = [...planned.contents]
      .filter(([p]) => p.endsWith('/report.md'))
      .flatMap(([p, bytes]) => publishBlockers(new TextDecoder().decode(bytes)).map((x) => `- \`${p}\`: ${x}`));
    if (problems.length) {
      refuse(
        `Not verified yet, because it would fail the published-report checks:\n\n${problems.join('\n')}\n\n` +
          'Ask the contributor to fix these (or edit the branch), then comment `/verify` again. Nothing was changed.',
      );
    }
  }
  const stale = await staleFiles(token, repo, sha, files);
  if (stale.length) refuse(STALE_MESSAGE(stale));

  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(path.join(dir, 'files'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'photos'));
  const additions = [...planned.contents].map(([p, bytes], i) => {
    fs.writeFileSync(path.join(dir, 'files', String(i)), bytes);
    return { path: p, file: String(i) };
  });
  const photos = [...planned.photos].map(([sha256, { path: p, full }]) => {
    fs.writeFileSync(path.join(dir, 'photos', `${sha256}.jpg`), full);
    return { sha256, path: p, file: `${sha256}.jpg` };
  });
  const plan: SlimPlan = {
    pr,
    sha,
    headRef: pull.head.ref,
    additions,
    deletions: planned.deletions,
    photos,
    ...(cmd && { level: cmd.level, ...(cmd.note && { note: cmd.note }) }),
    by: env('ACTOR'),
  };
  fs.writeFileSync(path.join(dir, 'plan.json'), JSON.stringify(plan, null, 1));
  console.log(`Plan: ${photos.length} photo(s) to slim, ${additions.length} file(s), ${plan.deletions.length} deletion(s), at ${sha}.`);
  output({ slim: 'true', refuse: '' });
}

async function upload() {
  const plan = JSON.parse(fs.readFileSync(path.join(dir, 'plan.json'), 'utf8')) as SlimPlan;
  const problems = planProblems(plan, pr);
  if (problems.length) throw new Error(problems.join('\n'));
  for (const p of plan.photos) {
    // storeFullPhoto checks the bytes against the hash before uploading, and what's served after.
    const { uploaded } = await storeFullPhoto(p.sha256, fs.readFileSync(path.join(dir, 'photos', p.file)));
    console.log(`  ${uploaded ? '↑' : '='} ${p.sha256} (${p.path})`);
  }
}

const step = process.argv[2];
if (step === 'prepare') await prepare();
else if (step === 'upload') await upload();
else throw new Error('usage: verify-slim.ts prepare|upload');
