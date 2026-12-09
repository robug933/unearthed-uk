/**
 * The GitHub calls `/verify`'s slimming makes (scripts/verify-slim.ts, scripts/verify-commit.ts).
 * Only `fetch`, so the commit job runs it with plain `node` and nothing from npm.
 */
import { changedOnBoth, type PrFile } from './verify-plan.ts';

export async function gh<T>(token: string, method: string, url: string, body?: unknown, accept = 'application/vnd.github+json'): Promise<T> {
  const res = await fetch(url.startsWith('https://') ? url : `https://api.github.com${url}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: accept,
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'unearthed-verify',
      ...(body !== undefined && { 'Content-Type': 'application/json' }),
    },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  if (!res.ok) throw new Error(`${method} ${url}: ${res.status} ${await res.text()}`);
  if (accept.endsWith('.raw')) return new Uint8Array(await res.arrayBuffer()) as T;
  return (res.status === 204 ? undefined : await res.json()) as T;
}

export interface Pull {
  number: number;
  state: string;
  user: { login: string; id: number; type: string };
  head: { ref: string; sha: string; repo: { full_name: string } | null };
}

export const getPull = (token: string, repo: string, pr: number) => gh<Pull>(token, 'GET', `/repos/${repo}/pulls/${pr}`);

/** A pull request's files, every page (GitHub lists up to 3,000). */
export async function prFiles(token: string, repo: string, pr: number): Promise<PrFile[]> {
  const out: PrFile[] = [];
  for (let page = 1; ; page++) {
    const batch = await gh<PrFile[]>(token, 'GET', `/repos/${repo}/pulls/${pr}/files?per_page=100&page=${page}`);
    out.push(...batch);
    if (batch.length < 100) return out;
  }
}

/** Files `main` has changed since `sha` branched from it that the pull request changes too. */
export async function staleFiles(token: string, repo: string, sha: string, files: PrFile[]): Promise<string[]> {
  const base = await gh<{ merge_base_commit: { sha: string } }>(token, 'GET', `/repos/${repo}/compare/main...${sha}?per_page=1`);
  const changed: string[] = [];
  for (let page = 1; ; page++) {
    const c = await gh<{ files?: { filename: string; previous_filename?: string }[] }>(
      token,
      'GET',
      `/repos/${repo}/compare/${base.merge_base_commit.sha}...main?per_page=100&page=${page}`,
    );
    const batch = c.files ?? [];
    changed.push(...batch.flatMap((f) => [f.filename, ...(f.previous_filename ? [f.previous_filename] : [])]));
    if (batch.length < 100) break;
  }
  return changedOnBoth(files, changed);
}

/** A path for the REST API, each segment encoded. */
export const apiPath = (p: string) => p.split('/').map(encodeURIComponent).join('/');
