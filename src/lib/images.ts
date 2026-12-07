/**
 * The one place that knows where evidence photos live and how they are served.
 *
 * Each photo has a file in git under data/reports/…/photos/: the full photo, or, when the entry has
 * a `sha256`, a small preview whose full-size original is in Cloudflare R2 and downloaded into the
 * photo cache before the build (scripts/lib/photo-store.ts). Astro (sharp) builds two WebP versions:
 * a thumbnail and a large view for the zoomable gallery. If the full-size photo isn't available,
 * the large view falls back to the preview.
 */
import { getImage } from 'astro:assets';
import type { ImageMetadata } from 'astro';
import type { PhotoRef } from './model.ts';

// `@data` is aliased to DATA_DIR in astro.config.mjs.
const files = import.meta.glob<ImageMetadata>('@data/reports/*/*/photos/*.{jpg,jpeg,png}', {
  eager: true,
  import: 'default',
});

const full = import.meta.glob<ImageMetadata>('@photocache/*.jpg', { eager: true, import: 'default' });
const bySha = new Map<string, ImageMetadata>();
for (const [key, meta] of Object.entries(full)) {
  const m = /([a-f0-9]{64})\.jpg$/.exec(key);
  if (m) bySha.set(m[1]!, meta);
}

const byPath = new Map<string, ImageMetadata>();
for (const [key, meta] of Object.entries(files)) {
  const m = /reports\/\d{4}\/[^/]+\/photos\/[^/]+$/.exec(key);
  if (m) byPath.set(m[0], meta);
}

export const SIZES = { thumb: 640, large: 1600 } as const;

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
  const original = (photo.sha256 && bySha.get(photo.sha256)) || meta;
  const [thumb, large] = await Promise.all([variant(original, SIZES.thumb), variant(original, SIZES.large)]);
  return { thumb, large, alt: photo.caption, placeholder: isPlaceholder(photo) };
}
