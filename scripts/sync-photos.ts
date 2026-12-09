/**
 * npm run photos:sync — move full-size photos out of git into Cloudflare R2.
 *
 * For every report photo without a `sha256` that is bigger than a preview: upload the full image to
 * the public photo bucket as <sha256>.jpg, check it's served at PHOTOS_URL, then replace the file in
 * git with a preview and record the hash in report.md (scripts/lib/slim-photos.ts). Photos added by
 * `npm run new:report` or a hand-made pull request go through this after merge
 * (.github/workflows/photos.yml); web submissions are already stored this way.
 *
 * Uploads with wrangler, so it needs CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID (or `wrangler login`).
 *   --dry-run   list what would move, change nothing
 */
import fs from 'node:fs';
import path from 'node:path';
import { loadRawData, resolveDataDir } from '../src/lib/fs-data.ts';
import { cachedPhoto, photoCacheDir, setPhotoHash, sha256Hex } from './lib/photo-store.ts';
import { isFullSize, photosToSlim, slimPhoto, storeFullPhoto } from './lib/slim-photos.ts';

const dryRun = process.argv.includes('--dry-run');
const { data } = loadRawData(resolveDataDir());

interface Todo {
  reportFile: string;
  photoFile: string;
  file: string;
}
const todo: Todo[] = [];
for (const r of data.reports) {
  const reportFile = r.filePath;
  const dir = path.dirname(reportFile);
  for (const file of photosToSlim(fs.readFileSync(reportFile, 'utf8'))) {
    const photoFile = path.join(dir, 'photos', file);
    if (!fs.existsSync(photoFile)) continue; // the validator reports this
    if (!(await isFullSize(fs.readFileSync(photoFile)))) continue; // already small
    todo.push({ reportFile, photoFile, file });
  }
}

if (!todo.length) {
  console.log('No full-size photos in git to move.');
  process.exit(0);
}
console.log(`${todo.length} photo(s) to move to R2${dryRun ? ' (dry run)' : ''}:`);

let failed = 0;
for (const t of todo) {
  const rel = path.relative(process.cwd(), t.photoFile);
  const full = fs.readFileSync(t.photoFile);
  console.log(`  ${rel} → ${sha256Hex(full)}.jpg`);
  if (dryRun) continue;
  try {
    const { sha256, preview } = await slimPhoto(full);
    await storeFullPhoto(sha256, full);
    fs.mkdirSync(photoCacheDir(), { recursive: true });
    fs.copyFileSync(t.photoFile, cachedPhoto(sha256));
    fs.writeFileSync(t.photoFile, preview);
    fs.writeFileSync(t.reportFile, setPhotoHash(fs.readFileSync(t.reportFile, 'utf8'), t.file, sha256));
  } catch (e) {
    failed++;
    console.error(`  ✖ ${rel}: ${(e as Error).message}`);
  }
}
if (failed) {
  console.error(`${failed} photo(s) not moved; they stay full size in git.`);
  process.exit(1);
}
