/**
 * Slimming a report's photos: each full-size photo goes to the public photo bucket by SHA-256, and
 * git keeps a preview, with the hash recorded in report.md (scripts/lib/photo-store.ts).
 *
 * Shared by the post-merge photo move (scripts/sync-photos.ts) and, from phase 3 of
 * docs/submission-store.md, `/verify` before merge. Works on bytes, not paths, so `/verify` can read
 * a pull request's files from GitHub at a fixed commit.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { parseDocument } from 'yaml';
import { PREVIEW, PREVIEW_TOLERANCE, makePreview, photosUrl, sha256Hex } from './photo-store.ts';

/** A day, as the Worker stores them (worker/src/jobs.ts PHOTO_CACHE): photos can be taken down. */
export const FULL_PHOTO_CACHE = 'public, max-age=86400';

export const defaultBucket = () => process.env.PHOTOS_BUCKET || 'unearthed-public-photos';

/** The files of a report.md's photo entries with no `sha256`: full photos still in git, or previews never hashed. */
export function photosToSlim(reportText: string): string[] {
  const m = reportText.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!m) throw new Error("report.md doesn't start with front matter");
  const photos = (parseDocument(m[1]!).toJS() as { photos?: { file?: unknown; sha256?: unknown }[] } | null)?.photos;
  // Any `sha256` counts as done; the validator checks it's a real one.
  return (Array.isArray(photos) ? photos : []).flatMap((p) => (typeof p?.file === 'string' && !p.sha256 ? [p.file] : []));
}

/** Bigger than a preview, so it should be slimmed. Throws if it isn't a readable image. */
export async function isFullSize(bytes: Uint8Array): Promise<boolean> {
  const meta = await sharp(bytes).metadata();
  return Math.max(meta.width ?? 0, meta.height ?? 0) > PREVIEW.maxEdge * PREVIEW_TOLERANCE;
}

/** A full photo's hash and the preview that replaces it in git. */
export async function slimPhoto(full: Uint8Array): Promise<{ sha256: string; preview: Buffer }> {
  return { sha256: sha256Hex(full), preview: await makePreview(full) };
}

export interface StoreOptions {
  bucket?: string;
  photosUrl?: string;
  /** Uploads a file to `<bucket>/<key>`; wrangler by default. */
  put?: (bucket: string, key: string, file: string) => void;
}

const wranglerPut: NonNullable<StoreOptions['put']> = (bucket, key, file) =>
  execFileSync('npx', ['wrangler', 'r2', 'object', 'put', `${bucket}/${key}`, '--file', file, '--content-type', 'image/jpeg', '--cache-control', FULL_PHOTO_CACHE, '--remote'], {
    stdio: ['ignore', 'ignore', 'inherit'],
  });

/**
 * Put a full photo in the public bucket as <sha256>.jpg, unless it's already served, and check
 * it's then served at PHOTOS_URL with those exact bytes.
 */
export async function storeFullPhoto(sha256: string, full: Uint8Array, opts: StoreOptions = {}): Promise<{ uploaded: boolean }> {
  if (sha256Hex(full) !== sha256) throw new Error("the photo doesn't match its hash");
  const base = (opts.photosUrl ?? photosUrl()).replace(/\/+$/, '');
  const url = `${base}/${sha256}.jpg`;
  const head = await fetch(url, { method: 'HEAD' }).catch(() => null);
  if (head?.ok) return { uploaded: false };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'slim-'));
  try {
    const file = path.join(dir, `${sha256}.jpg`);
    fs.writeFileSync(file, full);
    (opts.put ?? wranglerPut)(opts.bucket ?? defaultBucket(), `${sha256}.jpg`, file);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  const check = await fetch(url);
  if (!check.ok || sha256Hex(Buffer.from(await check.arrayBuffer())) !== sha256) throw new Error(`uploaded, but ${url} doesn't serve it`);
  return { uploaded: true };
}
