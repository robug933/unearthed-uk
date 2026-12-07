/** Minimal Workers binding interfaces (avoids pulling in @cloudflare/workers-types). */
export interface KVLike {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, opts?: { expirationTtl?: number; metadata?: unknown }): Promise<void>;
  delete?(key: string): Promise<void>;
  list?<M = unknown>(opts: { prefix: string; cursor?: string; limit?: number }): Promise<{
    keys: { name: string; metadata?: M }[];
    list_complete: boolean;
    cursor?: string;
  }>;
}

export interface R2ObjectLike {
  body: ReadableStream;
  size: number;
  httpEtag: string;
  arrayBuffer(): Promise<ArrayBuffer>;
  text(): Promise<string>;
}
export interface R2Like {
  put(
    key: string,
    value: ArrayBuffer | Uint8Array | string,
    opts?: { httpMetadata?: { contentType?: string; cacheControl?: string }; customMetadata?: Record<string, string> },
  ): Promise<unknown>;
  get(key: string): Promise<R2ObjectLike | null>;
  head(key: string): Promise<unknown | null>;
  delete(key: string | string[]): Promise<void>;
}

export interface QueueLike<T> {
  send(body: T, opts?: { delaySeconds?: number }): Promise<void>;
}

/** Workers rate limiting binding. */
export interface RateLimiterLike {
  limit(opts: { key: string }): Promise<{ success: boolean }>;
}

/** A queued web submission: the report ID; everything else is in R2 at submissions/<id>.json. */
export interface SubmissionMessage {
  id: string;
}

export interface Env {
  /** Full URL of the site's online submission page, e.g. https://unearthed.org.uk/guides/submit/online/ */
  SUBMIT_PAGE: string;
  /** The git commit this Worker was deployed from (set by the deploy workflow). */
  GIT_COMMIT?: string;
  /** This Worker's public origin, e.g. https://api.unearthed.org.uk (photo links in pull requests). */
  API_URL?: string;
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
  /** KV: per-user daily limits and the hourly cap. */
  RATE_LIMIT?: KVLike;
  DAILY_LIMIT?: string;
  /** Submissions per hour across everyone. */
  HOURLY_LIMIT?: string;
  /** KV: where each web submission is up to (queued → pull request → merged). */
  TRACKING: KVLike;
  /** R2: full-size photos (photos/<sha256>.jpg), previews (previews/<sha256>.jpg), queued jobs (submissions/<id>.json). */
  PHOTOS: R2Like;
  /** Queue that opens the pull requests. */
  SUBMISSIONS: QueueLike<SubmissionMessage>;
  /** Listing lookups per account (they fetch marketplace pages for us). */
  LOOKUP_LIMIT?: RateLimiterLike;
}

export const siteOrigin = (env: Env) => new URL(env.SUBMIT_PAGE).origin;
export const apiOrigin = (env: Env) => (env.API_URL || 'https://api.unearthed.org.uk').replace(/\/+$/, '');
