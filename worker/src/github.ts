/** GitHub REST calls: the App's installation token, and the git data API to open a pull request. */
import { base64ToBytes, base64url, bytesToBase64, utf8 } from './base64.ts';

const API = 'https://api.github.com';
const UA = 'unearthed-submit';

export class GitHubError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export async function gh<T>(token: string, method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': UA,
      ...(body !== undefined && { 'Content-Type': 'application/json' }),
    },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  if (!res.ok) throw new GitHubError(res.status, `GitHub ${method} ${path}: ${res.status} ${await res.text()}`);
  return (res.status === 204 ? undefined : await res.json()) as T;
}

// --- App authentication -------------------------------------------------------------------------

function derLength(n: number): number[] {
  if (n < 0x80) return [n];
  const bytes: number[] = [];
  for (let v = n; v > 0; v >>= 8) bytes.unshift(v & 0xff);
  return [0x80 | bytes.length, ...bytes];
}

/** GitHub issues App keys as PKCS#1 ("BEGIN RSA PRIVATE KEY"); WebCrypto only imports PKCS#8. */
export function pemToPkcs8(pem: string): Uint8Array {
  const normalised = pem.replace(/\\n/g, '\n');
  const b64 = normalised.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  const der = base64ToBytes(b64);
  if (!/BEGIN RSA PRIVATE KEY/.test(normalised)) return der;
  const algId = [0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00];
  const inner = [0x02, 0x01, 0x00, ...algId, 0x04, ...derLength(der.length)];
  const head = [0x30, ...derLength(inner.length + der.length), ...inner];
  const out = new Uint8Array(head.length + der.length);
  out.set(head, 0);
  out.set(der, head.length);
  return out;
}

export async function appJwt(appId: string, privateKeyPem: string, now = Date.now()): Promise<string> {
  const key = await crypto.subtle.importKey(
    'pkcs8',
    pemToPkcs8(privateKeyPem) as BufferSource,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const t = Math.floor(now / 1000);
  const enc = (o: unknown) => base64url(utf8(JSON.stringify(o)));
  const unsigned = `${enc({ alg: 'RS256', typ: 'JWT' })}.${enc({ iat: t - 60, exp: t + 540, iss: appId })}`;
  const sig = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, utf8(unsigned)));
  return `${unsigned}.${base64url(sig)}`;
}

/** Installation tokens last an hour; reuse one while the Worker instance is warm (saves 2 API calls and an RSA signature). */
const tokenCache = new Map<string, { token: string; expires: number }>();

export async function installationToken(appId: string, privateKeyPem: string, repo: string): Promise<string> {
  const cached = tokenCache.get(repo);
  if (cached && cached.expires > Date.now() + 5 * 60_000) return cached.token;
  const jwt = await appJwt(appId, privateKeyPem);
  const inst = await gh<{ id: number }>(jwt, 'GET', `/repos/${repo}/installation`);
  const tok = await gh<{ token: string; expires_at: string }>(jwt, 'POST', `/app/installations/${inst.id}/access_tokens`, {
    repositories: [repo.split('/')[1]],
    permissions: { contents: 'write', pull_requests: 'write', issues: 'write' },
  });
  tokenCache.set(repo, { token: tok.token, expires: Date.parse(tok.expires_at) || Date.now() + 30 * 60_000 });
  return tok.token;
}

// --- Repository access --------------------------------------------------------------------------

/** Read a text file from the base branch, or null if it doesn't exist. */
export async function readFile(token: string, repo: string, ref: string, path: string): Promise<string | null> {
  try {
    const f = await gh<{ content: string; encoding: string }>(token, 'GET', `/repos/${repo}/contents/${path.split('/').map(encodeURIComponent).join('/')}?ref=${encodeURIComponent(ref)}`);
    return new TextDecoder().decode(base64ToBytes(f.content.replace(/\s/g, '')));
  } catch (e) {
    if (e instanceof GitHubError && e.status === 404) return null;
    throw e;
  }
}

export interface NewFile {
  path: string;
  content: string | Uint8Array;
}

export interface PullRequestInput {
  repo: string;
  base: string;
  branch: string;
  files: NewFile[];
  message: string;
  author: { name: string; email: string };
  title: string;
  body: string;
  labels?: string[];
}

/** One commit on a new branch, then a pull request. Returns the PR's web URL. */
export async function openPullRequest(token: string, p: PullRequestInput): Promise<{ url: string; number: number }> {
  const r = `/repos/${p.repo}`;
  const baseRef = await gh<{ object: { sha: string } }>(token, 'GET', `${r}/git/ref/heads/${encodeURIComponent(p.base)}`);
  const baseCommit = await gh<{ tree: { sha: string } }>(token, 'GET', `${r}/git/commits/${baseRef.object.sha}`);
  const tree = [];
  for (const f of p.files) {
    if (typeof f.content === 'string') tree.push({ path: f.path, mode: '100644', type: 'blob', content: f.content });
    else {
      const blob = await gh<{ sha: string }>(token, 'POST', `${r}/git/blobs`, { content: bytesToBase64(f.content), encoding: 'base64' });
      tree.push({ path: f.path, mode: '100644', type: 'blob', sha: blob.sha });
    }
  }
  const newTree = await gh<{ sha: string }>(token, 'POST', `${r}/git/trees`, { base_tree: baseCommit.tree.sha, tree });
  const commit = await gh<{ sha: string }>(token, 'POST', `${r}/git/commits`, {
    message: p.message,
    tree: newTree.sha,
    parents: [baseRef.object.sha],
    author: { ...p.author, date: new Date().toISOString() },
  });
  await gh(token, 'POST', `${r}/git/refs`, { ref: `refs/heads/${p.branch}`, sha: commit.sha });
  const pr = await gh<{ html_url: string; number: number }>(token, 'POST', `${r}/pulls`, { title: p.title, head: p.branch, base: p.base, body: p.body });
  if (p.labels?.length) await gh(token, 'POST', `${r}/issues/${pr.number}/labels`, { labels: p.labels }).catch(() => undefined);
  return { url: pr.html_url, number: pr.number };
}
