/**
 * Evidence photos are stored in two places:
 *   - git: a small preview (≤ 512px; older ones 640px) at reports/<year>/<id>/photos/<file>, so pull requests and the
 *     repository show the picture and the site always builds;
 *   - Cloudflare R2: the full-size photo, named by the SHA-256 of its bytes, in the public photo
 *     bucket and served at <PHOTOS_URL>/<sha256>.jpg (its own domain once set up, else the API
 *     Worker's /photos/). The report's photo entry records the hash.
 * A photo without `sha256` is a full-size photo still in git (added with new:report); the photos
 * workflow moves it to R2 after merge (scripts/sync-photos.ts).
 *
 * Full-size photos are downloaded into a local cache (.photos/<sha256>.jpg) for checks and builds.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { isMap, isSeq, parseDocument } from 'yaml';

/**
 * Since 2026-12-09; earlier previews are 640px at quality 72 and aren't made again (that would add a
 * second copy of each to git's history). Anything up to 1.25 × maxEdge counts as a preview, so
 * those 640px ones still do. src/scripts/submit-online.ts has a copy for the web form.
 */
export const PREVIEW = { maxEdge: 512, quality: 68 };
/** Anything up to PREVIEW_TOLERANCE × maxEdge is already a preview. */
export const PREVIEW_TOLERANCE = 1.25;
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
  // What's cached, read once; the "wx" write below covers a photo that arrives after this.
  const inCache = new Set(fs.readdirSync(dir));
  for (const sha of new Set(hashes)) {
    if (!SHA256_RE.test(sha)) continue;
    const target = cachedPhoto(sha);
    if (inCache.has(path.basename(target))) {
      result.cached++;
      continue;
    }
    try {
      const res = await fetch(`${photosUrl()}/${sha}.jpg`, { signal: AbortSignal.timeout(30_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buf = Buffer.from(await res.arrayBuffer());
      if (sha256Hex(buf) !== sha) throw new Error('downloaded file does not match its hash');
      // "wx": never over a file that appeared meanwhile (another build filling the same cache).
      try {
        fs.writeFileSync(target, buf, { flag: 'wx' });
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
        result.cached++;
        continue;
      }
      result.fetched++;
      opts.log?.(`  ↓ ${sha.slice(0, 12)}…`);
    } catch (e) {
      result.failed.push({ sha256: sha, reason: (e as Error).message });
    }
  }
  return result;
}

/**
 * Record a photo's hash in a report.md's front matter (`photos: - file: … sha256: …`), keeping
 * comments and layout. Returns the text unchanged if the photo isn't listed.
 */
export function setPhotoHash(reportText: string, file: string, sha256: string): string {
  const m = reportText.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!m) throw new Error("report.md doesn't start with front matter");
  const doc = parseDocument(m[1]!);
  const photos = doc.get('photos');
  if (!isSeq(photos)) return reportText;
  let changed = false;
  for (const item of photos.items) {
    if (isMap(item) && item.get('file') === file) {
      item.set('sha256', sha256);
      changed = true;
    }
  }
  if (!changed) return reportText;
  const front = doc.toString({ lineWidth: 100, flowCollectionPadding: false });
  return `---\n${front}---\n${m[2]!.startsWith('\n') ? '' : '\n'}${m[2]}`;
}
