/**
 * Can we take a submission right now? Three guards, so people are sent to the GitHub issue form
 * *before* they fill in the form rather than after:
 *   - per-account daily limit (KV, DAILY_LIMIT, default 5)
 *   - a global hourly cap (KV, HOURLY_LIMIT, default 20), well under GitHub's secondary rate
 *     limits on creating content (~80 a minute, ~500 an hour; a submission makes ~5 + 1 per photo)
 *   - GitHub's primary rate limit for the App (`GET /rate_limit`, which doesn't count against it)
 */
import type { Env } from './env.ts';
import { GitHubError, gh } from './github.ts';
import type { Session } from './tokens.ts';

export type Reason = 'busy' | 'github-limit' | 'github-down' | 'account-limit';
export interface Status {
  open: boolean;
  reason?: Reason;
  message?: string;
  fallbackUrl: string;
}

export const fallbackUrl = (env: Env) => `https://github.com/${env.GITHUB_REPO}/issues/new?template=submit-evidence.yml`;

export const MESSAGES: Record<Reason, string> = {
  busy: 'Online submission is very busy right now.',
  'github-limit': 'GitHub is limiting how many submissions we can send right now.',
  'github-down': 'GitHub isn’t responding properly right now.',
  'account-limit': 'That’s the most submissions we can take online from one account in a day.',
};

const hourKey = (now = new Date()) => `global:${now.toISOString().slice(0, 13)}`;
const dayKey = (user: Session, now = new Date()) => `submit:${user.id}:${now.toISOString().slice(0, 10)}`;
const count = async (env: Env, key: string) => Number((await env.RATE_LIMIT?.get(key)) ?? 0);

let cached: { at: number; status: Status } | null = null;

/** Overall capacity, cached for a minute per Worker instance. */
export async function capacity(env: Env, token: () => Promise<string>, now = Date.now()): Promise<Status> {
  if (cached && now - cached.at < 60_000) return cached.status;
  const closed = (reason: Reason): Status => ({ open: false, reason, message: MESSAGES[reason], fallbackUrl: fallbackUrl(env) });
  let status: Status = { open: true, fallbackUrl: fallbackUrl(env) };
  if ((await count(env, hourKey())) >= Number(env.HOURLY_LIMIT || 20)) status = closed('busy');
  else {
    try {
      const r = await gh<{ resources: { core: { remaining: number } } }>(await token(), 'GET', '/rate_limit');
      if (r.resources.core.remaining < 200) status = closed('github-limit');
    } catch (e) {
      status = closed(isRateLimit(e) ? 'github-limit' : 'github-down');
    }
  }
  cached = { at: now, status };
  return status;
}

export async function underAccountLimit(env: Env, user: Session): Promise<boolean> {
  return (await count(env, dayKey(user))) < Number(env.DAILY_LIMIT || 5);
}

/** Count a successful submission against the account's day and the global hour. */
export async function recordSubmission(env: Env, user: Session): Promise<void> {
  if (!env.RATE_LIMIT) return;
  const bump = async (key: string, ttl: number) => env.RATE_LIMIT!.put(key, String((await count(env, key)) + 1), { expirationTtl: ttl });
  await Promise.all([bump(dayKey(user), 2 * 86_400), bump(hourKey(), 2 * 3_600)]);
  if (cached) cached.at = 0; // re-check capacity on the next request
}

export function isRateLimit(e: unknown): boolean {
  return e instanceof GitHubError && (e.status === 429 || (e.status === 403 && /rate limit|abuse/i.test(e.message)));
}

/** For tests. */
export const resetCapacityCache = () => (cached = null);
