/**
 * The site's sizes of each evidence photo, made once and kept in the public photo bucket next to
 * the full photo, so the site build needn't download or resize anything (docs/submission-store.md,
 * phase 2):
 *
 *   <sha256>.jpg           the full photo (the evidence; never changed)
 *   <sha256>-640.webp      for cards
 *   <sha256>-1600.webp     for the product page's zoomable gallery
 *   sizes.json             the hashes whose sizes are all made
 *
 * Made by scripts/photo-sizes.ts in the *Move photos to R2* workflow; *Remove a photo* deletes them.
 * The sizes and quality match what src/lib/images.ts builds with `getImage` today.
 */
import sharp from 'sharp';
import { SHA256_RE } from './photo-store.ts';

/** Widths the site uses (src/lib/images.ts SIZES). Changing them makes every photo's sizes again. */
export const SITE_SIZES = { thumb: 640, large: 1600 } as const;
export const SIZE_QUALITY = 78;
export const SIZES_FILE = 'sizes.json';

/** Like the full photo (worker/src/jobs.ts PHOTO_CACHE): a day, since photos can be taken down. */
export const SIZE_CACHE = 'public, max-age=86400';
/** Always checked with the bucket, or a build could read a day-old list. */
export const SIZES_FILE_CACHE = 'no-cache';

export const widths = (): number[] => [...new Set(Object.values(SITE_SIZES))].sort((a, b) => a - b);
export const sizeKey = (sha256: string, width: number) => `${sha256}-${width}.webp`;

export interface SizesList {
  /** The widths these hashes have; a list for other widths counts as empty. */
  sizes: number[];
  hashes: string[];
}

/** The hashes in a sizes.json whose sizes are all made. Anything unreadable, or for other widths, is empty. */
export function parseSizes(text: string | null | undefined): Set<string> {
  if (!text) return new Set();
  try {
    const list = JSON.parse(text) as Partial<SizesList>;
    const want = widths();
    if (!Array.isArray(list.sizes) || list.sizes.length !== want.length || !want.every((w) => list.sizes!.includes(w))) return new Set();
    return new Set((Array.isArray(list.hashes) ? list.hashes : []).filter((h): h is string => typeof h === 'string' && SHA256_RE.test(h)));
  } catch {
    return new Set();
  }
}

export function serialiseSizes(hashes: Iterable<string>): string {
  const list: SizesList = { sizes: widths(), hashes: [...new Set(hashes)].filter((h) => SHA256_RE.test(h)).sort() };
  return `${JSON.stringify(list, null, 1)}\n`;
}

/** One site size: WebP, at most `width` wide, never enlarged, as `getImage` made them. */
export async function makeSize(full: Uint8Array, width: number): Promise<Buffer> {
  return sharp(full).rotate().resize({ width, withoutEnlargement: true }).webp({ quality: SIZE_QUALITY }).toBuffer();
}

/**
 * The hashes whose sizes are made, read from `<photosUrl>/sizes.json` (for the site build). Empty if
 * it can't be read (no network, tests, PHOTOS_URL not the bucket's domain): the build then uses the
 * previews in git, as it would without the sizes. `problem` is told why.
 */
export async function loadSizes(photosUrl: string, timeoutMs = 10_000, problem: (why: string) => void = () => {}): Promise<Set<string>> {
  const url = `${photosUrl}/${SIZES_FILE}`;
  try {
    // Our own user agent: Cloudflare can turn away a default one.
    const res = await fetch(url, { headers: { 'User-Agent': 'unearthed-build' }, signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) {
      // cf-mitigated: "challenge" when Cloudflare's bot protection stopped the request.
      const mitigated = res.headers.get('cf-mitigated');
      problem(`${url} returned HTTP ${res.status}${mitigated ? ` (cf-mitigated: ${mitigated})` : ''}`);
      return new Set();
    }
    const text = await res.text();
    const sizes = parseSizes(text);
    if (!sizes.size) problem(`${url} lists no photos (${text.length} bytes, ${res.headers.get('content-type') ?? 'no content type'})`);
    return sizes;
  } catch (e) {
    problem(`couldn't fetch ${url}: ${(e as Error)?.message ?? e}`);
    return new Set();
  }
}

/**
 * Where the site finds one size of a photo, and its size for layout. The build doesn't download the
 * full photo, so the shape comes from the preview in git (made from it, so the same shape) and the
 * width is the size's: exact unless the full photo is narrower than that.
 */
export function sizedPhoto(photosUrl: string, sha256: string, width: number, preview: { width: number; height: number }) {
  return { src: `${photosUrl}/${sizeKey(sha256, width)}`, width, height: Math.round((width * preview.height) / preview.width) };
}
