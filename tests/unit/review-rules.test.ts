import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  checkMergeGroup,
  checkOpenPullRequests,
  checkPullRequest,
  decide,
  ownerOf,
  parseCodeowners,
  patternRegex,
  reviewRulesRequest,
  type PullRequestFacts,
  type TeamCheck,
} from '../../worker/src/review-rules.ts';
import type { Env } from '../../worker/src/env.ts';
import { memoryKv } from './helpers.ts';

const CODEOWNERS = `# comment
*                               @unearthed-report/maintainers
/data/listings/                 @unearthed-report/submission-reviewers
/data/products/                 @unearthed-report/submission-reviewers
/data/reports/                  @unearthed-report/submission-reviewers
/data/sellers/                  @unearthed-report/submission-reviewers
/data/responses/                @unearthed-report/response-reviewers
/data/corrections.yaml          @unearthed-report/response-reviewers
/.github/                       @unearthed-report/maintainers
/docs/unowned/
/elsewhere/                     @another-org/team
`;
const rules = parseCodeowners(CODEOWNERS, 'unearthed-report');

const members: Record<string, string[]> = {
  maintainers: ['ross'],
  'submission-reviewers': ['sam'],
  'response-reviewers': ['rae'],
};
const inTeam: TeamCheck = async (team, login) => (members[team] ?? []).includes(login.toLowerCase());

const SHA = 'a'.repeat(40);
const pr = (o: Partial<PullRequestFacts> = {}): PullRequestFacts => ({
  author: 'someone',
  authorIsBot: false,
  headRef: 'feature/x',
  headSha: SHA,
  sameRepo: true,
  files: ['data/reports/2026/2026-12-08-ab12/report.md'],
  reviews: [],
  ...o,
});
const approve = (login: string, commitId = SHA) => ({ login, state: 'APPROVED', commitId });

describe('CODEOWNERS', () => {
  it('matches the patterns GitHub does, last rule winning', () => {
    expect(patternRegex('*').test('anything/at/all.ts')).toBe(true);
    expect(patternRegex('/data/reports/').test('data/reports/2026/x/report.md')).toBe(true);
    expect(patternRegex('/data/reports/').test('src/data/reports/x')).toBe(false);
    expect(patternRegex('/data/corrections.yaml').test('data/corrections.yaml')).toBe(true);
    expect(patternRegex('/data/corrections.yaml').test('data/corrections.yaml.bak')).toBe(false);
    expect(patternRegex('*.md').test('docs/a/README.md')).toBe(true);
    expect(patternRegex('docs/**/*.md').test('docs/a/b/c.md')).toBe(true);
    expect(ownerOf(rules, 'data/reports/x/report.md')?.teams).toEqual(['submission-reviewers']);
    expect(ownerOf(rules, 'data/corrections.yaml')?.teams).toEqual(['response-reviewers']);
    expect(ownerOf(rules, 'worker/src/index.ts')?.teams).toEqual(['maintainers']);
    expect(ownerOf(rules, '.github/workflows/ci.yml')?.teams).toEqual(['maintainers']);
    // Another organisation's team counts for nothing.
    expect(ownerOf(rules, 'elsewhere/x')?.teams).toEqual([]);
  });
});

describe('review rules', () => {
  it('pass a maintainer’s pull request, and the App’s own listing checks and photo moves', async () => {
    expect((await decide(pr({ author: 'ross', files: ['worker/src/index.ts'] }), rules, inTeam)).ok).toBe(true);
    const app = { author: 'unearthed-report[bot]', authorIsBot: true };
    expect((await decide(pr({ ...app, headRef: 'checks/2026-12-08' }), rules, inTeam)).ok).toBe(true);
    expect((await decide(pr({ ...app, headRef: 'photos/123' }), rules, inTeam)).ok).toBe(true);
    // Not a website submission, a branch from a fork named like the App's, or a person's.
    expect((await decide(pr({ ...app, headRef: 'submission/2026-12-08-ab12' }), rules, inTeam)).ok).toBe(false);
    expect((await decide(pr({ ...app, headRef: 'checks/x', sameRepo: false }), rules, inTeam)).ok).toBe(false);
    expect((await decide(pr({ headRef: 'checks/x' }), rules, inTeam)).ok).toBe(false);
  });

  it('need the code owners’ approval of the latest commit, not the author’s own', async () => {
    const waiting = await decide(pr(), rules, inTeam);
    expect(waiting).toMatchObject({ ok: false, title: 'Waiting for approval' });
    expect(waiting.summary).toContain('needs an approval from the submission-reviewers team or a maintainer');
    expect((await decide(pr({ reviews: [approve('sam')] }), rules, inTeam)).ok).toBe(true);
    expect((await decide(pr({ reviews: [approve('ross')] }), rules, inTeam)).ok).toBe(true);
    // An older commit, the wrong team, or approving your own.
    expect((await decide(pr({ reviews: [approve('sam', 'b'.repeat(40))] }), rules, inTeam)).ok).toBe(false);
    expect((await decide(pr({ reviews: [approve('rae')] }), rules, inTeam)).ok).toBe(false);
    expect((await decide(pr({ author: 'sam', reviews: [approve('sam')] }), rules, inTeam)).ok).toBe(false);
    // A later dismissal takes the approval back.
    expect((await decide(pr({ reviews: [approve('sam'), { login: 'sam', state: 'DISMISSED', commitId: SHA }] }), rules, inTeam)).ok).toBe(false);
  });

  it('keep each team to its own files, and everything else to the maintainers', async () => {
    const mixed = pr({ files: ['data/reports/x/report.md', 'data/responses/r.md', 'worker/src/index.ts'] });
    const d = await decide({ ...mixed, reviews: [approve('sam'), approve('rae')] }, rules, inTeam);
    expect(d.ok).toBe(false);
    expect(d.summary).toMatch(/worker\/src\/index\.ts`: needs an approval from the maintainers team/);
    expect((await decide({ ...mixed, reviews: [approve('sam'), approve('rae'), approve('ross')] }, rules, inTeam)).ok).toBe(true);
    expect((await decide({ ...mixed, reviews: [approve('ross')] }, rules, inTeam)).ok).toBe(true);
    // A file with no owner (or another organisation's) needs a maintainer.
    expect((await decide(pr({ files: ['docs/unowned/a.md'], reviews: [approve('sam')] }), rules, inTeam)).ok).toBe(false);
    expect((await decide(pr({ files: ['elsewhere/a'], reviews: [approve('ross')] }), rules, inTeam)).ok).toBe(true);
  });

  it('hold back on a change request from someone whose approval would count', async () => {
    const changes = { login: 'sam', state: 'CHANGES_REQUESTED', commitId: SHA };
    const d = await decide(pr({ reviews: [changes, approve('ross')] }), rules, inTeam);
    expect(d).toMatchObject({ ok: false, title: 'Changes requested' });
    // A comment doesn't change it; a later approval does.
    expect((await decide(pr({ reviews: [changes, { login: 'sam', state: 'COMMENTED', commitId: SHA }] }), rules, inTeam)).ok).toBe(false);
    expect((await decide(pr({ reviews: [changes, approve('sam')] }), rules, inTeam)).ok).toBe(true);
    // Someone else's change request on files they don't own doesn't.
    expect((await decide(pr({ reviews: [{ ...changes, login: 'rae' }, approve('sam')] }), rules, inTeam)).ok).toBe(true);
  });
});

describe('on GitHub', () => {
  afterEach(() => vi.unstubAllGlobals());

  /** A pull request on a fake GitHub; records the check runs posted. */
  function github(o: { files: { filename: string; previous_filename?: string }[]; reviews?: unknown[]; author?: string; state?: string; queueRef?: string }) {
    const posted: { head_sha: string; status: string; conclusion?: string; output: { title: string } }[] = [];
    vi.stubGlobal('fetch', async (input: string, init: RequestInit = {}) => {
      const u = new URL(input);
      const p = u.pathname;
      const ok = (body: unknown) => new Response(JSON.stringify(body));
      if (init.method === 'POST' && p.endsWith('/check-runs')) {
        posted.push(JSON.parse(String(init.body)));
        return ok({});
      }
      if (p.endsWith('/pulls/7'))
        return ok({ number: 7, state: o.state ?? 'open', user: { login: o.author ?? 'someone', type: 'User' }, head: { ref: 'feature/x', sha: SHA, repo: { full_name: 'unearthed-report/uk' } }, base: { ref: 'main' } });
      if (p.endsWith('/pulls/7/files')) return ok(u.searchParams.get('page') === '1' ? o.files : []);
      if (p.endsWith('/pulls/7/reviews')) return ok(u.searchParams.get('page') === '1' ? (o.reviews ?? []) : []);
      if (p.endsWith('/contents/.github/CODEOWNERS')) return ok({ content: btoa(CODEOWNERS) });
      const m = p.match(/\/teams\/([^/]+)\/memberships\/([^/]+)$/);
      if (m) return (members[m[1]!] ?? []).includes(m[2]!) ? ok({ state: 'active' }) : new Response('{}', { status: 404 });
      if (p.includes('/git/ref/heads/gh-readonly-queue/')) return o.queueRef ? ok({ object: { sha: o.queueRef } }) : new Response('{}', { status: 404 });
      return new Response('unexpected', { status: 500 });
    });
    return posted;
  }

  it('posts the result on the latest commit, counting a renamed file’s old path', async () => {
    let posted = github({ files: [{ filename: 'data/reports/x/report.md' }], reviews: [{ user: { login: 'sam' }, state: 'APPROVED', commit_id: SHA }] });
    expect((await checkPullRequest('t', 'unearthed-report/uk', 7)).ok).toBe(true);
    expect(posted).toEqual([expect.objectContaining({ head_sha: SHA, status: 'completed', conclusion: 'success' })]);

    // Moving a code file into data/ still needs a maintainer.
    posted = github({ files: [{ filename: 'data/reports/x/run.ts', previous_filename: 'scripts/run.ts' }], reviews: [{ user: { login: 'sam' }, state: 'APPROVED', commit_id: SHA }] });
    expect((await checkPullRequest('t', 'unearthed-report/uk', 7)).ok).toBe(false);
    // Waiting shows as in progress, not failed.
    expect(posted[0]).toMatchObject({ status: 'in_progress', output: { title: 'Waiting for approval' } });

    posted = github({ files: [{ filename: 'data/reports/x/report.md' }], state: 'closed' });
    expect((await checkPullRequest('t', 'unearthed-report/uk', 7)).posted).toBe(false);
    expect(posted).toEqual([]);
  });

  it('passes a merge queue group only if its ref points at that commit and the pull request passes', async () => {
    const group = 'b'.repeat(40);
    const ref = `refs/heads/gh-readonly-queue/main/pr-7-${'c'.repeat(40)}`;
    let posted = github({ files: [{ filename: 'data/reports/x/report.md' }], author: 'ross', queueRef: group });
    expect(await checkMergeGroup('t', 'unearthed-report/uk', ref, group)).toMatchObject({ ok: true });
    expect(posted.at(-1)).toMatchObject({ head_sha: group, conclusion: 'success' });

    posted = github({ files: [{ filename: 'data/reports/x/report.md' }], author: 'ross', queueRef: 'd'.repeat(40) });
    expect(await checkMergeGroup('t', 'unearthed-report/uk', ref, group)).toBeNull();
    expect(await checkMergeGroup('t', 'unearthed-report/uk', 'refs/heads/feature/x', group)).toBeNull();
    expect(posted).toEqual([]);
  });

  it('checks open pull requests and waiting merge queue groups every hour, in case a request was missed', async () => {
    const group = 'b'.repeat(40);
    const ref = `refs/heads/gh-readonly-queue/main/pr-7-${'c'.repeat(40)}`;
    const posted = github({ files: [{ filename: 'data/reports/x/report.md' }], author: 'ross', queueRef: group });
    const orig = globalThis.fetch;
    vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
      const p = new URL(input).pathname;
      if (p.endsWith('/pulls')) return new Response(JSON.stringify([{ number: 7 }]));
      if (p.includes('/git/matching-refs/')) return new Response(JSON.stringify([{ ref, object: { sha: group } }]));
      if (p.endsWith(`/commits/${group}/check-runs`)) return new Response(JSON.stringify({ total_count: 0 }));
      return orig(input, init);
    });
    expect(await checkOpenPullRequests('t', 'unearthed-report/uk')).toBe(2);
    expect(posted.map((c) => c.head_sha)).toEqual([SHA, SHA, group]);
  });
});

describe('POST /api/review-rules', () => {
  const env = (kv = memoryKv()) => ({ GITHUB_REPO: 'unearthed-report/uk', GITHUB_APP_ID: '1', GITHUB_APP_PRIVATE_KEY: 'x', RATE_LIMIT: kv }) as unknown as Env;
  const post = (body: unknown, e: Env) => reviewRulesRequest(new Request('https://api.test/api/review-rules', { method: 'POST', body: JSON.stringify(body) }), e);
  afterEach(() => vi.unstubAllGlobals());

  it('takes a pull request number or a merge queue group, and nothing else', async () => {
    for (const bad of [{}, { pr: 'x' }, { pr: -1 }, { pr: 1.5 }, { merge_group: { ref: 1 } }]) expect((await post(bad, env())).status).toBe(400);
  });

  it('checks a pull request at most every few seconds, and says when to try again', async () => {
    vi.stubGlobal('fetch', async () => new Response('down', { status: 500 }));
    const e = env();
    expect((await post({ pr: 7 }, e)).status).toBe(503);
    const again = await post({ pr: 7 }, e);
    expect(again.status).toBe(429);
    expect(again.headers.get('Retry-After')).toBe('10');
    expect((await post({ pr: 8 }, e)).status).toBe(503);
  });
});
