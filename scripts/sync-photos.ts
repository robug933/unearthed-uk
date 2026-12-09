/**
 * npm run photos:sync — move full-size photos out of git into Cloudflare R2.
 *
 * For every report photo without a `sha256` that is bigger than a preview: upload the full image to
 * the public photo bucket as <sha256>.jpg, check it's served at PHOTOS_URL, then replace the file in git with a 512px
 * preview and record the hash in report.md. Photos added by `npm run new:report` or a hand-made pull
 * request go through this after merge (.github/workflows/photos.yml); web submissions are already
 * stored this way.
 *
 * Uploads with wrangler, so it needs CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID (or `wrangler login`).
 *   --dry-run   list what would move, change nothing
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { loadRawData, resolveDataDir } from '../src/lib/fs-data.ts';
import { PREVIEW, cachedPhoto, makePreview, photoCacheDir, photosUrl, setPhotoHash, sha256Hex } from './lib/photo-store.ts';

const BUCKET = process.env.PHOTOS_BUCKET || 'unearthed-public-photos';
const dryRun = process.argv.includes('--dry-run');
const dataDir = resolveDataDir();
const { data } = loadRawData(dataDir);

interface Todo {
  reportFile: string;
  photoFile: string;
  file: string;
}
const todo: Todo[] = [];
for (const r of data.reports) {
  const reportFile = r.filePath;
  const dir = path.dirname(reportFile);
  for (const p of ((r.data as { photos?: { file: string; sha256?: string }[] }).photos ?? [])) {
    if (p.sha256) continue;
    const photoFile = path.join(dir, 'photos', p.file);
    if (!fs.existsSync(photoFile)) continue; // the validator reports this
    const meta = await sharp(photoFile).metadata();
    if (Math.max(meta.width ?? 0, meta.height ?? 0) <= PREVIEW.maxEdge * 1.25) continue; // already small
    todo.push({ reportFile, photoFile, file: p.file });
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
  const sha = sha256Hex(full);
  console.log(`  ${rel} → ${sha}.jpg`);
  if (dryRun) continue;
  try {
    const head = await fetch(`${photosUrl()}/${sha}.jpg`, { method: 'HEAD' }).catch(() => null);
    if (!head?.ok) {
      execFileSync(
        'npx',
        // A day, as the Worker stores them (worker/src/jobs.ts PHOTO_CACHE): photos can be taken down.
        ['wrangler', 'r2', 'object', 'put', `${BUCKET}/${sha}.jpg`, '--file', t.photoFile, '--content-type', 'image/jpeg', '--cache-control', 'public, max-age=86400', '--remote'],
        { stdio: ['ignore', 'ignore', 'inherit'] },
      );
      const check = await fetch(`${photosUrl()}/${sha}.jpg`);
      if (!check.ok || sha256Hex(Buffer.from(await check.arrayBuffer())) !== sha) throw new Error(`uploaded, but ${photosUrl()}/${sha}.jpg doesn't serve it`);
    }
    fs.mkdirSync(photoCacheDir(), { recursive: true });
    fs.copyFileSync(t.photoFile, cachedPhoto(sha));
    fs.writeFileSync(t.photoFile, await makePreview(full));
    fs.writeFileSync(t.reportFile, setPhotoHash(fs.readFileSync(t.reportFile, 'utf8'), t.file, sha));
  } catch (e) {
    failed++;
    console.error(`  ✖ ${rel}: ${(e as Error).message}`);
  }
}
if (failed) {
  console.error(`${failed} photo(s) not moved; they stay full size in git.`);
  process.exit(1);
}
