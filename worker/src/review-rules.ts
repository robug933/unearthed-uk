/**
 * The "Review rules" check: who has to approve a pull request before it can merge. Posted by the
 * review App (docs/apps/review-app.md), whose key is only in this Worker, and the ruleset on main
 * pins the check to that App, so neither a workflow nor the submission App can fake it.
 *
 * - Opened by a maintainer, from a branch in this repository: passes. Only maintainers, the
 *   submission App and tool bots can push to branches here (the "who pushes" ruleset in infra/).
 * - The submission App's daily listing checks (checks/): pass if every file is an existing
 *   listing's YAML, changed in place. Anything else the App opens needs an approval like any other.
 * - Anything else, including website submissions and photo moves: every changed file needs an
 *   approval of the latest commit from one of its code owners (.github/CODEOWNERS on the base
 *   branch, never the pull request's own copy), or from a maintainer. Files with no code owner need
 *   a maintainer. A change request from someone whose approval would count holds it back.
 *
 * Triggered by the review App's webhooks (pull requests, reviews and merge queue groups, each
 * signed by GitHub), with the hourly cron as a backstop for pull requests. The files are read
 * from GitHub's comparison of the exact commits, so the answer is about the commit it's posted on.
 */
import type { Env } from './env.ts';
import { gh, installationToken, githubFields } from './github.ts';
import { submissionClosed, submissionReopened } from './tracking.ts';
import { cancelCleanup, scheduleVerifiedCleanup, verifiedCleanupId } from './cleanup.ts';
import { errorText, log } from './log.ts';

export const CHECK_NAME = 'Review rules';
export const MAINTAINERS_TEAM = 'maintainers';
/** The submission App's branches that merge themselves: the daily listing checks (worker/src/checks.ts). */
export const SELF_MERGING_PREFIX = 'checks/';
/** What the review App's token may do. */
export const REVIEW_PERMISSIONS: Record<string, string> = { checks: 'write', pull_requests: 'read', contents: 'read', members: 'read' };
/** GitHub's comparison lists at most this many files; a pull request with more can't be checked. */
export const MAX_FILES = 300;

/** Settings from the Worker's environment (`reviewOptions`). */
export interface ReviewOptions {
  /** The review App's ID: only its own earlier check runs are compared with (to skip reposting). */
  appId?: string;
  /** The submission App's user, "<slug>[bot]". */
  appBot?: string;
  /** Where data/ lives in the repository. */
  dataPath?: string;
  /** The branch pull requests merge into. */
  baseBranch?: string;
}

export const DEFAULT_APP_BOT = 'unearthed-report[bot]';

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
  /** Each changed file with how it changed (added, modified, removed, renamed, ...). */
  changes: FileChange[];
  reviews: Review[];
}

export interface FileChange {
  filename: string;
  status: string;
  previous_filename?: string;
}

export interface Decision {
  ok: boolean;
  title: string;
  summary: string;
}

/** Whether `login` is in `team`; asked once per pair. */
export type TeamCheck = (team: string, login: string) => Promise<boolean>;

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A listing check changes existing listings' YAML in place, and nothing else. */
export function onlyListingUpdates(changes: FileChange[], dataPath = 'data'): boolean {
  const listing = new RegExp(`^${escapeRegex(dataPath.replace(/\/+$/, ''))}/listings/[^/]+/[^/]+\\.yaml$`);
  return changes.length > 0 && changes.every((c) => c.status === 'modified' && listing.test(c.filename));
}

export async function decide(pr: PullRequestFacts, rules: OwnerRule[], inTeam: TeamCheck, opts: ReviewOptions = {}): Promise<Decision> {
  const author = pr.author.toLowerCase();
  if (pr.sameRepo && (await inTeam(MAINTAINERS_TEAM, author))) {
    return { ok: true, title: 'Opened by a maintainer', summary: `@${pr.author} is a maintainer, so no other approval is needed.` };
  }
  const appBot = (opts.appBot || DEFAULT_APP_BOT).toLowerCase();
  const appListingCheck = pr.authorIsBot && author === appBot && pr.sameRepo && pr.headRef.startsWith(SELF_MERGING_PREFIX);
  if (appListingCheck && onlyListingUpdates(pr.changes, opts.dataPath)) {
    return { ok: true, title: 'Listing checks by the App', summary: 'Every file is an existing listing, changed in place, so the daily listing checks merge themselves.' };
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
  if (appListingCheck) lines.unshift('- ⚠️ Not only existing listings changed in place, so this needs approving like any other pull request.');
  const title = ok ? 'Approved by the code owners' : held.length ? 'Changes requested' : 'Waiting for approval';
  return { ok, title, summary: `${lines.join('\n')}\n\nOnly approvals of the latest commit count. Code owners are in \`.github/CODEOWNERS\` on the base branch.` };
}

// --- GitHub -------------------------------------------------------------------------------------

interface ApiPull {
  number: number;
  state: string;
  user: { login: string; type: string };
  head: { ref: string; sha: string; repo: { full_name: string } | null };
  base: { ref: string; sha: string };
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
export async function checkPullRequest(token: string, repo: string, number: number, opts: ReviewOptions = {}): Promise<Decision & { sha: string; posted: boolean }> {
  const org = repo.split('/')[0]!;
  const pr = await gh<ApiPull>(token, 'GET', `/repos/${repo}/pulls/${number}`);
  if (pr.state !== 'open') return { ok: false, title: 'Not open', summary: 'Only open pull requests are checked.', sha: pr.head.sha, posted: false };
  // The files between these exact commits, so they can't be another push's (a fork's head is in
  // this repository's network too).
  const compared = await gh<{ files?: FileChange[] }>(token, 'GET', `/repos/${repo}/compare/${pr.base.sha}...${pr.head.sha}`);
  const changes = compared.files ?? [];
  const reviews = await pages<{ user: { login: string } | null; state: string; commit_id: string }>(token, `/repos/${repo}/pulls/${number}/reviews`, 10);
  const codeowners = await gh<{ content: string }>(token, 'GET', `/repos/${repo}/contents/.github/CODEOWNERS?ref=${encodeURIComponent(pr.base.ref)}`).then(
    (c) => new TextDecoder().decode(Uint8Array.from(atob(c.content.replace(/\s/g, '')), (ch) => ch.charCodeAt(0))),
    () => '',
  );
  const decision: Decision =
    changes.length >= MAX_FILES
      ? { ok: false, title: 'Too many files', summary: `GitHub lists at most ${MAX_FILES} changed files, so this can't be checked. Split it into smaller pull requests.` }
      : await decide(
          {
            author: pr.user.login,
            authorIsBot: pr.user.type === 'Bot',
            headRef: pr.head.ref,
            headSha: pr.head.sha,
            sameRepo: pr.head.repo?.full_name === repo,
            files: changes.flatMap((f) => (f.previous_filename ? [f.filename, f.previous_filename] : [f.filename])),
            changes,
            reviews: reviews.flatMap((r) => (r.user ? [{ login: r.user.login, state: r.state, commitId: r.commit_id }] : [])),
          },
          parseCodeowners(codeowners, org),
          teamChecker(token, org),
          opts,
        );
  const posted = await postCheck(token, repo, pr.head.sha, decision, opts);
  return { ...decision, sha: pr.head.sha, posted };
}

interface ApiCheckRun {
  status: string;
  conclusion: string | null;
  output?: { title?: string | null; summary?: string | null };
}

/**
 * Waiting for an approval shows as in progress, not failed: nothing is wrong with the pull
 * request yet. A change request fails. Nothing is posted if the commit's latest check from this
 * App already says the same (each post counts towards GitHub's limit on writes).
 */
async function postCheck(token: string, repo: string, sha: string, d: Decision, opts: ReviewOptions, waitingAllowed = true): Promise<boolean> {
  const waiting = waitingAllowed && !d.ok && d.title === 'Waiting for approval';
  const result = waiting ? { status: 'in_progress' } : { status: 'completed', conclusion: d.ok ? 'success' : 'failure' };
  if (opts.appId) {
    const latest = await gh<{ check_runs: ApiCheckRun[] }>(
      token,
      'GET',
      `/repos/${repo}/commits/${sha}/check-runs?check_name=${encodeURIComponent(CHECK_NAME)}&filter=latest&app_id=${encodeURIComponent(opts.appId)}`,
    ).catch(() => null);
    const r = latest?.check_runs[0];
    if (r && r.status === result.status && (r.conclusion ?? undefined) === result.conclusion && r.output?.title === d.title && r.output?.summary === d.summary) return false;
  }
  await gh(token, 'POST', `/repos/${repo}/check-runs`, { name: CHECK_NAME, head_sha: sha, ...result, output: { title: d.title, summary: d.summary } });
  return true;
}

const QUEUE_REF = /^(?:refs\/heads\/)?gh-readonly-queue\/[^/]+\/pr-(\d+)-[0-9a-f]{40}$/;

export interface MergeGroup {
  head_sha: string;
  head_ref: string;
  base_ref: string;
}

/**
 * A merge queue group, from a `merge_group` webhook (signed by GitHub, so its commit and branch are
 * GitHub's own): passes if the pull request it was made for still passes. Earlier pull requests
 * in the same group were checked in their own groups.
 */
export async function checkMergeGroup(token: string, repo: string, group: MergeGroup, opts: ReviewOptions = {}): Promise<Decision | null> {
  const m = group.head_ref.match(QUEUE_REF);
  const base = `refs/heads/${opts.baseBranch || 'main'}`;
  if (!m || group.base_ref !== base || !/^[0-9a-f]{40}$/.test(group.head_sha)) return null;
  const pr = await checkPullRequest(token, repo, Number(m[1]), opts);
  const d: Decision = { ok: pr.ok, title: pr.ok ? `#${m[1]} passes the review rules` : `#${m[1]} doesn't pass the review rules`, summary: pr.summary };
  await postCheck(token, repo, group.head_sha, d, opts, false);
  return d;
}

/** Hourly backstop, in case a webhook didn't arrive: every open pull request. */
export async function checkOpenPullRequests(token: string, repo: string, opts: ReviewOptions = {}): Promise<number> {
  const open = await pages<{ number: number }>(token, `/repos/${repo}/pulls?state=open`, 3);
  const posted: number[] = [];
  for (const p of open) if ((await checkPullRequest(token, repo, p.number, opts)).posted) posted.push(p.number);
  log('review.backstop', { app: 'review', checked: open.length, posted });
  return open.length;
}

export const reviewOptions = (env: Env): ReviewOptions => ({
  appId: env.REVIEW_APP_ID,
  appBot: `${env.SUBMIT_APP_SLUG || 'unearthed-report'}[bot]`,
  dataPath: env.DATA_PATH || 'data',
  baseBranch: env.GITHUB_BASE_BRANCH || 'main',
});

export function reviewToken(env: Env): Promise<string> {
  if (!env.REVIEW_APP_ID || !env.REVIEW_APP_PRIVATE_KEY) return Promise.reject(new Error('the review App is not set up (REVIEW_APP_ID, REVIEW_APP_PRIVATE_KEY; docs/apps/review-app.md)'));
  return installationToken(env.REVIEW_APP_ID, env.REVIEW_APP_PRIVATE_KEY, env.GITHUB_REPO, REVIEW_PERMISSIONS);
}

// --- The review App's webhook ---------------------------------------------------------------------

/** GitHub's payloads for these events are well under this. */
const MAX_WEBHOOK_BYTES = 5_000_000;
const PR_ACTIONS = new Set(['opened', 'reopened', 'synchronize', 'ready_for_review']);
const REVIEW_ACTIONS = new Set(['submitted', 'edited', 'dismissed']);

const hexBytes = (hex: string) => Uint8Array.from(hex.match(/../g)!, (b) => parseInt(b, 16));

/** X-Hub-Signature-256: HMAC-SHA256 of the exact body with the webhook secret (compared in constant time by WebCrypto). */
export async function validSignature(secret: string, body: Uint8Array<ArrayBuffer>, header: string | null): Promise<boolean> {
  const m = /^sha256=([0-9a-f]{64})$/.exec(header ?? '');
  if (!m || !secret) return false;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
  return crypto.subtle.verify('HMAC', key, hexBytes(m[1]!), body);
}

interface WebhookPayload {
  action?: string;
  repository?: { full_name?: string };
  pull_request?: {
    number?: number;
    merged?: boolean;
    merged_at?: string | null;
    closed_at?: string | null;
    labels?: { name?: string }[];
    head?: { ref?: string; repo?: { full_name?: string } | null };
  };
  changes?: { base?: unknown };
  merge_group?: Partial<MergeGroup>;
}

/**
 * POST /api/github/webhook: the review App's events. Only GitHub knows the secret, so nothing
 * else can ask for a check (or spend the App's API calls). A failure answers 503, and GitHub shows
 * it under the App's recent deliveries, where it can be sent again.
 */
export async function webhookRequest(req: Request, env: Env): Promise<Response> {
  const started = Date.now();
  const delivery = req.headers.get('X-GitHub-Delivery') ?? undefined;
  const event = req.headers.get('X-GitHub-Event') ?? '';
  const base = { app: 'review', delivery, ghEvent: event };
  const refuse = (status: number, error: string) => {
    log('review.webhook-refused', { ...base, status, error }, 'warn');
    return Response.json({ error }, { status });
  };
  if (!env.REVIEW_WEBHOOK_SECRET) return refuse(503, 'unavailable');
  if (Number(req.headers.get('Content-Length') ?? 0) > MAX_WEBHOOK_BYTES) return refuse(413, 'too-large');
  const body = new Uint8Array(await req.arrayBuffer());
  if (body.length > MAX_WEBHOOK_BYTES) return refuse(413, 'too-large');
  if (!(await validSignature(env.REVIEW_WEBHOOK_SECRET, body, req.headers.get('X-Hub-Signature-256')))) return refuse(401, 'bad-signature');
  let p: WebhookPayload;
  try {
    p = JSON.parse(new TextDecoder().decode(body)) as WebhookPayload;
  } catch {
    return refuse(400, 'invalid');
  }
  const action = p.action;
  // A web submission's pull request (branch submission/<id> in this repository): its lines carry the
  // submission's id, so one filter follows it from the form to the merge.
  const head = p.pull_request?.head;
  const id = head?.repo?.full_name?.toLowerCase() === env.GITHUB_REPO.toLowerCase() ? /^submission\/([\w-]+)$/.exec(head.ref ?? '')?.[1] : undefined;
  const ignored = (reason: string) => {
    log('review.webhook-ignored', { ...base, id, action, pr: p.pull_request?.number, reason });
    return Response.json({ ignored: true }, { status: 202 });
  };
  if (event === 'ping') {
    log('review.webhook-ping', base);
    return Response.json({ ok: true });
  }
  if (p.repository?.full_name?.toLowerCase() !== env.GITHUB_REPO.toLowerCase()) return ignored('another repository');

  const opts = reviewOptions(env);
  try {
    if (event === 'pull_request' && action === 'closed') {
      const number = p.pull_request?.number;
      if (typeof number !== 'number') return ignored('no pull request');
      if (!id) {
        // `/verify` uploaded its full photos before merge: if it closed unmerged, they go a week later (cleanup.ts).
        const ownBranch = head?.repo?.full_name?.toLowerCase() === env.GITHUB_REPO.toLowerCase();
        const verified = p.pull_request?.labels?.some((l) => l.name === 'verified') || (ownBranch && head?.ref?.startsWith('verified/'));
        if (!verified || p.pull_request?.merged) return ignored('not a web submission or an unmerged verified pull request');
        const hashes = await scheduleVerifiedCleanup(env, await reviewToken(env), number);
        log('photos.cleanup-scheduled', { ...base, action, pr: number, photos: hashes.length });
        return Response.json({ ok: true, photos: hashes.length });
      }
      const token = () => installationToken(env.GITHUB_APP_ID, env.GITHUB_APP_PRIVATE_KEY, env.GITHUB_REPO);
      const done = await submissionClosed(env, token, { id, number, merged: p.pull_request?.merged === true, at: p.pull_request?.merged_at ?? p.pull_request?.closed_at });
      if (!done) return ignored('submission not open with this pull request');
      return Response.json({ ok: true, state: done.state });
    }
    if (event === 'pull_request' && action === 'reopened' && id && typeof p.pull_request?.number === 'number') {
      // Closed by mistake and reopened: track it again and keep its photos (then check it as usual).
      if (await submissionReopened(env, { id, number: p.pull_request.number })) await cancelCleanup(env, id);
    }
    if (event === 'pull_request' && action === 'reopened' && !id && typeof p.pull_request?.number === 'number') {
      // A verified pull request reopened: keep its photos (nothing to do if none were scheduled).
      await cancelCleanup(env, verifiedCleanupId(p.pull_request.number));
    }
    if (event === 'pull_request' || event === 'pull_request_review') {
      const relevant = event === 'pull_request' ? PR_ACTIONS.has(action ?? '') || (action === 'edited' && p.changes?.base !== undefined) : REVIEW_ACTIONS.has(action ?? '');
      const number = p.pull_request?.number;
      if (!relevant || typeof number !== 'number') return ignored('action not checked');
      const d = await checkPullRequest(await reviewToken(env), env.GITHUB_REPO, number, opts);
      log('review.checked', { ...base, id, action, pr: number, sha: d.sha, ok: d.ok, title: d.title, posted: d.posted, ms: Date.now() - started });
      return Response.json({ ok: d.ok, title: d.title, posted: d.posted });
    }
    if (event === 'merge_group' && action === 'checks_requested') {
      const g = p.merge_group;
      if (typeof g?.head_sha !== 'string' || typeof g.head_ref !== 'string' || typeof g.base_ref !== 'string') return refuse(400, 'invalid');
      const d = await checkMergeGroup(await reviewToken(env), env.GITHUB_REPO, { head_sha: g.head_sha, head_ref: g.head_ref, base_ref: g.base_ref }, opts);
      if (!d) return ignored('not a merge group into the base branch');
      log('review.checked', { ...base, action, group: g.head_ref, sha: g.head_sha, ok: d.ok, title: d.title, ms: Date.now() - started });
      return Response.json({ ok: d.ok, title: d.title });
    }
    return ignored('event not checked');
  } catch (e) {
    log('review.webhook-failed', { ...base, id, action, pr: p.pull_request?.number, error: errorText(e), ...githubFields(e) }, 'error');
    return Response.json({ error: 'unavailable' }, { status: 503 });
  }
}
