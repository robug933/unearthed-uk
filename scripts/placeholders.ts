/**
 * npm run images:placeholders
 *
 * Creates any `placeholder-*.jpg` photo that a draft report lists but that doesn't exist yet, so
 * drafts can be previewed before the real photos arrive. Placeholders never get published.
 */
import path from 'node:path';
import { displayPath, loadRawCollection, resolveDataDir } from '../src/lib/fs-data.ts';
import { ensurePlaceholders } from './lib/images.ts';

const dataDir = resolveDataDir();
const { entries } = loadRawCollection(dataDir, 'reports');
let made = 0;
for (const r of entries) {
  const photos = Array.isArray(r.data.photos) ? (r.data.photos as { file?: unknown }[]) : [];
  const files = photos.map((p) => p.file).filter((f): f is string => typeof f === 'string');
  for (const f of await ensurePlaceholders(path.join(path.dirname(r.filePath), 'photos'), files)) {
    console.log(`+ ${displayPath(f)}`);
    made++;
  }
}
console.log(`${made} placeholder photo(s) created.`);
