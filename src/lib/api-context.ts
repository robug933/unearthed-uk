/** Astro-side ApiContext: resolves photo URLs to the served (WebP) images. */
import type { ApiContext } from './api.ts';
import type { Model } from './model.ts';
import { servePhoto } from './images.ts';
import { absoluteUrl } from './links.ts';
import { BUILD_DATE } from './site-data.ts';

export async function makeApiContext(model: Model, site: URL | undefined): Promise<ApiContext> {
  const photos = new Map<string, string>();
  const refs = model.products.filter((p) => p.public).flatMap((p) => p.reports.flatMap((r) => r.photos));
  await Promise.all(
    refs.map(async (ref) => {
      const served = await servePhoto(ref);
      photos.set(ref.path, new URL(served.large.src, site ?? 'https://unearthed.example').href);
    }),
  );
  return {
    generated: BUILD_DATE,
    photoUrl: (ref) => photos.get(ref.path) ?? '',
    pageUrl: (path) => absoluteUrl(path, site),
  };
}

export const json = (data: unknown) =>
  new Response(`${JSON.stringify(data, null, 2)}\n`, { headers: { 'Content-Type': 'application/json; charset=utf-8' } });
