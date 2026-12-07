import { describe, expect, it } from 'vitest';
import { parse as parseYaml } from 'yaml';
import { workerData } from '../../scripts/lib/worker-data.ts';
import { SEED } from './helpers.ts';
import { appendCheck, checkListing, classifyListingPage, dueForCheck, nextCheck, wantArchive, CHECKER } from '../../scripts/lib/listing-check.ts';

const AMAZON = `<html><head><title>Lamp : Amazon.co.uk: Lighting</title></head><body>
<span id="productTitle" class="a-size-large">Vintage Industrial Lamp, E27, T1004</span>
<span class="a-price"><span class="a-offscreen">£24.99</span></span>
</body></html>`;

describe('classifyListingPage', () => {
  it('reads a live listing and its price', () => {
    expect(classifyListingPage(200, AMAZON, 'amazon-uk')).toEqual({ status: 'live', priceGbp: 24.99 });
  });
  it('treats 404 and 410 as removed', () => {
    expect(classifyListingPage(404, '<html>Sorry! We couldn’t find that page</html>', 'amazon-uk')).toEqual({ status: 'removed' });
    expect(classifyListingPage(410, '', 'ebay-uk')).toEqual({ status: 'removed' });
  });
  it('spots "currently unavailable" and ended listings', () => {
    const unavailable = AMAZON.replace(/<\/body>/i, '<div id="availability"><span class="a-color-price">Currently unavailable.</span></div></body>');
    expect(classifyListingPage(200, unavailable, 'amazon-uk')).toEqual({ status: 'unavailable' });
    expect(classifyListingPage(200, '<h1>Lamp</h1><p>This listing was ended by the seller.</p>', 'ebay-uk')).toEqual({ status: 'removed' });
  });
  it('skips captchas, errors and pages it can’t read, never calling them removed', () => {
    expect(classifyListingPage(503, '<form action="/errors/validateCaptcha">', 'amazon-uk')).toHaveProperty('skip');
    expect(classifyListingPage(500, '<html></html>', 'amazon-uk')).toHaveProperty('skip');
    expect(classifyListingPage(200, '<html><body>nothing here</body></html>', 'amazon-uk')).toHaveProperty('skip');
  });
});

describe('when to record', () => {
  const live = (date: string, price?: number, archive?: string) => ({ date, status: 'live' as const, ...(price && { price_gbp: price }), ...(archive && { archive_url: archive }) });
  it('records the first check, changes, and otherwise weekly', () => {
    expect(nextCheck([], { status: 'live', priceGbp: 10 }, '2026-12-10')).toMatchObject({ changed: true, check: { date: '2026-12-10', status: 'live', price_gbp: 10, by: CHECKER } });
    expect(nextCheck([live('2026-12-08', 10)], { status: 'live', priceGbp: 10 }, '2026-12-10')).toBeNull();
    expect(nextCheck([live('2026-12-08', 10)], { status: 'live', priceGbp: 12 }, '2026-12-10')).toMatchObject({ changed: true });
    expect(nextCheck([live('2026-12-08', 10)], { status: 'unavailable' }, '2026-12-10')).toMatchObject({ changed: true });
    expect(nextCheck([live('2026-12-03', 10)], { status: 'live', priceGbp: 10 }, '2026-12-10')).toMatchObject({ changed: false });
    expect(nextCheck([live('2026-12-10', 10)], { status: 'removed' }, '2026-12-10')).toBeNull();
  });
  it('looks at removed listings monthly, others daily', () => {
    expect(dueForCheck([live('2026-12-09')], '2026-12-10')).toBe(true);
    expect(dueForCheck([live('2026-12-10')], '2026-12-10')).toBe(false);
    expect(dueForCheck([{ date: '2026-12-01', status: 'removed' }], '2026-12-10')).toBe(false);
    expect(dueForCheck([{ date: '2026-11-01', status: 'removed' }], '2026-12-10')).toBe(true);
  });
  it('archives on change, or monthly while live, never a removed page', () => {
    const weekly = { check: { date: '2026-12-10', status: 'live' as const }, changed: false };
    expect(wantArchive([live('2026-12-01', 10, 'https://web.archive.org/web/20261201000000/x')], weekly, '2026-12-10')).toBe(false);
    expect(wantArchive([live('2026-11-01', 10, 'https://web.archive.org/web/20261101000000/x')], weekly, '2026-12-10')).toBe(true);
    expect(wantArchive([], { check: { date: '2026-12-10', status: 'unavailable' }, changed: true }, '2026-12-10')).toBe(true);
    expect(wantArchive([], { check: { date: '2026-12-10', status: 'removed' }, changed: true }, '2026-12-10')).toBe(false);
  });
});

describe('appendCheck', () => {
  it('adds a block-style entry and keeps comments', () => {
    const yaml = '# keep me\nproduct: lamp\nurl: https://www.amazon.co.uk/dp/B0TEST0001\nchecks:\n  - date: 2026-12-01\n    status: live\n';
    const out = appendCheck(yaml, { date: '2026-12-10', status: 'unavailable', by: CHECKER });
    expect(out).toContain('# keep me');
    expect(out).toContain('  - date: 2026-12-10\n    status: unavailable\n    by: unearthed-checker\n');
    expect(parseYaml(out).checks).toHaveLength(2);
  });
  it('creates checks: when there are none', () => {
    const out = appendCheck('product: lamp\n', { date: '2026-12-10', status: 'live', price_gbp: 9.99, by: CHECKER });
    expect(parseYaml(out).checks).toEqual([{ date: '2026-12-10', status: 'live', price_gbp: 9.99, by: CHECKER }]);
  });
});

describe('checkListing', () => {
  const { marketplaces } = workerData(SEED);
  const yaml = 'product: lamp\nurl: https://www.amazon.co.uk/dp/B0TEST0001\nchecks:\n  - date: 2026-12-01\n    status: live\n';
  it('fetches, records and archives a change', async () => {
    const r = await checkListing('amazon-uk/B0TEST0001', yaml, '2026-12-10', {
      marketplaces,
      fetchPage: async () => ({ ok: true, status: 404, html: '' }),
      archive: async () => 'https://web.archive.org/web/20261210000000/x',
    });
    // Removed pages aren't archived.
    expect(r).toMatchObject({ outcome: 'recorded', summary: 'removed (changed)' });
    expect(parseYaml(r.newText!).checks.at(-1)).toEqual({ date: '2026-12-10', status: 'removed', by: CHECKER });
  });
  it('skips what it can’t read, and drafts', async () => {
    expect(await checkListing('amazon-uk/B0TEST0001', yaml, '2026-12-10', { marketplaces, fetchPage: async () => ({ ok: false, message: 'timeout' }) })).toMatchObject({ outcome: 'skipped', summary: 'timeout' });
    expect(await checkListing('amazon-uk/B0TEST0001', `draft: true\n${yaml}`, '2026-12-10', { marketplaces })).toMatchObject({ outcome: 'not-due' });
  });
  it('only fetches https addresses on the listing’s own marketplace', async () => {
    const fetched: string[] = [];
    const deps = { marketplaces, fetchPage: async (url: string) => (fetched.push(url), { ok: true as const, status: 404, html: '' }) };
    for (const url of [
      'http://www.amazon.co.uk/dp/B0TEST0001',
      'https://www.ebay.co.uk/itm/123456789012',
      'https://evil.example/www.amazon.co.uk/dp/B0TEST0001',
      'https://www.amazon.co.uk.evil.example/dp/B0TEST0001',
      'https://user:pw@www.amazon.co.uk/dp/B0TEST0001',
      'file:///etc/passwd',
      'not a url',
    ]) {
      const r = await checkListing('amazon-uk/B0TEST0001', yaml.replace(/url: .*/, `url: ${url}`), '2026-12-10', deps);
      expect(r, url).toMatchObject({ outcome: 'skipped', summary: expect.stringMatching(/not fetched/) });
    }
    expect(fetched).toEqual([]);
    // Its own domain is fine.
    expect((await checkListing('amazon-uk/B0TEST0001', yaml, '2026-12-10', deps)).outcome).toBe('recorded');
    expect(fetched).toEqual(['https://www.amazon.co.uk/dp/B0TEST0001']);
  });
});
