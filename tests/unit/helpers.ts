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

/**
 * A stand-in for the Workers AI binding. Embeddings are word counts hashed into 384 dimensions,
 * so titles sharing words come out similar. `mode` makes it fail like the real thing can.
 */
export function fakeAi() {
  const embed = (text: string) => {
    const v = new Array<number>(384).fill(0);
    for (const w of text.toLowerCase().match(/[a-z0-9]+/g) ?? []) {
      let h = 0;
      for (const ch of w) h = (h * 31 + ch.charCodeAt(0)) % 384;
      v[h]! += 1;
    }
    return v;
  };
  const ai = {
    calls: [] as { model: string; inputs: any; options: any }[],
    mode: 'ok' as 'ok' | 'rate-limited' | 'hang',
    /** What the text model answers. */
    answer: { response: '{"name": "black desk lamp", "category": "lamp"}' } as unknown,
    async run(model: string, inputs: any, options?: unknown) {
      ai.calls.push({ model, inputs, options });
      if (ai.mode === 'rate-limited') throw new Error('3040: Capacity temporarily exceeded, please try again. (429)');
      if (ai.mode === 'hang') return new Promise(() => undefined);
      if (model.includes('bge')) return { shape: [inputs.text.length, 384], data: (inputs.text as string[]).map(embed) };
      return ai.answer;
    },
  };
  return ai;
}

/** A KV namespace in memory. */
export function memoryKv() {
  const store = new Map<string, string>();
  return {
    store,
    get: async (k: string) => store.get(k) ?? null,
    put: async (k: string, v: string) => void store.set(k, v),
    delete: async (k: string) => void store.delete(k),
  };
}
