/**
 * The linked model for pages and endpoints, built once per build from the content collections.
 */
import { getCollection } from 'astro:content';
import { buildModel, type Model, type ParsedData } from './model.ts';
import { todayIso } from './metrics.ts';

/** Drafts and unreviewed reports show in `astro dev`, and in builds with SHOW_DRAFTS=1. */
export const SHOW_DRAFTS = import.meta.env.DEV || process.env.SHOW_DRAFTS === '1';

/** Fix the date in tests with BUILD_DATE=YYYY-MM-DD so counters are reproducible. */
export const BUILD_DATE = process.env.BUILD_DATE || todayIso();

let modelPromise: Promise<Model> | undefined;

async function load(): Promise<Model> {
  const names = ['marketplaces', 'sellers', 'listings', 'products', 'reports', 'hazards', 'regulations', 'responses', 'corrections'] as const;
  const loaded = await Promise.all(names.map((n) => getCollection(n)));
  const input = Object.fromEntries(
    names.map((n, i) => [n, loaded[i]!.map((e: { id: string; data: unknown; body?: string }) => ({ id: e.id, data: e.data, body: e.body }))]),
  ) as unknown as ParsedData;
  const model = buildModel(input, { showDrafts: SHOW_DRAFTS, today: BUILD_DATE });
  if (model.problems.length) {
    throw new Error(`Broken references in data/ (run npm run validate for details):\n  ${model.problems.join('\n  ')}`);
  }
  return model;
}

export function getModel(): Promise<Model> {
  // In dev the loader reloads data on change, so rebuild the model every request.
  if (import.meta.env.DEV) return load();
  modelPromise ??= load();
  return modelPromise;
}
