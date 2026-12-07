/**
 * npm run photos:fetch — download full-size evidence photos (stored by SHA-256 outside git) into
 * .photos/, for checks and builds. Runs automatically before `validate` and `build`.
 * Never fails the build: without the full photo, the site uses the preview from git.
 */
import { loadRawData, resolveDataDir } from '../src/lib/fs-data.ts';
import { fetchPhotos, photosUrl } from './lib/photo-store.ts';

export async function fetchAllPhotos(dataDir = resolveDataDir(), quiet = false) {
  const { data } = loadRawData(dataDir);
  const hashes = data.reports.flatMap((r) => ((r.data as { photos?: { sha256?: string }[] }).photos ?? []).map((p) => p.sha256 ?? '')).filter(Boolean);
  if (!hashes.length) return;
  const r = await fetchPhotos(hashes, { log: quiet ? undefined : console.log });
  if (!quiet || r.failed.length) {
    console.log(`Photos: ${r.cached} cached, ${r.fetched} downloaded${r.failed.length ? `, ${r.failed.length} unavailable from ${photosUrl()}` : ''}.`);
  }
  for (const f of r.failed) console.warn(`  ! ${f.sha256.slice(0, 12)}…: ${f.reason}`);
}

if (import.meta.url === `file://${process.argv[1]}`) await fetchAllPhotos();
