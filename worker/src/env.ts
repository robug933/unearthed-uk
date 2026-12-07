/** Minimal Workers KV interface (avoids pulling in @cloudflare/workers-types). */
export interface KVLike {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, opts?: { expirationTtl?: number }): Promise<void>;
}

export interface Env {
  /** Full URL of the site's online submission page, e.g. https://unearthed-uk.github.io/guides/submit/online/ */
  SUBMIT_PAGE: string;
  /** `owner/name` of the data repository. */
  GITHUB_REPO: string;
  GITHUB_BASE_BRANCH?: string;
  /** Where data/ lives in the repository. */
  DATA_PATH?: string;
  GITHUB_APP_ID: string;
  GITHUB_CLIENT_ID: string;
  /** Secrets */
  GITHUB_CLIENT_SECRET: string;
  GITHUB_APP_PRIVATE_KEY: string;
  SESSION_SECRET: string;
  /** Optional KV namespace for per-user daily limits. */
  RATE_LIMIT?: KVLike;
  DAILY_LIMIT?: string;
  /** Submissions per hour across everyone, to stay clear of GitHub's content-creation limits. */
  HOURLY_LIMIT?: string;
}

export const siteOrigin = (env: Env) => new URL(env.SUBMIT_PAGE).origin;
