/**
 * npm run images:normalise -- <file or folder> [...]
 *
 * Makes photos safe and small enough to publish: rotates them upright, shrinks them to at most
 * 2000px, saves them as JPEG and strips ALL metadata (including GPS location). Files are
 * replaced in place; anything that isn't .jpg is converted and the original removed.
 */
import fs from 'node:fs';
import path from 'node:path';
import { INPUT_EXTENSIONS, normaliseFile } from './lib/images.ts';
import { displayPath } from '../src/lib/fs-data.ts';

const targets = process.argv.slice(2);
if (targets.length === 0) {
  console.error('Usage: npm run images:normalise -- <photo or folder> [...]\n  e.g. npm run images:normalise -- data/reports/2026/2026-12-07-ab12/photos');
  process.exit(2);
}

const files: string[] = [];
for (const t of targets) {
  const p = path.resolve(t);
  if (!fs.existsSync(p)) {
    console.error(`Not found: ${t}`);
    process.exit(2);
  }
  if (fs.statSync(p).isDirectory()) {
    for (const f of fs.readdirSync(p).sort()) if (INPUT_EXTENSIONS.test(f)) files.push(path.join(p, f));
  } else files.push(p);
}

let failed = 0;
for (const f of files) {
  try {
    const r = await normaliseFile(f);
    const kb = (n: number) => `${Math.round(n / 1000)} KB`;
    console.log(`✔ ${displayPath(r.from)} → ${path.basename(r.to)}  (${kb(r.bytesBefore)} → ${kb(r.bytesAfter)}, metadata removed)`);
  } catch (e) {
    failed++;
    console.error(`✖ ${displayPath(f)}: ${(e as Error).message}`);
    if (/heif|heic/i.test(f)) console.error('  HEIC photos: export them as JPEG from your phone or Photos app first.');
  }
}
console.log(`\n${files.length - failed} of ${files.length} photo(s) normalised. Now update the file names in report.md if they changed.`);
process.exit(failed ? 1 : 0);
