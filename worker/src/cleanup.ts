/**
 * Deleting the photos of web submissions that weren't published.
 *
 * Full photos go into the public R2 bucket as soon as someone submits (public by link, so a
 * maintainer can check them in the pull request). When the pull request is closed without merging, tracking.ts schedules its
 * photos for removal PHOTO_GRACE_DAYS later, in case it's reopened or redone. Each hour this deletes
 * the due ones from R2 (full photo and preview), unless something still uses the same photo:
 *
 *  - a report in the data on main, from the site's /photo-hashes.json (built from the data on every
 *    deploy). If that can't be read, nothing is deleted;
 *  - another submission still in progress (queued, waiting, failed or open), or closed and still
 *    within its own grace period.
 *
 * Before deleting, the pull request is read again: if it's been reopened or merged, the photos stay.
 */
import { apiOrigin, type Env } from './env.ts';
import { gh } from './github.ts';
import { photoCacheKey, photoKey, previewKey, publicPhotoKey } from './jobs.ts';
import { activeRecords, cleanupKey, getRecord, photosKey, photosOf, saveRecord, updateRecord, type State } from './tracking.ts';

const SHA = /^[a-f0-9]{64}$/;

/** The site's list of every photo hash in the data. `SUBMIT_PAGE` is `<site>/guides/submit/online/`. */
export const photoHashesUrl = (env: Env) => new URL('../../../photo-hashes.json', env.SUBMIT_PAGE).href;

/** Every photo hash the published data uses, or null if the list can't be trusted (then nothing is deleted). */
export async function publishedPhotoHashes(env: Env): Promise<Set<string> | null> {
  try {
    const res = await fetch(photoHashesUrl(env), { headers: { Accept: 'application/json' } });
    if (!res.ok) return null;
    const body = (await res.json()) as { sha256?: unknown };
    if (!Array.isArray(body.sha256) || !body.sha256.length || !body.sha256.every((h) => typeof h === 'string' && SHA.test(h))) return null;
    return new Set(body.sha256 as string[]);
  } catch {
    return null;
  }
}

export interface CleanupRun {
  /** Submissions whose photos were dealt with. */
  done: string[];
  /** Photo hashes deleted. */
  removed: string[];
  /** Photo hashes kept because something else uses them. */
  kept: string[];
  /** Submissions whose pull request was reopened or merged, so nothing was deleted. */
  cancelled: string[];
  /** Why nothing ran, if so. */
  skipped?: string;
}

export async function removeUnpublishedPhotos(env: Env, token: () => Promise<string>, opts: { now?: Date; limit?: number } = {}): Promise<CleanupRun> {
  const now = opts.now ?? new Date();
  const run: CleanupRun = { done: [], removed: [], kept: [], cancelled: [] };
  const kv = env.TRACKING;
  if (!kv.list) return { ...run, skipped: 'no KV list' };
  const pending = (await kv.list<{ due?: string }>({ prefix: 'cleanup:' })).keys.map((k) => ({ id: k.name.slice('cleanup:'.length), due: k.metadata?.due ?? '' }));
  const due = pending.filter((p) => p.due && Date.parse(p.due) <= now.getTime()).slice(0, opts.limit ?? 20);
  if (!due.length) return run;

  const published = await publishedPhotoHashes(env);
  if (!published) return { ...run, skipped: `couldn't read ${photoHashesUrl(env)}` };

  const dueIds = new Set(due.map((d) => d.id));
  const stillNeeded = new Set<string>();
  const others = [...(await activeRecords(kv)).map((r) => r.id), ...pending.filter((p) => !dueIds.has(p.id)).map((p) => p.id)];
  for (const id of others) for (const h of await photosOf(kv, id)) stillNeeded.add(h);

  for (const { id } of due) {
    const rec = await getRecord(kv, id);
    if (rec?.pr) {
      let state: State;
      try {
        const pr = await gh<{ state: string; merged_at: string | null }>(await token(), 'GET', `/repos/${env.GITHUB_REPO}/pulls/${rec.pr.number}`);
        state = pr.merged_at ? 'merged' : pr.state === 'closed' ? 'closed' : 'open';
      } catch {
        continue; // GitHub unavailable: try again next hour
      }
      if (state !== 'closed') {
        // Reopened (tracked again) or merged (published): keep the photos.
        await saveRecord(kv, { ...rec, state, checkedAt: now.toISOString(), updatedAt: now.toISOString() });
        await kv.delete?.(cleanupKey(id));
        run.cancelled.push(id);
        continue;
      }
    }
    for (const sha of await photosOf(kv, id)) {
      if (published.has(sha) || stillNeeded.has(sha)) {
        run.kept.push(sha);
        continue;
      }
      await env.PUBLIC_PHOTOS.delete(publicPhotoKey(sha));
      await env.PHOTOS.delete([photoKey(sha), previewKey(sha)]);
      await forgetCached(env, sha);
      run.removed.push(sha);
    }
    await kv.delete?.(photosKey(id));
    await kv.delete?.(cleanupKey(id));
    if (rec) await updateRecord(kv, id, { photosRemovedAt: now.toISOString() }, now);
    run.done.push(id);
  }
  return run;
}

/**
 * Drop this data centre's cached copy from the Worker's photo route. Other copies, and Cloudflare's
 * cache of the photos domain, expire within a day (PHOTO_CACHE).
 */
async function forgetCached(env: Env, sha: string): Promise<void> {
  const cache = (globalThis as unknown as { caches?: { default: Cache } }).caches?.default;
  await cache?.delete(photoCacheKey(apiOrigin(env), sha)).catch(() => undefined);
}
