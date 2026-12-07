/**
 * The photo questions shared by `npm run new:report` and `npm run add:photos`: find the photos
 * (inbox/ by default, waiting for them if it's empty), then caption each one and say which
 * problems it shows. Nothing is copied here; see importPhotos().
 */
import fs from 'node:fs';
import path from 'node:path';
import { checkbox, input, select } from '@inquirer/prompts';
import { PHOTO_KINDS, type photoSchema } from '../../src/lib/schema.ts';
import { photoFileName } from './scaffold.ts';
import { findImages, importPhoto } from './images.ts';
import type { z } from 'zod';

export const INBOX = path.resolve('inbox');

export interface PickedPhoto {
  source: string;
  file: string;
  caption: string;
  kind: NonNullable<z.input<typeof photoSchema>['kind']>;
  /** Hazard codes of the findings this photo shows. */
  shows: string[];
}

/** Paths dragged into a terminal arrive quoted or with escaped spaces. */
const cleanPath = (v: string) => path.resolve(v.trim().replace(/^(['"])(.*)\1$/, '$2').replace(/\\ /g, ' '));
const rel = (p: string) => path.relative(process.cwd(), p) || '.';

async function chooseSources(): Promise<string[]> {
  for (;;) {
    const inInbox = findImages(INBOX);
    if (inInbox.length) {
      const names = inInbox.map((f) => path.basename(f));
      console.log(`  inbox/ has ${inInbox.length} photo(s): ${names.slice(0, 6).join(', ')}${names.length > 6 ? ', …' : ''}`);
      const use = await select({
        message: 'Use them?',
        choices: [
          { name: 'Yes', value: 'yes' },
          { name: 'Look again (I’ve added more)', value: 'again' },
          { name: 'Use a different folder', value: 'other' },
          { name: 'Skip photos for now', value: 'skip' },
        ],
      });
      if (use === 'yes') return inInbox;
      if (use === 'skip') return [];
      if (use === 'again') continue;
    } else {
      const next = await select({
        message: 'inbox/ is empty. Drag your photos into it in VS Code’s file explorer, then:',
        choices: [
          { name: 'I’ve added them, look again', value: 'again' },
          { name: 'Use a different folder', value: 'other' },
          { name: 'Skip photos for now (add them later with npm run add:photos)', value: 'skip' },
        ],
      });
      if (next === 'skip') return [];
      if (next === 'again') continue;
    }
    const dir = await input({
      message: 'Folder (or photo) path:',
      validate: (v) => {
        if (/^[a-z]:\\/i.test(v.trim())) return "That's a Windows path. Copy the photos into inbox/ in this project instead.";
        const p = cleanPath(v);
        if (!fs.existsSync(p)) return `Can't find ${v.trim()}`;
        return findImages(p).length > 0 || 'No photos (.jpg, .png, .webp, .heic…) there';
      },
    });
    return findImages(cleanPath(dir));
  }
}

/**
 * Ask for photos and describe each. `findings` are the report's problems; `startIndex` is how many
 * photos the report already has, so new file names carry on the numbering.
 */
export async function askForPhotos(findings: { hazard: string; title: string }[], startIndex = 0, taken: Set<string> = new Set()): Promise<PickedPhoto[]> {
  console.log(`
Photos
  Put them in inbox/ at the top of this project (drag them into it in VS Code's file explorer).
  They're copied into the report, shrunk, and stripped of location data.
`);
  const sources = await chooseSources();
  const picked: PickedPhoto[] = [];
  if (sources.length) console.log(`\n  Open each photo in VS Code to see it, then describe it. Blank description to leave it out.\n`);
  for (const source of sources) {
    console.log(`  ${rel(source)}`);
    const caption = (await input({ message: '  What does it show?' })).trim();
    if (!caption) continue;
    const kind = await select({ message: '  Kind:', choices: PHOTO_KINDS.map((k) => ({ value: k })), default: 'product' });
    let file = photoFileName(startIndex + picked.length, kind, caption);
    for (let n = 2; taken.has(file); n++) file = file.replace(/(-\d+)?\.jpg$/, `-${n}.jpg`);
    taken.add(file);
    let shows: string[] = [];
    if (findings.length === 1) shows = kind === 'correspondence' || kind === 'listing' ? [] : [findings[0]!.hazard];
    else if (findings.length > 1) {
      shows = await checkbox({ message: '  Which problems does it show? (enter for none)', choices: findings.map((f) => ({ name: f.title, value: f.hazard })) });
    }
    picked.push({ source, file, caption, kind, shows });
    console.log('');
  }
  return picked;
}

/** Copy, shrink and clean the photos into the report; offer to delete originals from inbox/. */
export async function importPhotos(picked: PickedPhoto[], photosDir: string, confirmDelete: (n: number) => Promise<boolean>): Promise<void> {
  fs.mkdirSync(photosDir, { recursive: true });
  for (const p of picked) {
    const r = await importPhoto(p.source, photosDir, p.file);
    console.log(`  + ${rel(r.to)}  (${Math.round(r.bytesAfter / 1000)} KB, location data removed)`);
  }
  const fromInbox = picked.filter((p) => path.dirname(p.source) === INBOX);
  if (fromInbox.length && (await confirmDelete(fromInbox.length))) for (const p of fromInbox) fs.rmSync(p.source);
}
