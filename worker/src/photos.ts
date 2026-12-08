/**
 * Full-size evidence photos.
 *
 * They live in their own public R2 bucket (PUBLIC_PHOTOS) as <sha256>.jpg, served straight from R2
 * on PHOTOS_URL (e.g. https://photos.unearthed.org.uk) and cached by Cloudflare, so looking at one
 * costs no Worker request. The bucket holds nothing else: previews and saved submissions stay in
 * the private bucket (PHOTOS).
 *
 * This Worker still answers <API_URL>/photos/<sha256>.jpg for links made before that, and until
 * PHOTOS_URL is set. Photos stored before the public bucket existed are under photos/ in the
 * private bucket; `movePhotosToPublicBucket` moves them across, a batch each hour.
 */
import { sha256Hex } from './base64.ts';
import { apiOrigin, type Env } from './env.ts';
import { PHOTO_CACHE, photoCacheKey, photoKey, publicPhotoKey } from './jobs.ts';

export async function servePhoto(env: Env, sha: string): Promise<Response> {
  const cache = (globalThis as unknown as { caches?: { default: Cache } }).caches?.default;
  const key = photoCacheKey(apiOrigin(env), sha);
  const hit = await cache?.match(key);
  if (hit) return hit;
  const obj = (await env.PUBLIC_PHOTOS.get(publicPhotoKey(sha))) ?? (await env.PHOTOS.get(photoKey(sha)));
  if (!obj) return new Response('Not found.\n', { status: 404, headers: { 'Cache-Control': 'public, max-age=300' } });
  const res = new Response(obj.body, {
    headers: {
      'Content-Type': 'image/jpeg',
      'Cache-Control': PHOTO_CACHE,
      ETag: obj.httpEtag,
      'Access-Control-Allow-Origin': '*',
    },
  });
  await cache?.put(key, res.clone());
  return res;
}

const OLD = /^photos\/([a-f0-9]{64})\.jpg$/;

/** Move up to `limit` photos from the private bucket's photos/ to the public bucket, checking each against its hash. */
export async function movePhotosToPublicBucket(env: Env, limit = 100): Promise<{ moved: number; skipped: string[] }> {
  const out = { moved: 0, skipped: [] as string[] };
  if (!env.PHOTOS.list) return out;
  const { objects } = await env.PHOTOS.list({ prefix: 'photos/', limit });
  for (const { key } of objects) {
    const sha = OLD.exec(key)?.[1];
    const obj = sha ? await env.PHOTOS.get(key) : null;
    if (!sha || !obj) {
      out.skipped.push(key);
      continue;
    }
    const bytes = new Uint8Array(await obj.arrayBuffer());
    if ((await sha256Hex(bytes)) !== sha) {
      out.skipped.push(key);
      continue;
    }
    if (!(await env.PUBLIC_PHOTOS.head(publicPhotoKey(sha)))) {
      await env.PUBLIC_PHOTOS.put(publicPhotoKey(sha), bytes, { httpMetadata: { contentType: 'image/jpeg', cacheControl: PHOTO_CACHE } });
    }
    await env.PHOTOS.delete(key);
    out.moved++;
  }
  return out;
}
