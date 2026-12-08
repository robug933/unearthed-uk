/**
 * The slice of data/ the submission Worker needs at runtime: marketplace URL rules and the hazard
 * list. `npm run worker:data` writes worker/src/generated/data.json; a test fails if it's stale.
 */
import { loadRawData } from '../../src/lib/fs-data.ts';
import { hazardSchema, marketplaceSchema } from '../../src/lib/schema.ts';
import type { MarketplaceRules } from '../../src/lib/marketplaces.ts';

export interface WorkerData {
  marketplaces: MarketplaceRules[];
  /** `check`: whether it can be a passed check in a "no problems found" report. */
  hazards: { id: string; title: string; check: boolean }[];
}

export function workerData(dataDir: string): WorkerData {
  const { data } = loadRawData(dataDir);
  return {
    marketplaces: data.marketplaces.map((m) => {
      const d = marketplaceSchema.parse(m.data);
      return { id: m.id, data: { name: d.name, domains: d.domains, short_link_domains: d.short_link_domains, listing_id: d.listing_id } };
    }),
    hazards: data.hazards.map((h) => {
      const d = hazardSchema.parse(h.data);
      return { id: d.id, title: d.title, check: Boolean(d.check) };
    }),
  };
}

export const workerDataJson = (dataDir: string) => `${JSON.stringify(workerData(dataDir), null, 2)}\n`;
