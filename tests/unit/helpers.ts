import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { validateData } from '../../scripts/lib/validate-data.ts';
import { buildModel, type Model, type ParsedData } from '../../src/lib/model.ts';

export const ROOT = path.resolve(import.meta.dirname, '../..');
export const VALID = path.join(ROOT, 'tests/fixtures/valid');
export const INVALID = path.join(ROOT, 'tests/fixtures/invalid');
export const SEED = path.join(ROOT, 'data');
/** Fixed "today" for the fixture, so counters are stable. */
export const TODAY = '2026-12-01';

export async function parsedFixture(dir = VALID): Promise<ParsedData> {
  const r = await validateData(dir, { checkPhotos: false });
  if (r.errorCount) throw new Error(`fixture has errors: ${JSON.stringify(r.issues, null, 2)}`);
  return r.parsed;
}

export async function fixtureModel(opts: Partial<{ showDrafts: boolean; today: string }> = {}): Promise<Model> {
  return buildModel(await parsedFixture(), { showDrafts: false, today: TODAY, ...opts });
}

/** Copy the valid fixture to a temp dir and lay `overlay` (a folder of replacement files) on top. */
export function fixtureWithOverlay(overlay?: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'unearthed-'));
  fs.cpSync(VALID, dir, { recursive: true });
  if (overlay) {
    fs.cpSync(overlay, dir, { recursive: true, filter: (src) => path.basename(src) !== 'expected.txt' });
  }
  return dir;
}
