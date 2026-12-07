/**
 * Evidence photos are stored in two places:
 *   - git: a small preview (≤ 640px) at reports/<year>/<id>/photos/<file>, so pull requests and the
 *     repository show the picture and the site always builds;
 *   - Cloudflare R2: the full-size photo, named by the SHA-256 of its bytes, served by the API Worker
 *     at <PHOTOS_URL>/<sha256>.jpg. The report's photo entry records the hash.
 * A photo without `sha256` is a full-size photo still in git (added with new:report); the photos
 * workflow moves it to R2 after merge (scripts/sync-photos.ts).
 *
 * Full-size photos are downloaded into a local cache (.photos/<sha256>.jpg) for checks and builds.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

export const PREVIEW = { maxEdge: 640, quality: 72 };
export const SHA256_RE = /^[a-f0-9]{64}$/;

export const photoCacheDir = () => path.resolve(process.env.PHOTO_CACHE || '.photos');
export const photosUrl = () => (process.env.PHOTOS_URL || 'https://api.unearthed.org.uk/photos').replace(/\/+$/, '');
export const cachedPhoto = (sha256: string) => path.join(photoCacheDir(), `${sha256}.jpg`);

export const sha256Hex = (buf: Uint8Array) => crypto.createHash('sha256').update(buf).digest('hex');

/** A small JPEG preview with no metadata. */
export async function makePreview(full: Uint8Array): Promise<Buffer> {
  return sharp(full)
    .rotate()
    .resize({ width: PREVIEW.maxEdge, height: PREVIEW.maxEdge, fit: 'inside', withoutEnlargement: true })
    .flatten({ background: '#ffffff' })
    .jpeg({ quality: PREVIEW.quality, mozjpeg: true })
    .toBuffer();
}

export interface FetchResult {
  fetched: number;
  cached: number;
  failed: { sha256: string; reason: string }[];
}

/** Download any full-size photos not yet in the cache. Verifies each against its hash. */
export async function fetchPhotos(hashes: Iterable<string>, opts: { log?: (s: string) => void } = {}): Promise<FetchResult> {
  const dir = photoCacheDir();
  fs.mkdirSync(dir, { recursive: true });
  const result: FetchResult = { fetched: 0, cached: 0, failed: [] };
  for (const sha of new Set(hashes)) {
    if (!SHA256_RE.test(sha)) continue;
    const target = cachedPhoto(sha);
    if (fs.existsSync(target)) {
      result.cached++;
      continue;
    }
    try {
      const res = await fetch(`${photosUrl()}/${sha}.jpg`, { signal: AbortSignal.timeout(30_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buf = Buffer.from(await res.arrayBuffer());
      if (sha256Hex(buf) !== sha) throw new Error('downloaded file does not match its hash');
      fs.writeFileSync(target, buf);
      result.fetched++;
      opts.log?.(`  ↓ ${sha.slice(0, 12)}…`);
    } catch (e) {
      result.failed.push({ sha256: sha, reason: (e as Error).message });
    }
  }
  return result;
}
