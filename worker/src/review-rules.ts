/**
 * The "Review rules" check: who has to approve a pull request before it can merge, posted by the
 * App so that no workflow can fake it (the ruleset on main pins the check to the App).
 *
 * - Opened by a maintainer: passes. Only maintainers, the App and tool bots can push to branches in
 *   the repository (the "Maintainer branches" ruleset in infra/), so nobody else can add to it.
 * - The App's own listing checks and photo moves (checks/, photos/): pass. "Pull request scope"
 *   keeps them to data, and only the App can create those branches.
 * - Anything else, including website submissions: every changed file needs an approval of the
 *   latest commit from one of its code owners (.github/CODEOWNERS on the base branch, never the
 *   pull request's own copy), or from a maintainer. Files with no code owner need a maintainer.
 *   A change request from someone whose approval would count holds it back.
 *
 * Triggered by .github/workflows/review-rules.yml (pull request, review and merge queue events),
 * with the hourly cron as a backstop. Anyone may ask for a pull request to be checked again: the
 * answer comes from GitHub, not from the request.
 */
import type { Env } from './env.ts';
import { gh, installationToken } from './github.ts';

export const CHECK_NAME = 'Review rules';
export const MAINTAINERS_TEAM = 'maintainers';
/** The App's own branches that merge themselves (worker/src/checks.ts, .github/workflows/photos.yml). */
export const SELF_MERGING_PREFIXES = ['checks/', 'photos/'];
/** Separate from the submission token, so the queue still works if these aren't granted yet. */
export const REVIEW_PERMISSIONS: Record<string, string> = { checks: 'write', pull_requests: 'read', contents: 'read', members: 'read' };

// --- CODEOWNERS ---------------------------------------------------------------------------------

export interface OwnerRule {
  pattern: string;
  test: RegExp;
  /** Team slugs (from @org/slug, for this organisation only) and user logins (from @login). */
  teams: string[];
  users: string[];
}

/** The subset of CODEOWNERS (gitignore-style) patterns used here: *, **, ?, /anchored and dir/. */
export function patternRegex(pattern: string): RegExp {
  const dir = pattern.endsWith('/');
  const p = pattern.replace(/^\//, '').replace(/\/$/, '');
  const anchored = pattern.startsWith('/') || p.includes('/');
  const body = p
    .split(/(\*\*\/?|\*|\?)/)
    .map((part) => (part === '**/' ? '(?:.*/)?' : part === '**' ? '.*' : part === '*' ? '[^/]*' : part === '?' ? '[^/]' : part.replace(/[.+^${}()|[\]\\]/g, '\\$&')))
    .join('');
  return new RegExp(`^${anchored ? '' : '(?:.*/)?'}${body}${dir ? '/' : '(?:/|$)'}`);
}

export function parseCodeowners(text: string, org: string): OwnerRule[] {
  const rules: OwnerRule[] = [];
  for (const raw of text.split('\n')) {
    const line = raw.replace(/(^|\s)#.*$/, '').trim();
    if (!line) continue;
    const [pattern, ...owners] = line.split(/\s+/);
    const teams: string[] = [];
    const users: string[] = [];
    for (const o of owners) {
      const t = o.match(/^@([^/\s]+)\/([^/\s]+)$/);
      if (t) {
        if (t[1]!.toLowerCase() === org.toLowerCase()) teams.push(t[2]!.toLowerCase());
      } else if (/^@[A-Za-z0-9-]+$/.test(o)) users.push(o.slice(1).toLowerCase());
    }
    rules.push({ pattern: pattern!, test: patternRegex(pattern!), teams, users });
  }
  return rules;
}

/** The last matching rule wins, as on GitHub. */
export const ownerOf = (rules: OwnerRule[], path: string) => rules.findLast((r) => r.test.test(path));

// --- The decision -------------------------------------------------------------------------------

export interface Review {
  login: string;
  state: string;
  commitId: string;
}

export interface PullRequestFacts {
  author: string;
  authorIsBot: boolean;
  headRef: string;
  headSha: string;
  /** The head branch is in this repository (not a fork). */
  sameRepo: boolean;
  /** Changed files, including the old path of anything renamed. */
  files: string[];
  reviews: Review[];
}

export interface Decision {
  ok: boolean;
  title: string;
  summary: string;
}

/** Whether `login` is in `team`; asked once per pair. */
export type TeamCheck = (team: string, login: string) => Promise<boolean>;

export async function decide(pr: PullRequestFacts, rules: OwnerRule[], inTeam: TeamCheck): Promise<Decision> {
  const author = pr.author.toLowerCase();
  if (await inTeam(MAINTAINERS_TEAM, author)) {
    return { ok: true, title: 'Opened by a maintainer', summary: `@${pr.author} is a maintainer, so no other approval is needed.` };
  }
  if (pr.authorIsBot && pr.sameRepo && SELF_MERGING_PREFIXES.some((p) => pr.headRef.startsWith(p))) {
    return { ok: true, title: 'Automatic change by the App', summary: 'Listing checks and photo moves merge themselves; *Pull request scope* keeps them to data.' };
  }

  // Each reviewer's latest approval or change request counts; comments don't change it.
  const latest = new Map<string, Review>();
  for (const r of pr.reviews) {
    const login = r.login.toLowerCase();
    if (login === author) continue;
    if (r.state === 'APPROVED' || r.state === 'CHANGES_REQUESTED' || r.state === 'DISMISSED') latest.set(login, r);
  }
  const approvers = [...latest].filter(([, r]) => r.state === 'APPROVED' && r.commitId === pr.headSha).map(([l]) => l);
  const blockers = [...latest].filter(([, r]) => r.state === 'CHANGES_REQUESTED').map(([l]) => l);

  // Group the files by who must approve them.
  const groups = new Map<string, { teams: string[]; users: string[]; files: string[] }>();
  for (const file of pr.files) {
    const rule = ownerOf(rules, file);
    const teams = rule && (rule.teams.length || rule.users.length) ? rule.teams : [MAINTAINERS_TEAM];
    const users = rule && (rule.teams.length || rule.users.length) ? rule.users : [];
    const key = `${teams.join(',')}|${users.join(',')}`;
    const g = groups.get(key) ?? { teams, users, files: [] };
    g.files.push(file);
    groups.set(key, g);
  }

  const counts = async (login: string, g: { teams: string[]; users: string[] }) => {
    if (g.users.includes(login)) return true;
    for (const t of [...g.teams, MAINTAINERS_TEAM]) if (await inTeam(t, login)) return true;
    return false;
  };
  const owners = (g: { teams: string[]; users: string[] }) =>
    [...g.teams.map((t) => `the ${t} team`), ...g.users.map((u) => `@${u}`), ...(g.teams.includes(MAINTAINERS_TEAM) ? [] : ['a maintainer'])].join(' or ');
  const list = (files: string[]) => files.slice(0, 5).map((f) => `\`${f}\``).join(', ') + (files.length > 5 ? ` and ${files.length - 5} more` : '');

  const lines: string[] = [];
  let ok = true;
  const held: string[] = [];
  for (const g of groups.values()) {
    for (const b of blockers) if ((await counts(b, g)) && !held.includes(b)) held.push(b);
    const by: string[] = [];
    for (const a of approvers) if (await counts(a, g)) by.push(a);
    if (by.length) lines.push(`- ✅ ${list(g.files)}: approved by ${by.map((a) => `@${a}`).join(', ')}`);
    else {
      ok = false;
      lines.push(`- ⏳ ${list(g.files)}: needs an approval from ${owners(g)}`);
    }
  }
  if (held.length) {
    ok = false;
    lines.unshift(`- ✋ Changes requested by ${held.map((h) => `@${h}`).join(', ')}`);
  }
  if (!pr.files.length) {
    ok = false;
    lines.push('- No changed files.');
  }
  const title = ok ? 'Approved by the code owners' : held.length ? 'Changes requested' : 'Waiting for approval';
  return { ok, title, summary: `${lines.join('\n')}\n\nOnly approvals of the latest commit count. Code owners are in \`.github/CODEOWNERS\` on the base branch.` };
}

// --- GitHub -------------------------------------------------------------------------------------

interface ApiPull {
  number: number;
  state: string;
  user: { login: string; type: string };
  head: { ref: string; sha: string; repo: { full_name: string } | null };
  base: { ref: string };
}

async function pages<T>(token: string, path: string, max: number): Promise<T[]> {
  const out: T[] = [];
  for (let page = 1; page <= max; page++) {
    const batch = await gh<T[]>(token, 'GET', `${path}${path.includes('?') ? '&' : '?'}per_page=100&page=${page}`);
    out.push(...batch);
    if (batch.length < 100) return out;
  }
  throw new Error(`more than ${max * 100} results for ${path}`);
}

export function teamChecker(token: string, org: string): TeamCheck {
  const cache = new Map<string, Promise<boolean>>();
  return (team, login) => {
    const key = `${team}/${login.toLowerCase()}`;
    let p = cache.get(key);
    if (!p) {
      p = gh<{ state: string }>(token, 'GET', `/orgs/${org}/teams/${encodeURIComponent(team)}/memberships/${encodeURIComponent(login)}`).then(
        (m) => m.state === 'active',
        (e: unknown) => {
          if (e instanceof Error && / 404 /.test(e.message)) return false;
          throw e;
        },
      );
      cache.set(key, p);
    }
    return p;
  };
}

/** Check one pull request against the rules and post the result on its latest commit. */
export async function checkPullRequest(token: string, repo: string, number: number): Promise<Decision & { sha: string; posted: boolean }> {
  const org = repo.split('/')[0]!;
  const pr = await gh<ApiPull>(token, 'GET', `/repos/${repo}/pulls/${number}`);
  if (pr.state !== 'open') return { ok: false, title: 'Not open', summary: 'Only open pull requests are checked.', sha: pr.head.sha, posted: false };
  const files = await pages<{ filename: string; previous_filename?: string }>(token, `/repos/${repo}/pulls/${number}/files`, 30);
  const reviews = await pages<{ user: { login: string } | null; state: string; commit_id: string }>(token, `/repos/${repo}/pulls/${number}/reviews`, 10);
  const codeowners = await gh<{ content: string }>(token, 'GET', `/repos/${repo}/contents/.github/CODEOWNERS?ref=${encodeURIComponent(pr.base.ref)}`).then(
    (c) => new TextDecoder().decode(Uint8Array.from(atob(c.content.replace(/\s/g, '')), (ch) => ch.charCodeAt(0))),
    () => '',
  );
  const decision = await decide(
    {
      author: pr.user.login,
      authorIsBot: pr.user.type === 'Bot',
      headRef: pr.head.ref,
      headSha: pr.head.sha,
      sameRepo: pr.head.repo?.full_name === repo,
      files: files.flatMap((f) => (f.previous_filename ? [f.filename, f.previous_filename] : [f.filename])),
      reviews: reviews.flatMap((r) => (r.user ? [{ login: r.user.login, state: r.state, commitId: r.commit_id }] : [])),
    },
    parseCodeowners(codeowners, org),
    teamChecker(token, org),
  );
  await postCheck(token, repo, pr.head.sha, decision);
  return { ...decision, sha: pr.head.sha, posted: true };
}

/**
 * Waiting for an approval shows as in progress, not failed: nothing is wrong with the pull
 * request yet. A change request fails.
 */
async function postCheck(token: string, repo: string, sha: string, d: Decision): Promise<void> {
  const waiting = !d.ok && d.title === 'Waiting for approval';
  await gh(token, 'POST', `/repos/${repo}/check-runs`, {
    name: CHECK_NAME,
    head_sha: sha,
    ...(waiting ? { status: 'in_progress' } : { status: 'completed', conclusion: d.ok ? 'success' : 'failure' }),
    output: { title: d.title, summary: d.summary },
  });
}

const QUEUE_REF = /^(?:refs\/heads\/)?(gh-readonly-queue\/[^/]+\/pr-(\d+)-[0-9a-f]{40})$/;

/**
 * A merge queue group: passes if the pull request it was made for still passes. Earlier pull
 * requests in the same group were checked in their own groups. The group's ref must exist and
 * point at `sha`, so this can't be pointed at any other commit.
 */
export async function checkMergeGroup(token: string, repo: string, ref: string, sha: string): Promise<Decision | null> {
  const m = ref.match(QUEUE_REF);
  if (!m || !/^[0-9a-f]{40}$/.test(sha)) return null;
  const head = await gh<{ object: { sha: string } }>(token, 'GET', `/repos/${repo}/git/ref/heads/${m[1]!.split('/').map(encodeURIComponent).join('/')}`).catch(() => null);
  if (head?.object.sha !== sha) return null;
  const pr = await checkPullRequest(token, repo, Number(m[2]));
  const d: Decision = { ok: pr.ok, title: pr.ok ? `#${m[2]} passes the review rules` : `#${m[2]} doesn't pass the review rules`, summary: pr.summary };
  await gh(token, 'POST', `/repos/${repo}/check-runs`, { name: CHECK_NAME, head_sha: sha, status: 'completed', conclusion: d.ok ? 'success' : 'failure', output: { title: d.title, summary: d.summary } });
  return d;
}

/**
 * Hourly backstop, in case a workflow's request didn't arrive: every open pull request, and every
 * merge queue group waiting for this check.
 */
export async function checkOpenPullRequests(token: string, repo: string): Promise<number> {
  const open = await pages<{ number: number }>(token, `/repos/${repo}/pulls?state=open`, 3);
  for (const p of open) await checkPullRequest(token, repo, p.number);
  const groups = await gh<{ ref: string; object: { sha: string } }[]>(token, 'GET', `/repos/${repo}/git/matching-refs/heads/gh-readonly-queue/`);
  for (const g of groups) {
    const done = await gh<{ total_count: number }>(token, 'GET', `/repos/${repo}/commits/${g.object.sha}/check-runs?check_name=${encodeURIComponent(CHECK_NAME)}`);
    if (!done.total_count) await checkMergeGroup(token, repo, g.ref, g.object.sha);
  }
  return open.length + groups.length;
}

export const reviewToken = (env: Env) => installationToken(env.GITHUB_APP_ID, env.GITHUB_APP_PRIVATE_KEY, env.GITHUB_REPO, REVIEW_PERMISSIONS);

/** Requests per hour, across everyone; each costs about six GitHub API calls. */
export const REVIEW_CHECKS_PER_HOUR = 600;
/** Seconds between checks of the same pull request; sooner gets a 429 (the workflow retries). */
export const REVIEW_CHECK_GAP = 10;

/**
 * POST /api/review-rules {"pr": 12} or {"merge_group": {"ref": "...", "sha": "..."}}. No sign-in:
 * the result depends only on GitHub's state, so the worst a stranger can do is spend API calls,
 * which the limits above bound.
 */
export async function reviewRulesRequest(req: Request, env: Env): Promise<Response> {
  const b = (await req.json().catch(() => null)) as { pr?: unknown; merge_group?: { ref?: unknown; sha?: unknown } } | null;
  const pr = typeof b?.pr === 'number' && Number.isInteger(b.pr) && b.pr > 0 ? b.pr : null;
  const group = typeof b?.merge_group?.ref === 'string' && typeof b.merge_group.sha === 'string' ? { ref: b.merge_group.ref, sha: b.merge_group.sha } : null;
  if (!pr && !group) return Response.json({ error: 'invalid' }, { status: 400 });
  const key = pr ? `review-rules:pr:${pr}` : `review-rules:group:${group!.sha}`;
  const hour = `review-rules:hour:${new Date().toISOString().slice(0, 13)}`;
  const busy = () => Response.json({ error: 'busy' }, { status: 429, headers: { 'Retry-After': String(REVIEW_CHECK_GAP) } });
  if (env.RATE_LIMIT) {
    const [last, used] = await Promise.all([env.RATE_LIMIT.get(key), env.RATE_LIMIT.get(hour)]);
    if (last && Date.now() - Number(last) < REVIEW_CHECK_GAP * 1000) return busy();
    if (Number(used ?? 0) >= REVIEW_CHECKS_PER_HOUR) return busy();
    await Promise.all([env.RATE_LIMIT.put(key, String(Date.now()), { expirationTtl: 60 }), env.RATE_LIMIT.put(hour, String(Number(used ?? 0) + 1), { expirationTtl: 7200 })]);
  }
  try {
    const token = await reviewToken(env);
    if (pr) {
      const d = await checkPullRequest(token, env.GITHUB_REPO, pr);
      return Response.json({ ok: d.ok, title: d.title });
    }
    const d = await checkMergeGroup(token, env.GITHUB_REPO, group!.ref, group!.sha);
    return d ? Response.json({ ok: d.ok, title: d.title }) : Response.json({ error: 'not a merge queue group' }, { status: 400 });
  } catch (e) {
    console.error('review rules failed:', String(e));
    return Response.json({ error: 'unavailable' }, { status: 503 });
  }
}
