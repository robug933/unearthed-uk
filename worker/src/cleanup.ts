/**
 * Taking down the photos of web submissions, and of `/verify`'d pull requests, that weren't published.
 *
 * Full photos go into the public R2 bucket as soon as someone submits (public by link, so a
 * maintainer can check them in the pull request). When the pull request is closed without merging,
 * tracking.ts schedules its photos for removal PHOTO_GRACE_DAYS later, in case it's reopened or
 * redone; its branch is deleted with them. Each hour this:
 *
 *  - hides newly closed submissions' photos: each moves from the public bucket to closed/<sha256>.jpg
 *    in the private one, so it stops being served straight away (Cloudflare's cached copies expire
 *    within PHOTO_CACHE). If the pull request is reopened or merged, they're put back;
 *  - deletes the due ones from R2 (full photo, hidden copy and preview).
 *
 * Neither happens to a photo that something still uses:
 *
 *  - a report in the data on main, from the site's /photo-hashes.json (built from the data on every
 *    deploy). If that can't be read, nothing is hidden or deleted;
 *  - another submission still in progress (queued, waiting, failed or open). A photo is only
 *    deleted once every closed submission that uses it is due too.
 *
 * Before either, the pull request is read again: if it's been reopened or merged, the photos stay.
 *
 * `/verify` also uploads a hand-made pull request's full photos before it merges (slim.yml). When a
 * pull request labelled `verified`, or on a `verified/` branch (a fork's replacement), closes
 * unmerged, the review App's webhook schedules its photos the same way, under the id `pr-<number>`
 * (scheduleVerifiedCleanup). Photos an open `verified` pull request lists are kept too, so a
 * replacement closed and made again within the week keeps its photos.
 */
import { apiOrigin, type Env } from './env.ts';
import { gh } from './github.ts';
import { PHOTO_CACHE, photoCacheKey, photoKey, previewKey, publicPhotoKey } from './jobs.ts';
import {
  PHOTO_GRACE_DAYS,
  activeRecords,
  cleanupKey,
  deleteSubmissionBranch,
  getRecord,
  photosKey,
  photosOf,
  rememberPhotos,
  saveRecord,
  updateRecord,
  type State,
} from './tracking.ts';

const SHA = /^[a-f0-9]{64}$/;
const REPORT = /^data\/reports\/\d{4}\/[^/]+\/report\.md$/;

/** The cleanup id of a `/verify`'d pull request (web submissions' ids are dates, so they never clash). */
export const verifiedCleanupId = (number: number) => `pr-${number}`;
const verifiedNumber = (id: string) => {
  const m = /^pr-(\d+)$/.exec(id);
  return m ? Number(m[1]) : undefined;
};

/** Every photo hash a report.md lists (`sha256:` in its front matter). */
export const reportHashes = (text: string) => [...text.matchAll(/^[ \t-]*sha256:[ \t]*["']?([a-f0-9]{64})["']?[ \t]*$/gm)].map((m) => m[1]!);

/** The photo hashes the report.md files of a pull request list, at its head. */
export async function pullRequestPhotos(token: string, repo: string, number: number): Promise<string[]> {
  const pull = await gh<{ head: { sha: string } }>(token, 'GET', `/repos/${repo}/pulls/${number}`);
  const files = await gh<{ filename: string; status: string }[]>(token, 'GET', `/repos/${repo}/pulls/${number}/files?per_page=100`);
  const out = new Set<string>();
  for (const f of files) {
    if (f.status === 'removed' || !REPORT.test(f.filename)) continue;
    const c = await gh<{ content?: string }>(token, 'GET', `/repos/${repo}/contents/${f.filename.split('/').map(encodeURIComponent).join('/')}?ref=${pull.head.sha}`);
    const bytes = Uint8Array.from(atob((c.content ?? '').replace(/\s/g, '')), (ch) => ch.charCodeAt(0));
    for (const h of reportHashes(new TextDecoder().decode(bytes))) out.add(h);
  }
  return [...out];
}

/** Photos listed by open pull requests labelled `verified`: their full photos are in R2 and must stay. */
async function openVerifiedPhotos(token: string, repo: string): Promise<Set<string>> {
  const open = await gh<{ number: number; pull_request?: unknown }[]>(token, 'GET', `/repos/${repo}/issues?state=open&labels=verified&per_page=100`);
  const out = new Set<string>();
  for (const i of open) if (i.pull_request) for (const h of await pullRequestPhotos(token, repo, i.number)) out.add(h);
  return out;
}

/**
 * A `verified` pull request (or a fork's replacement) closed without merging: its full photos were
 * uploaded by `/verify`, so schedule them for deletion PHOTO_GRACE_DAYS on, as for a web submission.
 * Returns the hashes scheduled (none: nothing to do).
 */
export async function scheduleVerifiedCleanup(env: Env, token: string, number: number, now = new Date()): Promise<string[]> {
  const hashes = await pullRequestPhotos(token, env.GITHUB_REPO, number);
  if (!hashes.length) return [];
  const id = verifiedCleanupId(number);
  await rememberPhotos(env.TRACKING, id, hashes);
  const due = new Date(now.getTime() + PHOTO_GRACE_DAYS * 86_400_000).toISOString();
  await env.TRACKING.put(cleanupKey(id), '', { metadata: { due } });
  return hashes;
}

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
  /** Submissions whose pull request was reopened or merged, so nothing was deleted (hidden photos are put back). */
  cancelled: string[];
  /** Photo hashes taken out of the public bucket until they're due. */
  hidden: string[];
  /** Why nothing ran, if so. */
  skipped?: string;
}

/** Where a closed submission's photo waits, in the private bucket, until it's due for deletion. */
export const hiddenPhotoKey = (sha: string) => `closed/${sha}.jpg`;

export async function removeUnpublishedPhotos(env: Env, token: () => Promise<string>, opts: { now?: Date; limit?: number } = {}): Promise<CleanupRun> {
  const now = opts.now ?? new Date();
  const run: CleanupRun = { done: [], removed: [], kept: [], cancelled: [], hidden: [] };
  const kv = env.TRACKING;
  if (!kv.list) return { ...run, skipped: 'no KV list' };
  const pending = (await kv.list<{ due?: string; hidden?: boolean }>({ prefix: 'cleanup:' })).keys.map((k) => ({
    id: k.name.slice('cleanup:'.length),
    due: k.metadata?.due ?? '',
    hidden: k.metadata?.hidden === true,
  }));
  const isDue = (p: { due: string }) => Boolean(p.due) && Date.parse(p.due) <= now.getTime();
  // Due ones first, then ones still to hide, then hidden ones (only to notice a reopened pull request).
  const rank = (p: (typeof pending)[number]) => (isDue(p) ? 0 : p.hidden ? 2 : 1);
  const todo = [...pending].sort((a, b) => rank(a) - rank(b)).slice(0, opts.limit ?? 20);
  if (!todo.length) return run;

  const published = await publishedPhotoHashes(env);
  if (!published) return { ...run, skipped: `couldn't read ${photoHashesUrl(env)}` };

  const inProgress = new Set<string>();
  for (const r of await activeRecords(kv)) for (const h of await photosOf(kv, r.id)) inProgress.add(h);
  try {
    for (const h of await openVerifiedPhotos(await token(), env.GITHUB_REPO)) inProgress.add(h);
  } catch {
    return { ...run, skipped: "couldn't read the open verified pull requests" };
  }
  const dueIds = new Set(pending.filter(isDue).map((p) => p.id));
  const notDueYet = new Set<string>();
  for (const p of pending) if (!dueIds.has(p.id)) for (const h of await photosOf(kv, p.id)) notDueYet.add(h);

  for (const p of todo) {
    const { id } = p;
    const verified = verifiedNumber(id);
    const rec = verified === undefined ? await getRecord(kv, id) : null;
    const number = verified ?? rec?.pr?.number;
    if (number !== undefined) {
      let state: State;
      try {
        const pr = await gh<{ state: string; merged_at: string | null }>(await token(), 'GET', `/repos/${env.GITHUB_REPO}/pulls/${number}`);
        state = pr.merged_at ? 'merged' : pr.state === 'closed' ? 'closed' : 'open';
      } catch {
        continue; // GitHub unavailable: try again next hour
      }
      if (state !== 'closed') {
        // Reopened (tracked again) or merged (published): keep the photos, and serve them again.
        if (rec) await saveRecord(kv, { ...rec, state, checkedAt: now.toISOString(), updatedAt: now.toISOString() });
        await cancelCleanup(env, id);
        run.cancelled.push(id);
        continue;
      }
    }
    if (isDue(p)) {
      for (const sha of await photosOf(kv, id)) {
        if (published.has(sha) || inProgress.has(sha)) {
          await unhide(env, sha);
          run.kept.push(sha);
          continue;
        }
        if (notDueYet.has(sha)) {
          run.kept.push(sha); // another closed submission's, not due yet: that one deletes it
          continue;
        }
        await env.PUBLIC_PHOTOS.delete(publicPhotoKey(sha));
        await env.PHOTOS.delete([photoKey(sha), previewKey(sha), hiddenPhotoKey(sha)]);
        await forgetCached(env, sha);
        run.removed.push(sha);
      }
      await kv.delete?.(photosKey(id));
      await kv.delete?.(cleanupKey(id));
      // Kept until now so the pull request could be reopened (tracking.ts settle). A verified/ branch
      // stays: `/verify` reuses it for a new replacement, which may be open by now.
      if (verified === undefined) await deleteSubmissionBranch(env, token, id);
      if (rec) await updateRecord(kv, id, { photosRemovedAt: now.toISOString() }, now);
      run.done.push(id);
    } else if (!p.hidden) {
      for (const sha of await photosOf(kv, id)) {
        if (published.has(sha) || inProgress.has(sha)) continue;
        if (await hide(env, sha)) run.hidden.push(sha);
      }
      await kv.put(cleanupKey(id), '', { metadata: { due: p.due, hidden: true } });
    }
  }
  return run;
}

/** A closed submission's pull request was reopened or merged: keep its photos and serve them again. */
export async function cancelCleanup(env: Env, id: string): Promise<void> {
  for (const sha of await photosOf(env.TRACKING, id)) await unhide(env, sha);
  await env.TRACKING.delete?.(cleanupKey(id));
}

/** Move a photo out of the public bucket into the private one. */
async function hide(env: Env, sha: string): Promise<boolean> {
  const obj = await env.PUBLIC_PHOTOS.get(publicPhotoKey(sha));
  if (!obj) return false;
  await env.PHOTOS.put(hiddenPhotoKey(sha), new Uint8Array(await obj.arrayBuffer()), { httpMetadata: { contentType: 'image/jpeg' } });
  await env.PUBLIC_PHOTOS.delete(publicPhotoKey(sha));
  await forgetCached(env, sha);
  return true;
}

/** Put a hidden photo back in the public bucket (if it was hidden). */
async function unhide(env: Env, sha: string): Promise<void> {
  const obj = await env.PHOTOS.get(hiddenPhotoKey(sha));
  if (!obj) return;
  if (!(await env.PUBLIC_PHOTOS.head(publicPhotoKey(sha)))) {
    await env.PUBLIC_PHOTOS.put(publicPhotoKey(sha), new Uint8Array(await obj.arrayBuffer()), { httpMetadata: { contentType: 'image/jpeg', cacheControl: PHOTO_CACHE } });
  }
  await env.PHOTOS.delete(hiddenPhotoKey(sha));
}

/**
 * Drop this data centre's cached copy from the Worker's photo route. Other copies, and Cloudflare's
 * cache of the photos domain, expire within a day (PHOTO_CACHE).
 */
async function forgetCached(env: Env, sha: string): Promise<void> {
  const cache = (globalThis as unknown as { caches?: { default: Cache } }).caches?.default;
  await cache?.delete(photoCacheKey(apiOrigin(env), sha)).catch(() => undefined);
}
