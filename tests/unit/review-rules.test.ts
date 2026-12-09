import { createHmac, generateKeyPairSync } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  checkMergeGroup,
  checkOpenPullRequests,
  checkPullRequest,
  decide,
  onlyListingUpdates,
  ownerOf,
  parseCodeowners,
  patternRegex,
  validSignature,
  webhookRequest,
  type PullRequestFacts,
  type TeamCheck,
} from '../../worker/src/review-rules.ts';
import type { Env, KVLike } from '../../worker/src/env.ts';
import { cleanupKey, getRecord, refreshPullRequest, saveRecord, type SubmissionRecord } from '../../worker/src/tracking.ts';
import { logSink } from '../../worker/src/log.ts';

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
const pr = (o: Partial<PullRequestFacts> = {}): PullRequestFacts => {
  const files = o.files ?? ['data/reports/2026/2026-12-08-ab12/report.md'];
  return {
    author: 'someone',
    authorIsBot: false,
    headRef: 'feature/x',
    headSha: SHA,
    sameRepo: true,
    reviews: [],
    changes: files.map((filename) => ({ filename, status: 'modified' })),
    ...o,
    files,
  };
};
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
  it('pass a maintainer’s pull request from a branch here, and the App’s listing checks that only update listings', async () => {
    expect((await decide(pr({ author: 'ross', files: ['worker/src/index.ts'] }), rules, inTeam)).ok).toBe(true);
    // From a fork, anyone with write access could push to it ("allow edits by maintainers").
    expect((await decide(pr({ author: 'ross', files: ['worker/src/index.ts'], sameRepo: false }), rules, inTeam)).ok).toBe(false);

    const app = { author: 'unearthed-report[bot]', authorIsBot: true, headRef: 'checks/2026-12-08' };
    const listings = ['data/listings/amazon-uk/B01I3MQ1PY.yaml', 'data/listings/ebay-uk/123456789.yaml'];
    expect(await decide(pr({ ...app, files: listings }), rules, inTeam)).toMatchObject({ ok: true, title: 'Listing checks by the App' });
    // Anything more than updating listings needs approving like any other pull request.
    const other = await decide(pr({ ...app, files: [...listings, 'data/reports/2026/x/report.md'] }), rules, inTeam);
    expect(other.ok).toBe(false);
    expect(other.summary).toContain('needs approving like any other');
    const added = pr({ ...app, files: listings, changes: [{ filename: listings[0]!, status: 'added' }] });
    expect((await decide(added, rules, inTeam)).ok).toBe(false);
    // Photo moves, website submissions, another bot, a fork, or a person's branch named like the App's.
    expect((await decide(pr({ ...app, headRef: 'photos/123' }), rules, inTeam)).ok).toBe(false);
    expect((await decide(pr({ ...app, headRef: 'submission/2026-12-08-ab12' }), rules, inTeam)).ok).toBe(false);
    expect((await decide(pr({ ...app, author: 'other-app[bot]', files: listings }), rules, inTeam)).ok).toBe(false);
    expect((await decide(pr({ ...app, files: listings, sameRepo: false }), rules, inTeam)).ok).toBe(false);
    expect((await decide(pr({ headRef: 'checks/x', files: listings }), rules, inTeam)).ok).toBe(false);
    // Another slug, from the Worker's settings.
    expect((await decide(pr({ ...app, author: 'other-app[bot]', files: listings }), rules, inTeam, { appBot: 'other-app[bot]' })).ok).toBe(true);
  });

  it('count only existing listings changed in place as listing updates', () => {
    const m = (filename: string, status = 'modified') => ({ filename, status });
    expect(onlyListingUpdates([m('data/listings/amazon-uk/B01I3MQ1PY.yaml')])).toBe(true);
    expect(onlyListingUpdates([])).toBe(false);
    for (const bad of [
      m('data/listings/amazon-uk/B01I3MQ1PY.yaml', 'added'),
      m('data/listings/amazon-uk/B01I3MQ1PY.yaml', 'removed'),
      m('data/listings/amazon-uk/B01I3MQ1PY.yaml', 'renamed'),
      m('data/listings/amazon-uk/deeper/B01.yaml'),
      m('data/listings/amazon-uk/B01I3MQ1PY.yml'),
      m('data/products/x.yaml'),
      m('.github/CODEOWNERS'),
    ])
      expect(onlyListingUpdates([bad]), JSON.stringify(bad)).toBe(false);
    expect(onlyListingUpdates([m('evidence/listings/a/b.yaml')], 'evidence')).toBe(true);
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

  const BASE = 'e'.repeat(40);
  const REPO = 'unearthed-report/uk';

  /** A pull request on a fake GitHub; records the check runs posted and the files asked for. */
  function github(o: {
    files: { filename: string; status?: string; previous_filename?: string }[];
    reviews?: unknown[];
    author?: string;
    state?: string;
    latest?: unknown[];
  }) {
    const posted: { head_sha: string; status: string; conclusion?: string; output: { title: string; summary: string } }[] = [];
    const compared: string[] = [];
    vi.stubGlobal('fetch', async (input: string, init: RequestInit = {}) => {
      const u = new URL(input);
      const p = u.pathname;
      const ok = (body: unknown) => new Response(JSON.stringify(body));
      if (init.method === 'POST' && p.endsWith('/check-runs')) {
        posted.push(JSON.parse(String(init.body)));
        return ok({});
      }
      if (p.includes('/check-runs')) return ok({ check_runs: o.latest ?? [] });
      if (p.endsWith('/pulls/7'))
        return ok({
          number: 7,
          state: o.state ?? 'open',
          user: { login: o.author ?? 'someone', type: 'User' },
          head: { ref: 'feature/x', sha: SHA, repo: { full_name: REPO } },
          base: { ref: 'main', sha: BASE },
        });
      const c = p.match(/\/compare\/(.+)$/);
      if (c) {
        compared.push(decodeURIComponent(c[1]!));
        return ok({ files: o.files.map((f) => ({ status: 'modified', ...f })) });
      }
      if (p.endsWith('/pulls/7/reviews')) return ok(u.searchParams.get('page') === '1' ? (o.reviews ?? []) : []);
      if (p.endsWith('/contents/.github/CODEOWNERS')) return ok({ content: btoa(CODEOWNERS) });
      const m = p.match(/\/teams\/([^/]+)\/memberships\/([^/]+)$/);
      if (m) return (members[m[1]!] ?? []).includes(m[2]!) ? ok({ state: 'active' }) : new Response('{}', { status: 404 });
      return new Response('unexpected', { status: 500 });
    });
    return { posted, compared };
  }

  it('posts the result on the latest commit, from the files between the exact commits, counting a renamed file’s old path', async () => {
    let gh = github({ files: [{ filename: 'data/reports/x/report.md' }], reviews: [{ user: { login: 'sam' }, state: 'APPROVED', commit_id: SHA }] });
    expect((await checkPullRequest('t', REPO, 7)).ok).toBe(true);
    expect(gh.posted).toEqual([expect.objectContaining({ head_sha: SHA, status: 'completed', conclusion: 'success' })]);
    expect(gh.compared).toEqual([`${BASE}...${SHA}`]);

    // Moving a code file into data/ still needs a maintainer.
    gh = github({ files: [{ filename: 'data/reports/x/run.ts', status: 'renamed', previous_filename: 'scripts/run.ts' }], reviews: [{ user: { login: 'sam' }, state: 'APPROVED', commit_id: SHA }] });
    expect((await checkPullRequest('t', REPO, 7)).ok).toBe(false);
    // Waiting shows as in progress, not failed.
    expect(gh.posted[0]).toMatchObject({ status: 'in_progress', output: { title: 'Waiting for approval' } });

    gh = github({ files: [{ filename: 'data/reports/x/report.md' }], state: 'closed' });
    expect((await checkPullRequest('t', REPO, 7)).posted).toBe(false);
    expect(gh.posted).toEqual([]);

    // More files than GitHub's comparison lists can't pass.
    gh = github({ files: Array.from({ length: 300 }, (_, i) => ({ filename: `data/reports/x/${i}.md` })), author: 'ross' });
    expect(await checkPullRequest('t', REPO, 7)).toMatchObject({ ok: false, title: 'Too many files' });
  });

  it('doesn’t post again what the App’s latest check on the commit already says', async () => {
    const first = github({ files: [{ filename: 'data/reports/x/report.md' }], author: 'ross' });
    await checkPullRequest('t', REPO, 7, { appId: '99' });
    const same = { status: 'completed', conclusion: 'success', output: first.posted[0]!.output };
    const again = github({ files: [{ filename: 'data/reports/x/report.md' }], author: 'ross', latest: [same] });
    expect(await checkPullRequest('t', REPO, 7, { appId: '99' })).toMatchObject({ ok: true, posted: false });
    expect(again.posted).toEqual([]);
    const changed = github({ files: [{ filename: 'data/reports/x/report.md' }], author: 'ross', latest: [{ ...same, conclusion: 'failure' }] });
    expect((await checkPullRequest('t', REPO, 7, { appId: '99' })).posted).toBe(true);
    expect(changed.posted).toHaveLength(1);
  });

  it('passes a merge queue group into main only if the pull request it was made for passes', async () => {
    const group = { head_sha: 'b'.repeat(40), head_ref: `refs/heads/gh-readonly-queue/main/pr-7-${'c'.repeat(40)}`, base_ref: 'refs/heads/main' };
    let gh = github({ files: [{ filename: 'data/reports/x/report.md' }], author: 'ross' });
    expect(await checkMergeGroup('t', REPO, group)).toMatchObject({ ok: true });
    expect(gh.posted.at(-1)).toMatchObject({ head_sha: group.head_sha, conclusion: 'success' });

    gh = github({ files: [{ filename: 'data/reports/x/report.md' }] });
    expect(await checkMergeGroup('t', REPO, group)).toMatchObject({ ok: false });
    // A group isn't "waiting": it fails.
    expect(gh.posted.at(-1)).toMatchObject({ head_sha: group.head_sha, status: 'completed', conclusion: 'failure' });

    gh = github({ files: [{ filename: 'data/reports/x/report.md' }], author: 'ross' });
    expect(await checkMergeGroup('t', REPO, { ...group, base_ref: 'refs/heads/other' })).toBeNull();
    expect(await checkMergeGroup('t', REPO, { ...group, head_ref: 'refs/heads/feature/x' })).toBeNull();
    expect(gh.posted).toEqual([]);
  });

  it('checks open pull requests every hour, in case a webhook was missed', async () => {
    const gh = github({ files: [{ filename: 'data/reports/x/report.md' }], author: 'ross' });
    const orig = globalThis.fetch;
    vi.stubGlobal('fetch', async (input: string, init?: RequestInit) =>
      new URL(input).pathname.endsWith('/pulls') ? new Response(JSON.stringify([{ number: 7 }])) : orig(input, init),
    );
    expect(await checkOpenPullRequests('t', REPO)).toBe(1);
    expect(gh.posted.map((c) => c.head_sha)).toEqual([SHA]);
  });
});

describe('the review App’s webhook', () => {
  afterEach(() => vi.unstubAllGlobals());

  const SECRET = 'webhook-secret';
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const env = (o: Partial<Env> = {}) =>
    ({
      GITHUB_REPO: 'unearthed-report/uk',
      REVIEW_APP_ID: '99',
      REVIEW_APP_PRIVATE_KEY: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
      REVIEW_WEBHOOK_SECRET: SECRET,
      ...o,
    }) as unknown as Env;
  const sign = (body: string, secret = SECRET) => `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;
  const deliver = (event: string, payload: unknown, o: { signature?: string; e?: Env } = {}) => {
    const body = JSON.stringify(payload);
    return webhookRequest(
      new Request('https://api.test/api/github/webhook', {
        method: 'POST',
        body,
        headers: { 'X-GitHub-Event': event, 'X-Hub-Signature-256': o.signature ?? sign(body), 'Content-Type': 'application/json' },
      }),
      o.e ?? env(),
    );
  };
  const repository = { full_name: 'unearthed-report/uk' };

  /** Every GitHub call fails, so a check that's attempted answers 503. */
  const githubDown = () => {
    const calls: string[] = [];
    vi.stubGlobal('fetch', async (input: string) => {
      calls.push(new URL(input).pathname);
      return new Response('down', { status: 500 });
    });
    return calls;
  };

  it('checks the signature against the exact body', async () => {
    const body = new TextEncoder().encode('{"a":1}');
    expect(await validSignature(SECRET, body, sign('{"a":1}'))).toBe(true);
    expect(await validSignature(SECRET, body, sign('{"a":2}'))).toBe(false);
    expect(await validSignature(SECRET, body, sign('{"a":1}', 'other'))).toBe(false);
    expect(await validSignature(SECRET, body, null)).toBe(false);
    expect(await validSignature(SECRET, body, 'sha1=abc')).toBe(false);
    expect(await validSignature('', body, sign('{"a":1}', ''))).toBe(false);
  });

  it('refuses unsigned or wrongly signed deliveries, and does nothing without a secret', async () => {
    const calls = githubDown();
    const payload = { action: 'opened', repository, pull_request: { number: 7 } };
    expect((await deliver('pull_request', payload, { signature: sign('{}') })).status).toBe(401);
    expect((await deliver('pull_request', payload, { signature: '' })).status).toBe(401);
    expect((await deliver('pull_request', payload, { e: env({ REVIEW_WEBHOOK_SECRET: undefined }) })).status).toBe(503);
    expect(calls).toEqual([]);
  });

  it('answers pings, and ignores other repositories, actions and events', async () => {
    const calls = githubDown();
    expect((await deliver('ping', { zen: 'x' })).status).toBe(200);
    expect((await deliver('pull_request', { action: 'opened', repository: { full_name: 'someone/else' }, pull_request: { number: 7 } })).status).toBe(202);
    expect((await deliver('pull_request', { action: 'labeled', repository, pull_request: { number: 7 } })).status).toBe(202);
    expect((await deliver('pull_request', { action: 'edited', repository, pull_request: { number: 7 }, changes: { title: {} } })).status).toBe(202);
    expect((await deliver('issues', { action: 'opened', repository })).status).toBe(202);
    expect((await deliver('merge_group', { action: 'destroyed', repository })).status).toBe(202);
    expect(calls).toEqual([]);
  });

  it('checks the pull request on pull request, review and base-change events, and merge groups', async () => {
    for (const [event, payload] of [
      ['pull_request', { action: 'synchronize', repository, pull_request: { number: 7 } }],
      ['pull_request', { action: 'edited', repository, pull_request: { number: 7 }, changes: { base: { ref: { from: 'x' } } } }],
      ['pull_request_review', { action: 'submitted', repository, pull_request: { number: 7 } }],
      ['merge_group', { action: 'checks_requested', repository, merge_group: { head_sha: 'b'.repeat(40), head_ref: `refs/heads/gh-readonly-queue/main/pr-7-${'c'.repeat(40)}`, base_ref: 'refs/heads/main' } }],
    ] as const) {
      const calls = githubDown();
      // Asking GitHub for a token is the first step: it fails here, so the answer is 503.
      expect((await deliver(event, payload)).status, `${event} ${payload.action}`).toBe(503);
      expect(calls.length).toBeGreaterThan(0);
    }
  });

  it('needs the review App to be set up', async () => {
    const calls = githubDown();
    expect((await deliver('pull_request', { action: 'opened', repository, pull_request: { number: 7 } }, { e: env({ REVIEW_APP_ID: undefined }) })).status).toBe(503);
    expect(calls).toEqual([]);
  });

  describe('a web submission’s pull request closing', () => {
    const memoryKv = (): KVLike => {
      const m = new Map<string, { value: string; metadata?: unknown }>();
      return {
        get: async (k) => m.get(k)?.value ?? null,
        put: async (k, value, o) => void m.set(k, { value, metadata: o?.metadata }),
        delete: async (k) => void m.delete(k),
        list: async <M>({ prefix }: { prefix: string }) => ({
          keys: [...m].filter(([k]) => k.startsWith(prefix)).map(([name, v]) => ({ name, metadata: v.metadata as M })),
          list_complete: true,
        }),
      };
    };
    const rec: SubmissionRecord = {
      id: '2026-12-08-ymtf', state: 'open', title: 'Lamp', listing: 'amazon-uk/B0X', userId: 1, login: 'someone', credited: false,
      createdAt: '2026-12-08T09:00:00Z', updatedAt: '2026-12-08T10:00:00Z', pr: { number: 66, url: 'https://github.com/unearthed-report/uk/pull/66' },
      prOpenedAt: '2026-12-08T10:00:00Z',
    };
    const closed = (o: { number?: number; merged?: boolean; repo?: string; ref?: string } = {}) => ({
      action: 'closed',
      repository,
      pull_request: {
        number: o.number ?? 66, merged: o.merged ?? true, merged_at: '2026-12-09T12:30:00Z', closed_at: '2026-12-09T12:30:00Z',
        head: { ref: o.ref ?? 'submission/2026-12-08-ymtf', repo: { full_name: o.repo ?? 'unearthed-report/uk' } },
      },
    });

    it('settles it at once, and logs how long the review took', async () => {
      githubDown(); // only the branch tidy-up calls GitHub, and that may fail
      const TRACKING = memoryKv();
      await saveRecord(TRACKING, rec);
      const lines: Record<string, unknown>[] = [];
      const write = logSink.write;
      logSink.write = (_level, line) => void lines.push(line);
      try {
        const res = await deliver('pull_request', closed(), { e: env({ TRACKING } as Partial<Env>) });
        expect(res.status).toBe(200);
        expect((await getRecord(TRACKING, rec.id))?.state).toBe('merged');
        const state = lines.find((l) => l.event === 'submission.state')!;
        expect(state).toMatchObject({ id: rec.id, pr: 66, to: 'merged', via: 'webhook', ms: 26.5 * 3600_000 });
        expect(state.message).toBe('Submission 2026-12-08-ymtf: PR #66 merged after 1d 2h (seen by webhook) [submission.state]');
      } finally {
        logSink.write = write;
      }
    });

    it('settles it once, when the hourly check works from a stale copy of the record', async () => {
      const TRACKING = memoryKv();
      await saveRecord(TRACKING, rec);
      const e = env({ TRACKING } as Partial<Env>);
      const lines: Record<string, unknown>[] = [];
      const write = logSink.write;
      logSink.write = (_level, line) => void lines.push(line);
      try {
        githubDown();
        expect((await deliver('pull_request', closed(), { e })).status).toBe(200);
        // The hourly check's copy still says open, and GitHub says merged.
        vi.stubGlobal('fetch', async () => Response.json({ state: 'closed', merged_at: '2026-12-09T12:30:00Z' }));
        const after = await refreshPullRequest(e, async () => 'inst', rec, 0);
        expect(after.state).toBe('merged');
        expect(lines.filter((l) => l.event === 'submission.state')).toHaveLength(1);
      } finally {
        logSink.write = write;
      }
    });

    it('keeps a closed one’s branch, and tracks it again if it’s reopened', async () => {
      const calls: string[] = [];
      vi.stubGlobal('fetch', async (input: string, init: RequestInit = {}) => {
        calls.push(`${init.method ?? 'GET'} ${new URL(input).pathname}`);
        return new Response('down', { status: 500 });
      });
      const TRACKING = memoryKv();
      await saveRecord(TRACKING, rec);
      const e = env({ TRACKING } as Partial<Env>);
      expect((await deliver('pull_request', closed({ merged: false }), { e })).status).toBe(200);
      expect((await getRecord(TRACKING, rec.id))?.state).toBe('closed');
      expect(await TRACKING.get(cleanupKey(rec.id))).not.toBeNull();
      expect(calls.filter((c) => c.startsWith('DELETE'))).toEqual([]);

      // Reopened: open again, the photo cleanup cancelled. (The review check after it fails here: GitHub is down.)
      await deliver('pull_request', { ...closed({ merged: false }), action: 'reopened' }, { e });
      expect((await getRecord(TRACKING, rec.id))?.state).toBe('open');
      expect(await TRACKING.get(cleanupKey(rec.id))).toBeNull();
    });

    it('ignores other pull requests: a fork’s branch of the same name, another number, or not a submission', async () => {
      githubDown();
      const TRACKING = memoryKv();
      await saveRecord(TRACKING, rec);
      const e = env({ TRACKING } as Partial<Env>);
      expect((await deliver('pull_request', closed({ repo: 'someone/fork' }), { e })).status).toBe(202);
      expect((await deliver('pull_request', closed({ number: 67 }), { e })).status).toBe(202);
      expect((await deliver('pull_request', closed({ ref: 'feature/x' }), { e })).status).toBe(202);
      expect((await getRecord(TRACKING, rec.id))?.state).toBe('open');
    });
  });

  describe('a /verify’d pull request closing', () => {
    const S = 'd'.repeat(64);
    const memoryKv = (): KVLike => {
      const m = new Map<string, { value: string; metadata?: unknown }>();
      return {
        get: async (k) => m.get(k)?.value ?? null,
        put: async (k, value, o) => void m.set(k, { value, metadata: o?.metadata }),
        delete: async (k) => void m.delete(k),
      };
    };
    const githubWithReport = () =>
      vi.stubGlobal('fetch', async (input: string) => {
        const u = new URL(input);
        if (u.pathname.endsWith('/installation')) return Response.json({ id: 7 });
        if (u.pathname.endsWith('/access_tokens')) return Response.json({ token: 'inst', expires_at: new Date(Date.now() + 3600_000).toISOString() });
        if (u.pathname.endsWith('/pulls/70/files')) return Response.json([{ filename: 'data/reports/2026/2026-12-09-abcd/report.md', status: 'added' }]);
        if (u.pathname.endsWith('/pulls/70')) return Response.json({ head: { sha: 'h70' } });
        if (u.pathname.includes('/contents/')) return Response.json({ content: Buffer.from(`---\nphotos:\n  - file: a.jpg\n    sha256: ${S}\n---\n`).toString('base64') });
        return new Response('down', { status: 500 });
      });
    const closed = (o: { merged?: boolean; labels?: string[]; ref?: string; repo?: string } = {}) => ({
      action: 'closed',
      repository,
      pull_request: {
        number: 70, merged: o.merged ?? false, merged_at: null, closed_at: '2026-12-09T12:30:00Z',
        labels: (o.labels ?? []).map((name) => ({ name })),
        head: { ref: o.ref ?? 'feature/x', repo: { full_name: o.repo ?? 'unearthed-report/uk' } },
      },
    });

    it('schedules its photos when it’s labelled verified, or a fork’s replacement, and cancels that if it’s reopened', async () => {
      for (const payload of [closed({ labels: ['verified'] }), closed({ ref: 'verified/41' }), closed({ labels: ['verified'], repo: 'someone/fork' })]) {
        githubWithReport();
        const TRACKING = memoryKv();
        // Nothing hidden yet, so reopening finds no photo to put back.
        const PHOTOS = { get: async () => null, delete: async () => undefined };
        const e = env({ TRACKING, PHOTOS } as unknown as Partial<Env>);
        const res = await deliver('pull_request', payload, { e });
        expect(res.status).toBe(200);
        expect(await TRACKING.get('photos:pr-70')).toBe(JSON.stringify([S]));
        expect(await TRACKING.get(cleanupKey('pr-70'))).not.toBeNull();
        await deliver('pull_request', { ...payload, action: 'reopened' }, { e });
        expect(await TRACKING.get(cleanupKey('pr-70'))).toBeNull();
      }
    });

    it('leaves merged ones and other pull requests alone', async () => {
      const calls = githubDown();
      const TRACKING = memoryKv();
      const e = env({ TRACKING } as Partial<Env>);
      expect((await deliver('pull_request', closed({ labels: ['verified'], merged: true }), { e })).status).toBe(202);
      expect((await deliver('pull_request', closed(), { e })).status).toBe(202);
      // Someone's fork with a branch called verified/: only this repository's verified/ branches count.
      expect((await deliver('pull_request', closed({ ref: 'verified/41', repo: 'someone/fork' }), { e })).status).toBe(202);
      expect(calls).toEqual([]);
      expect(await TRACKING.get(cleanupKey('pr-70'))).toBeNull();
    });
  });
});
