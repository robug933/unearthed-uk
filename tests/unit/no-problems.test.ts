import { describe, expect, it } from 'vitest';
import { apiSchemas, buildApi, buildCsv, type ApiContext } from '../../src/lib/api.ts';
import { buildModel, type ParsedData } from '../../src/lib/model.ts';
import { reportSchema } from '../../src/lib/schema.ts';
import { parsedFixture, TODAY } from './helpers.ts';

const photos = [
  { file: '01-plug.jpg', caption: 'The plug.', kind: 'plug' },
  { file: '02-label.jpg', caption: 'The rating label.', kind: 'label' },
  { file: '03-box.jpg', caption: 'The box, with the importer’s address.', kind: 'packaging' },
];
const passed = [
  { hazard: 'plug-not-bs1363', description: 'Moulded BS 1363 plug, marked BS 1363/A.', photos: ['01-plug.jpg'] },
  { hazard: 'pin-sleeves-missing', description: 'Live and neutral pins are sleeved.', photos: ['01-plug.jpg'] },
  { hazard: 'missing-trader-markings', description: 'UK importer’s name and address on the box.', photos: ['03-box.jpg'] },
];
const checkedReport = (listing: string, purchased: string, extra: Record<string, unknown> = {}) =>
  reportSchema.parse({ listing, purchased, submitted: purchased, verification: 'reviewed', markings: ['UKCA'], photos, passed, ...extra });

/** The fixture (which has a product only ever checked), plus a later check finding the desk lamp's Amazon listing fixed. */
async function withChecks(): Promise<ParsedData> {
  const d = await parsedFixture();
  d.reports.push({ id: '2026-11-29-chk2', data: checkedReport('amazon-uk/B0TEST0001', '2026-11-27'), body: 'Bought again after the seller said it was fixed.' });
  return d;
}

describe('"checked: no problems found" reports', () => {
  it('need at least three passed checks, each with a photo, and no hazard twice', () => {
    expect(() => checkedReport('ebay-uk/1', '2026-11-03', { passed: passed.slice(0, 2) })).toThrow(/at least 3 passed checks/);
    expect(() => checkedReport('ebay-uk/1', '2026-11-03', { passed: [...passed.slice(0, 2), { ...passed[2], photos: [] }] })).toThrow(/at least one photo/);
    expect(() => checkedReport('ebay-uk/1', '2026-11-03', { passed: [...passed, passed[0]] })).toThrow(/listed twice/);
    expect(() =>
      checkedReport('ebay-uk/1', '2026-11-03', { findings: [{ hazard: 'plug-not-bs1363', description: 'Two-pin plug.', photos: ['01-plug.jpg'] }] }),
    ).toThrow(/both a finding and a passed check/);
    // A report with problems may also list what passed.
    expect(checkedReport('ebay-uk/1', '2026-11-03', { passed: passed.slice(0, 1), findings: [{ hazard: 'overheating', description: 'Hot after an hour.', photos: [] }] }).passed).toHaveLength(1);
  });

  it('get their own section, and stay out of every count of problems', async () => {
    const m = buildModel(await withChecks(), { showDrafts: false, today: TODAY });
    expect(m.problems).toEqual([]);
    const charger = m.byId.product.get('example-usb-charger')!;
    expect(charger).toMatchObject({ kind: 'checked', public: true, hazards: [], sellers: [] });
    expect(charger.listings[0]!.lastChecked).toMatchObject({ date: '2026-11-01', current: true });
    expect(charger.listings[0]!.hasProblems).toBe(false);
    // The fixture's counts, plus only the new counters.
    expect(m.stats).toEqual({ products: 2, listings: 4, liveListings: 1, liveAfterReport: 1, marketplaces: 2, reports: 4, sellers: 2, checkedProducts: 1, fixedListings: 1 });
    // Nobody is named for selling something that passed.
    expect(m.byId.seller.get('ebay-uk/example-lamps-uk')!.listings.map((l) => l.id)).not.toContain('ebay-uk/987654321098');
    expect(m.byId.marketplace.get('ebay-uk')!.listings.map((l) => l.id)).not.toContain('ebay-uk/987654321098');
    expect(m.byId.marketplace.get('ebay-uk')!.reports.map((r) => r.id)).not.toContain('2026-11-05-chk1');
  });

  it('show a reported listing as fixed, keeping its history', async () => {
    const m = buildModel(await withChecks(), { showDrafts: false, today: TODAY });
    const l = m.byId.listing.get('amazon-uk/B0TEST0001')!;
    expect(l.fixedSince).toBe('2026-11-27');
    expect(l.hasProblems).toBe(true);
    expect(l.problemReports.map((r) => r.id)).toEqual(['2026-10-01-test1']);
    expect(l.metrics.daysOnSaleSinceReported).toBeUndefined(); // no longer "on sale after being reported"
    const lamp = l.product;
    expect(lamp.kind).toBe('problems');
    expect(lamp.hazards.map((h) => h.id)).toContain('no-earth-connection');
    expect(lamp.timeline.find((e) => e.report?.id === '2026-11-29-chk2' && e.kind === 'submitted')!.title).toBe('Checked on Amazon UK (ASIN B0TEST0001): no problems found');
    // A check older than the last problem report doesn't make it fixed.
    const d = await withChecks();
    d.reports.at(-1)!.data = checkedReport('amazon-uk/B0TEST0001', '2026-09-01');
    expect(buildModel(d, { showDrafts: false, today: TODAY }).byId.listing.get('amazon-uk/B0TEST0001')!.fixedSince).toBeUndefined();
  });

  it('count as current for a year', async () => {
    const later = buildModel(await withChecks(), { showDrafts: false, today: '2027-11-02' });
    expect(later.byId.listing.get('ebay-uk/987654321098')!.lastChecked).toMatchObject({ date: '2026-11-01', current: false });
    const within = buildModel(await withChecks(), { showDrafts: false, today: '2027-11-01' });
    expect(within.byId.listing.get('ebay-uk/987654321098')!.lastChecked!.current).toBe(true);
  });
});

describe('"checked" records in the public API and CSV', () => {
  const ctx: ApiContext = {
    generated: TODAY,
    photoUrl: (p) => `https://example.test/photos/${p.file}`,
    pageUrl: (path) => `https://example.test/${path}`,
  };

  it('are labelled, validate against the schemas, and never name the seller', async () => {
    const m = buildModel(await withChecks(), { showDrafts: false, today: TODAY });
    const api = buildApi(m, ctx);
    const charger = m.byId.product.get('example-usb-charger')!;
    const product = apiSchemas.product.parse(api.product(charger)).product;
    expect(product).toMatchObject({ kind: 'checked', last_checked_no_problems: { date: '2026-11-01', current: true }, hazards: [], sellers: [] });
    expect(product.listings[0]).toMatchObject({ has_problems: false, seller: null, fixed_since: null });
    expect(product.reports[0]).toMatchObject({ no_problems_found: true, findings: [] });
    expect(product.reports[0]!.passed).toHaveLength(3);

    const index = apiSchemas['listing-index'].parse(api['listing-index']()).listings;
    expect(index['ebay-uk:987654321098']).toMatchObject({ has_problems: false, hazards: [] });
    expect(apiSchemas.listings.parse(api.listings()).listings.find((l) => l.id === 'amazon-uk/B0TEST0001')).toMatchObject({ has_problems: true, fixed_since: '2026-11-27' });

    const [header, ...rows] = buildCsv(m, ctx).trimEnd().split('\r\n');
    const cols = header!.split(',');
    const row = rows.map((r) => r.split(',')).find((r) => r[cols.indexOf('listing_id')] === '987654321098')!;
    expect(row[cols.indexOf('has_problems')]).toBe('false');
    expect(row[cols.indexOf('seller_id')]).toBe('');
    expect(row[cols.indexOf('last_checked_no_problems')]).toBe('2026-11-01');
  });
});
