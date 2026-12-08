/**
 * npm run check:listings — check recorded listings are still on sale, from this computer.
 *
 * The same rules as the API Worker's daily check (scripts/lib/listing-check.ts), but run locally
 * and writing to data/ for you to review and commit. Marketplaces often show a captcha to servers
 * but not to a home connection, so this can reach pages the daily check can't.
 *
 *   npm run check:listings                      every listing that's due
 *   npm run check:listings -- amazon-uk/B0…     just these (checked even if not due)
 *   --dry-run      show what would be recorded, change nothing
 *   --no-archive   don't ask the Wayback Machine for snapshots
 */
import fs from 'node:fs';
import path from 'node:path';
import { resolveDataDir } from '../src/lib/fs-data.ts';
import { archivePage, byLastCheck, checkListing } from './lib/listing-check.ts';
import { credentialsFromEnv } from './lib/marketplaces/index.ts';
import { workerData } from './lib/worker-data.ts';

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const noArchive = args.includes('--no-archive');
const only = new Set(args.filter((a) => !a.startsWith('--')));
const dataDir = resolveDataDir();
const listingsDir = path.join(dataDir, 'listings');
const { marketplaces } = workerData(dataDir);
const today = new Date().toISOString().slice(0, 10);

const files = fs
  .readdirSync(listingsDir, { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .flatMap((d) =>
    fs
      .readdirSync(path.join(listingsDir, d.name))
      .filter((f) => f.endsWith('.yaml'))
      .map((f) => ({ id: `${d.name}/${f.slice(0, -5)}`, file: path.join(listingsDir, d.name, f) })),
  )
  .filter((f) => !only.size || only.has(f.id))
  .map((f) => ({ ...f, text: fs.readFileSync(f.file, 'utf8') }));

if (only.size && files.length < only.size) {
  const found = new Set(files.map((f) => f.id));
  for (const id of only) if (!found.has(id)) console.error(`No listing ${id} (expected ${path.join(listingsDir, `${id}.yaml`)}).`);
}

const icon = { recorded: '✔', unchanged: '·', skipped: '!', 'not-due': ' ' } as const;
let recorded = 0;
for (const f of byLastCheck(files)) {
  const r = await checkListing(f.id, f.text, today, { marketplaces, lookup: { caller: 'cli', credentials: credentialsFromEnv(process.env) }, ...(!noArchive && { archive: archivePage }) }, { force: only.size > 0 });
  if (r.outcome === 'not-due') continue;
  console.log(`${icon[r.outcome]} ${r.id}: ${r.summary}`);
  if (r.outcome === 'recorded' && r.newText) {
    recorded++;
    if (!dryRun) fs.writeFileSync(f.file, r.newText);
  }
}
console.log(
  recorded
    ? `\n${recorded} listing(s) ${dryRun ? 'would be' : ''} updated${dryRun ? '' : '. Review with git diff, then commit'}.`
    : '\nNothing new to record.',
);
