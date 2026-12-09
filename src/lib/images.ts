/**
 * The one place that knows where evidence photos live and how they are served.
 *
 * Each photo has a file in git under data/reports/…/photos/: the full photo, or, when the entry has
 * a `sha256`, a small preview whose full-size original is in Cloudflare R2. For those, the site's
 * two sizes (a thumbnail, and a large view for the zoomable gallery) are made once in R2 by the
 * *Move photos to R2* workflow (scripts/photo-sizes.ts), and the pages link to them there: the build
 * downloads no photos. A photo whose sizes aren't made yet (sizes.json doesn't list it; that
 * workflow starts another deploy once they are), or one with no `sha256`, is built from the file in
 * git with Astro (sharp), as before.
 */
import { getImage } from 'astro:assets';
import type { ImageMetadata } from 'astro';
import type { PhotoRef } from './model.ts';
import { SITE_SIZES, loadSizes, sizedPhoto } from '../../scripts/lib/photo-sizes.ts';
import { photosUrl } from '../../scripts/lib/photo-store.ts';

// `@data` is aliased to DATA_DIR in astro.config.mjs.
const files = import.meta.glob<ImageMetadata>('@data/reports/*/*/photos/*.{jpg,jpeg,png}', {
  eager: true,
  import: 'default',
});

const byPath = new Map<string, ImageMetadata>();
for (const [key, meta] of Object.entries(files)) {
  const m = /reports\/\d{4}\/[^/]+\/photos\/[^/]+$/.exec(key);
  if (m) byPath.set(m[0], meta);
}

/** Read once per build. */
let sized: Promise<Set<string>> | undefined;
const sizesMade = () =>
  (sized ??= loadSizes(photosUrl(), undefined, (why) =>
    // A warning on the workflow run in CI: without the sizes, every photo is built from git.
    console.warn(`${process.env.GITHUB_ACTIONS ? '::warning::' : ''}Photo sizes not read, so photos are built from the previews in git: ${why}`),
  ).then((s) => {
    console.log(`Photo sizes: ${s.size} photo(s) served from ${photosUrl()}.`);
    return s;
  }));

export const SIZES = SITE_SIZES;

export interface ServedPhoto {
  thumb: { src: string; width: number; height: number };
  large: { src: string; width: number; height: number };
  alt: string;
  placeholder: boolean;
}

export function isPlaceholder(photo: Pick<PhotoRef, 'file'>): boolean {
  return photo.file.startsWith('placeholder-');
}

async function variant(meta: ImageMetadata, width: number) {
  const w = Math.min(width, meta.width);
  const img = await getImage({ src: meta, width: w, format: 'webp', quality: 78 });
  return {
    src: img.src,
    width: Number(img.attributes.width ?? w),
    height: Number(img.attributes.height ?? Math.round((meta.height * w) / meta.width)),
  };
}

export async function servePhoto(photo: PhotoRef): Promise<ServedPhoto> {
  const meta = byPath.get(photo.path);
  if (!meta) throw new Error(`Photo not found: ${photo.path} (run npm run validate)`);
  if (photo.sha256 && (await sizesMade()).has(photo.sha256)) {
    const base = photosUrl();
    return { thumb: sizedPhoto(base, photo.sha256, SIZES.thumb, meta), large: sizedPhoto(base, photo.sha256, SIZES.large, meta), alt: photo.caption, placeholder: isPlaceholder(photo) };
  }
  const [thumb, large] = await Promise.all([variant(meta, SIZES.thumb), variant(meta, SIZES.large)]);
  return { thumb, large, alt: photo.caption, placeholder: isPlaceholder(photo) };
}
