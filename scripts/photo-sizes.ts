/**
 * npm run photos:sizes — make the site's sizes of every published photo in the public photo bucket
 * (scripts/lib/photo-sizes.ts), skipping those sizes.json already lists, then update sizes.json.
 * Run by the *Move photos to R2* workflow after each merge; the first run makes them for every
 * photo already published.
 *
 *   --dry-run          list what would be made, change nothing
 *   --remove <sha256>  delete that photo's sizes and take it out of sizes.json (*Remove a photo*)
 *
 * Uses wrangler, so it needs CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID (or `wrangler login`).
 * Full photos are read from PHOTOS_URL, checked against their hash. The workflows that run this
 * share the `photos` concurrency group, so sizes.json has one writer at a time.
 * Writes `made=<n>` to $GITHUB_OUTPUT.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadRawData, resolveDataDir } from '../src/lib/fs-data.ts';
import { SHA256_RE, cachedPhoto, fetchPhotos } from './lib/photo-store.ts';
import { SIZES_FILE, SIZES_FILE_CACHE, SIZE_CACHE, makeSize, parseSizes, serialiseSizes, sizeKey, widths } from './lib/photo-sizes.ts';

const BUCKET = process.env.PHOTOS_BUCKET || 'unearthed-public-photos';
const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const removeAt = args.indexOf('--remove');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'photo-sizes-'));

const wrangler = (...a: string[]) => execFileSync('npx', ['wrangler', 'r2', 'object', ...a, '--remote'], { stdio: ['ignore', 'ignore', 'inherit'] });

/** sizes.json as the bucket has it now (not through the cache). Missing: empty. */
function readList(): Set<string> {
  const file = path.join(tmp, SIZES_FILE);
  try {
    wrangler('get', `${BUCKET}/${SIZES_FILE}`, '--file', file);
  } catch {
    console.log(`No ${SIZES_FILE} in ${BUCKET} yet (or it couldn't be read): starting from none.`);
    return new Set();
  }
  return parseSizes(fs.readFileSync(file, 'utf8'));
}

function writeList(hashes: Iterable<string>) {
  const file = path.join(tmp, SIZES_FILE);
  fs.writeFileSync(file, serialiseSizes(hashes));
  wrangler('put', `${BUCKET}/${SIZES_FILE}`, '--file', file, '--content-type', 'application/json', '--cache-control', SIZES_FILE_CACHE);
}

function output(made: number) {
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `made=${made}\n`);
}

if (removeAt >= 0) {
  const sha = args[removeAt + 1] ?? '';
  if (!SHA256_RE.test(sha)) throw new Error('--remove needs a SHA-256 (64 lower-case hex characters)');
  const list = readList();
  for (const w of widths()) {
    try {
      wrangler('delete', `${BUCKET}/${sizeKey(sha, w)}`);
    } catch {
      console.log(`  ${sizeKey(sha, w)}: not there`);
    }
  }
  if (list.delete(sha)) writeList(list);
  console.log(`Removed the sizes of ${sha}.`);
  output(0);
  process.exit(0);
}

const { data } = loadRawData(resolveDataDir());
const inData = new Set(
  data.reports.flatMap((r) => ((r.data as { photos?: { sha256?: string }[] }).photos ?? []).flatMap((p) => (p.sha256 && SHA256_RE.test(p.sha256) ? [p.sha256] : []))),
);
const done = readList();
const todo = [...inData].filter((sha) => !done.has(sha)).sort();
if (!todo.length) {
  console.log(`All ${inData.size} photo(s) have their sizes.`);
  output(0);
  process.exit(0);
}
console.log(`${todo.length} of ${inData.size} photo(s) need sizes (${widths().join(', ')}px)${dryRun ? ' (dry run)' : ''}:`);
if (dryRun) {
  for (const sha of todo) console.log(`  ${sha}`);
  process.exit(0);
}

const fetched = await fetchPhotos(todo);
const missing = new Map(fetched.failed.map((f) => [f.sha256, f.reason]));
let made = 0;
let failed = 0;
for (const sha of todo) {
  const reason = missing.get(sha);
  if (reason) {
    // A photo taken down with *Remove a photo* whose report hasn't been changed yet: its run said so.
    if (reason === 'HTTP 404') console.warn(`::warning::${sha}.jpg isn't in the bucket (removed?); no sizes made.`);
    else {
      failed++;
      console.error(`  ✖ ${sha}: ${reason}`);
    }
    continue;
  }
  try {
    const full = fs.readFileSync(cachedPhoto(sha));
    for (const w of widths()) {
      const file = path.join(tmp, sizeKey(sha, w));
      fs.writeFileSync(file, await makeSize(full, w));
      wrangler('put', `${BUCKET}/${sizeKey(sha, w)}`, '--file', file, '--content-type', 'image/webp', '--cache-control', SIZE_CACHE);
    }
    done.add(sha);
    made++;
    console.log(`  ✓ ${sha}`);
  } catch (e) {
    failed++;
    console.error(`  ✖ ${sha}: ${(e as Error).message}`);
  }
}
// Only what was made is added, so a failed photo is tried again next time.
if (made) writeList(done);
console.log(`Made the sizes of ${made} photo(s).`);
output(made);
if (failed) {
  console.error(`${failed} photo(s) failed; they'll be tried again on the next run.`);
  process.exit(1);
}
