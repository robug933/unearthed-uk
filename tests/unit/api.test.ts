import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { apiSchemas, buildApi, buildCsv, csvCell, CSV_COLUMNS, type ApiContext } from '../../src/lib/api.ts';
import { COLLECTIONS } from '../../src/lib/schema.ts';
import { fixtureModel, TODAY } from './helpers.ts';

const ctx: ApiContext = {
  generated: TODAY,
  photoUrl: (p) => `https://example.test/${p.path}`,
  pageUrl: (p) => `https://example.test/unearthed/${p}`,
};

describe('JSON API', async () => {
  const model = await fixtureModel();
  const api = buildApi(model, ctx);

  for (const name of ['stats', 'products', 'listings', 'listing-index', 'marketplaces', 'sellers', 'hazards'] as const) {
    it(`${name}.json matches its published schema`, () => {
      const payload = api[name]();
      const r = apiSchemas[name].safeParse(payload);
      expect(r.success, JSON.stringify(r.error?.issues)).toBe(true);
    });
  }

  it('products/<slug>.json matches its schema and includes evidence', () => {
    const lamp = model.byId.product.get('example-metal-desk-lamp')!;
    const payload = api.product(lamp);
    expect(apiSchemas.product.safeParse(payload).success).toBe(true);
    expect(payload.product.reports[0]!.photos[0]!.url).toMatch(/^https:\/\/example\.test\/reports\//);
    expect(payload.product.listings.find((l) => l.id === 'amazon-uk/B0TEST0001')!.fulfilled_by).toBe('marketplace');
  });

  it('indexes listings by marketplace and ID for tools', () => {
    const idx = api['listing-index']().listings;
    expect(idx['amazon-uk:B0TEST0001']).toMatchObject({ product: 'example-metal-desk-lamp', status: 'live', worst_severity: 'critical' });
  });

  it('publishes every schema as JSON Schema', () => {
    for (const s of Object.values(apiSchemas)) expect(() => z.toJSONSchema(s, { unrepresentable: 'any' })).not.toThrow();
    for (const c of Object.values(COLLECTIONS)) expect(() => z.toJSONSchema(c.schema, { io: 'input', unrepresentable: 'any' })).not.toThrow();
  });
});

describe('CSV', async () => {
  const model = await fixtureModel();
  it('has one row per public listing', () => {
    const lines = buildCsv(model, ctx).trimEnd().split('\r\n');
    expect(lines[0]).toBe(CSV_COLUMNS.join(','));
    expect(lines).toHaveLength(1 + model.listings.filter((l) => l.public).length);
  });
  it('escapes quotes, commas and formula-like cells', () => {
    expect(csvCell('a "b", c')).toBe('"a ""b"", c"');
    expect(csvCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
    expect(csvCell(undefined)).toBe('');
    expect(csvCell(12)).toBe('12');
  });
});
