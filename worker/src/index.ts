/**
 * Unearthed submission service (Cloudflare Worker).
 *
 *   GET  /auth/login     → GitHub sign-in (the site's "Sign in with GitHub" button links here)
 *   GET  /auth/callback  → back from GitHub; redirects to the site with a session token in the URL fragment
 *   GET  /api/me         → who is signed in
 *   POST /api/lookup     → { url } → marketplace, listing ID, whether it's recorded, and details from the page
 *   GET  /api/status     → { open, reason?, message?, fallbackUrl }: can we take submissions right now?
 *   POST /api/submit     → multipart: `data` (JSON) + `photos` (JPEG files, in order) → opens a pull request
 *
 * The GitHub user token is only used to read who signed in, then thrown away. Pull requests are
 * opened by the GitHub App, with the commit authored as the user so they're credited.
 */
import { fetchListingDetails, fetchSellerDetails } from '../../scripts/lib/listing-page.ts';
import { randomSuffix } from '../../scripts/lib/scaffold.ts';
import type { WorkerData } from '../../scripts/lib/worker-data.ts';
import data from './generated/data.json' with { type: 'json' };
import { siteOrigin, type Env } from './env.ts';
import { MESSAGES, capacity, fallbackUrl, isRateLimit, recordSubmission, underAccountLimit } from './capacity.ts';
import { GitHubError, installationToken, openPullRequest, readFile } from './github.ts';
import { stripJpegMetadata } from './jpeg.ts';
import { LIMITS, SubmissionError, lookupListing, planSubmission, pullRequestBody, submissionSchema } from './submission.ts';
import { sign, verify, type Session } from './tokens.ts';

const DATA = data as WorkerData;
const SESSION_TTL = 2 * 60 * 60;
const STATE_COOKIE = 'unearthed_oauth_state';

type Handler = (req: Request, env: Env, url: URL) => Promise<Response>;

function json(body: unknown, status = 200, headers: HeadersInit = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...headers } });
}
const fail = (status: number, code: string, message: string, fallback?: string) =>
  json({ error: { code, message, ...(fallback && { fallbackUrl: fallback }) } }, status);

function cors(env: Env, res: Response): Response {
  const h = new Headers(res.headers);
  h.set('Access-Control-Allow-Origin', siteOrigin(env));
  h.set('Access-Control-Allow-Headers', 'Authorization, Content-Type');
  h.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  h.set('Access-Control-Max-Age', '86400');
  h.set('Vary', 'Origin');
  return new Response(res.body, { status: res.status, headers: h });
}

function redirectToSite(env: Env, fragment: Record<string, string>, extraHeaders: HeadersInit = {}): Response {
  const target = `${env.SUBMIT_PAGE}#${new URLSearchParams(fragment)}`;
  return new Response(null, { status: 302, headers: { Location: target, 'Cache-Control': 'no-store', ...extraHeaders } });
}

async function session(req: Request, env: Env): Promise<Session | null> {
  const m = req.headers.get('Authorization')?.match(/^Bearer (.+)$/);
  return m ? verify<Session>(m[1]!, env.SESSION_SECRET) : null;
}

const repoOf = (env: Env) => ({ repo: env.GITHUB_REPO, base: env.GITHUB_BASE_BRANCH || 'main', dataPath: env.DATA_PATH || 'data' });

async function repoReader(env: Env) {
  const token = await installationToken(env.GITHUB_APP_ID, env.GITHUB_APP_PRIVATE_KEY, env.GITHUB_REPO);
  const { repo, base } = repoOf(env);
  return { token, reader: { read: (p: string) => readFile(token, repo, base, p) } };
}

// --- Routes ---------------------------------------------------------------------------------------

const login: Handler = async (_req, env, url) => {
  const nonce = crypto.randomUUID();
  const state = await sign({ nonce }, env.SESSION_SECRET, 600);
  const gh = new URL('https://github.com/login/oauth/authorize');
  gh.searchParams.set('client_id', env.GITHUB_CLIENT_ID);
  gh.searchParams.set('redirect_uri', `${url.origin}/auth/callback`);
  gh.searchParams.set('state', state);
  gh.searchParams.set('allow_signup', 'true');
  return new Response(null, {
    status: 302,
    headers: {
      Location: gh.href,
      'Set-Cookie': `${STATE_COOKIE}=${nonce}; Path=/auth; Max-Age=600; HttpOnly; Secure; SameSite=Lax`,
      'Cache-Control': 'no-store',
    },
  });
};

const callback: Handler = async (req, env, url) => {
  const clearCookie = { 'Set-Cookie': `${STATE_COOKIE}=; Path=/auth; Max-Age=0; HttpOnly; Secure; SameSite=Lax` };
  const cookieNonce = req.headers.get('Cookie')?.match(new RegExp(`(?:^|;\\s*)${STATE_COOKIE}=([^;]+)`))?.[1];
  const state = await verify<{ nonce: string }>(url.searchParams.get('state') ?? '', env.SESSION_SECRET);
  if (!state || !cookieNonce || state.nonce !== cookieNonce) return redirectToSite(env, { error: 'Sign-in expired. Please try again.' }, clearCookie);
  const code = url.searchParams.get('code');
  if (!code) return redirectToSite(env, { error: 'GitHub sign-in was cancelled.' }, clearCookie);

  const tokenRes = await fetch('https://github.com/login/oauth/access_token', {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'User-Agent': 'unearthed-submit' },
    body: JSON.stringify({ client_id: env.GITHUB_CLIENT_ID, client_secret: env.GITHUB_CLIENT_SECRET, code, redirect_uri: `${url.origin}/auth/callback` }),
  });
  const tok = (await tokenRes.json()) as { access_token?: string; error_description?: string };
  if (!tok.access_token) return redirectToSite(env, { error: tok.error_description ?? 'GitHub sign-in failed.' }, clearCookie);

  const userRes = await fetch('https://api.github.com/user', {
    headers: { Authorization: `Bearer ${tok.access_token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'unearthed-submit' },
  });
  if (!userRes.ok) return redirectToSite(env, { error: 'Could not read your GitHub profile.' }, clearCookie);
  const user = (await userRes.json()) as { id: number; login: string; name?: string | null };
  const token = await sign({ id: user.id, login: user.login, name: user.name || user.login } satisfies Session, env.SESSION_SECRET, SESSION_TTL);
  return redirectToSite(env, { session: token }, clearCookie);
};

const me: Handler = async (req, env) => {
  const s = await session(req, env);
  return s ? json({ login: s.login, name: s.name }) : fail(401, 'signed-out', 'Please sign in with GitHub.');
};

const lookup: Handler = async (req, env) => {
  if (!(await session(req, env))) return fail(401, 'signed-out', 'Please sign in with GitHub.');
  const body = (await req.json().catch(() => ({}))) as { url?: unknown };
  if (typeof body.url !== 'string' || body.url.length > 2000) return fail(400, 'invalid', 'Send { "url": "…" }.');
  const { reader } = await repoReader(env);
  const found = await lookupListing(body.url, DATA, reader, repoOf(env).dataPath);
  const page = found.existing ? undefined : await fetchListingDetails(found.canonicalUrl, found.marketplace, 8000);
  const details = page?.ok ? page.details : undefined;
  const seller = details?.sellerId ? await fetchSellerDetails(found.marketplace, details.sellerId, 8000) : undefined;
  return json({ ...found, details, seller, detailsError: page && !page.ok ? page.message : undefined });
};

const status: Handler = async (_req, env) => {
  const { repo } = repoOf(env);
  return json(await capacity(env, () => installationToken(env.GITHUB_APP_ID, env.GITHUB_APP_PRIVATE_KEY, repo)), 200, { 'Cache-Control': 'no-store' });
};

const submit: Handler = async (req, env) => {
  const user = await session(req, env);
  if (!user) return fail(401, 'signed-out', 'Please sign in with GitHub.');
  const form = await req.formData().catch(() => null);
  const raw = form?.get('data');
  if (!form || typeof raw !== 'string') return fail(400, 'invalid', 'Expected a form with a "data" field.');
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(raw);
  } catch {
    return fail(400, 'invalid', '"data" is not valid JSON.');
  }
  const parsed = submissionSchema.safeParse(parsedJson);
  if (!parsed.success) {
    const i = parsed.error.issues[0]!;
    return fail(400, 'invalid', `${i.path.join('.') || 'form'}: ${i.message}`);
  }
  const input = parsed.data;

  const files = form.getAll('photos').filter((f): f is File => typeof f !== 'string');
  if (files.length !== input.photos.length) return fail(400, 'invalid', `Expected ${input.photos.length} photo(s), got ${files.length}.`);
  const photos: Uint8Array[] = [];
  for (const [i, f] of files.entries()) {
    if (f.size > LIMITS.photoBytes) return fail(413, 'too-large', `Photo ${i + 1} is over ${LIMITS.photoBytes / 1_000_000} MB.`);
    try {
      photos.push(stripJpegMetadata(new Uint8Array(await f.arrayBuffer())));
    } catch (e) {
      return fail(400, 'invalid', `Photo ${i + 1}: ${(e as Error).message}.`);
    }
  }

  const fallback = fallbackUrl(env);
  if (!(await underAccountLimit(env, user))) return fail(429, 'account-limit', `${MESSAGES['account-limit']} You can still send this one through GitHub’s form.`, fallback);
  const { token, reader } = await repoReader(env);
  const cap = await capacity(env, async () => token);
  if (!cap.open) return fail(503, cap.reason!, `${cap.message} Nothing was sent. You can send it through GitHub’s form instead.`, fallback);

  const { repo, base, dataPath } = repoOf(env);
  const today = new Date().toISOString().slice(0, 10);
  const plan = await planSubmission(input, user, { data: DATA, repo: reader, dataPath, today, suffix: randomSuffix() });
  const pr = await openPullRequest(token, {
    repo,
    base,
    branch: `submission/${plan.reportId}`,
    files: [...plan.files, ...plan.photoPaths.map((path, i) => ({ path, content: photos[i]! }))],
    message: `Add report ${plan.reportId}: ${plan.title}\n\nSubmitted through the website.`,
    author: { name: user.name, email: `${user.id}+${user.login}@users.noreply.github.com` },
    title: `Report: ${plan.title}`,
    // SUBMIT_PAGE is …/guides/submit/online/
    body: pullRequestBody(plan, user, new URL('../../evidence-standard/', env.SUBMIT_PAGE).href),
    labels: ['submission'],
  });
  await recordSubmission(env, user).catch(() => undefined);
  return json({ reportId: plan.reportId, pullRequest: pr.url });
};

const routes: Record<string, Handler> = {
  'GET /auth/login': login,
  'GET /auth/callback': callback,
  'GET /api/me': me,
  'GET /api/status': status,
  'POST /api/lookup': lookup,
  'POST /api/submit': submit,
};

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    const isApi = url.pathname.startsWith('/api/');
    if (req.method === 'OPTIONS' && isApi) return cors(env, new Response(null, { status: 204 }));
    const handler = routes[`${req.method} ${url.pathname}`];
    let res: Response;
    try {
      res = handler ? await handler(req, env, url) : url.pathname === '/' ? new Response('Unearthed submission service.\n') : fail(404, 'not-found', 'Not found.');
    } catch (e) {
      if (e instanceof SubmissionError) res = fail(400, e.code, e.message);
      else {
        console.error(e);
        const gh = e instanceof GitHubError ? ` (GitHub ${e.status})` : '';
        res = isRateLimit(e)
          ? fail(503, 'github-limit', `${MESSAGES['github-limit']} Nothing was sent. You can send it through GitHub’s form instead.`, fallbackUrl(env))
          : fail(502, 'server', `Something went wrong on our side${gh}. Nothing was submitted. Try again later, or send it through GitHub’s form.`, fallbackUrl(env));
      }
    }
    return isApi ? cors(env, res) : res;
  },
};
