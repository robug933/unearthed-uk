import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkListingStatus, lookUpListing, type LookupContext } from '../../scripts/lib/marketplaces/index.ts';
import { validateData } from '../../scripts/lib/validate-data.ts';
import { parseListingUrl, type MarketplaceRules } from '../../src/lib/marketplaces.ts';
import { TEST_LISTINGS, TEST_SELLERS } from '../../src/lib/test-shop.ts';
import data from '../../worker/src/generated/data.json' with { type: 'json' };
import { fixtureWithOverlay } from './helpers.ts';

const RULES = data.marketplaces as MarketplaceRules[];

/** Pages shaped like the built ones (src/pages/test-products/): the adapter reads the embedded JSON. */
function page(id: string): string | undefined {
  const l = TEST_LISTINGS.find((t) => t.id === id);
  if (!l) return undefined;
  const d = l.details ?? {};
  if (l.page === 'unreadable') return '<html><body><p>Not a real shop.</p></body></html>';
  if (l.page === 'blocked') return '<html><head><title>Checking your browser</title></head><body>are you a robot?</body></html>';
  if (l.page === 'ended') return '<html><head><title>Listing ended | Unearthed test shop</title></head><body>This item is no longer available.</body></html>';
  const availability = l.inStock ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock';
  return `<html><head><title>${d.title} | Unearthed test shop</title>
    <script type="application/ld+json">${JSON.stringify({ '@type': 'Product', name: d.title, offers: { price: d.priceGbp, priceCurrency: 'GBP', availability } })}</script>
    <script type="application/json" id="test-listing">${JSON.stringify(d)}</script></head><body></body></html>`;
}

const ctx: LookupContext = {
  caller: 'cli',
  fetchPage: async (url) => {
    const p = new URL(url).pathname;
    const seller = p.match(/^\/test-products\/sellers\/(.+)\.json$/)?.[1];
    if (seller) return TEST_SELLERS[seller] ? { ok: true, status: 200, html: JSON.stringify(TEST_SELLERS[seller]) } : { ok: true, status: 404, html: '' };
    const html = page(p.split('/')[2]!);
    return html ? { ok: true, status: 200, html } : { ok: true, status: 404, html: 'Not found' };
  },
};

async function look(id: string) {
  const r = parseListingUrl(`https://unearthed.org.uk/test-products/${id}?utm_source=x`, RULES);
  if (!r.ok) throw new Error(r.message);
  expect(r).toMatchObject({ marketplace: 'unearthed-test', id, canonicalUrl: `https://unearthed.org.uk/test-products/${id}/` });
  return { lookup: await lookUpListing(r.canonicalUrl, r.marketplace, r.id, ctx), check: await checkListingStatus(r.canonicalUrl, r.marketplace, r.id, ctx) };
}

describe('the test shop', () => {
  it('reads every detail, and the seller’s business details', async () => {
    const { lookup, check } = await look('ok-001');
    expect(lookup).toEqual({ ok: true, details: TEST_LISTINGS[0]!.details, seller: TEST_SELLERS['test-seller-1'] });
    expect(check).toEqual({ status: 'live', priceGbp: 24.99 });
  });

  it('gives each other page its own outcome', async () => {
    expect(await look('bad-001')).toMatchObject({ lookup: { ok: false, reason: 'empty' }, check: { skip: expect.any(String) } });
    expect(await look('sparse-001')).toEqual({ lookup: { ok: true, details: { title: '65W USB-C Fast Charger UK Plug', priceGbp: 7.99 } }, check: { status: 'live', priceGbp: 7.99 } });
    expect((await look('out-of-stock-001')).check).toEqual({ status: 'unavailable' });
    expect((await look('ended-001')).check).toEqual({ status: 'removed' });
    expect(await look('blocked-001')).toMatchObject({ lookup: { ok: false, reason: 'blocked' }, check: { skip: expect.any(String) } });
    expect(await look('gone-001')).toMatchObject({ lookup: { ok: false, reason: 'not-found' }, check: { status: 'removed' } });
  });

  it('only takes test shop links from its own pages', () => {
    expect(parseListingUrl('https://unearthed.org.uk/test-products/sellers/test-seller-1.json', RULES)).toMatchObject({ ok: false, reason: 'no-id' });
    expect(parseListingUrl('https://unearthed.org.uk/products/example/', RULES)).toMatchObject({ ok: false, reason: 'no-id' });
  });

  it('can’t be merged: the validator refuses its listings and sellers', async () => {
    const dir = fixtureWithOverlay();
    try {
      fs.copyFileSync('data/marketplaces/unearthed-test.yaml', path.join(dir, 'marketplaces/unearthed-test.yaml'));
      fs.mkdirSync(path.join(dir, 'listings/unearthed-test'));
      fs.writeFileSync(
        path.join(dir, 'listings/unearthed-test/ok-001.yaml'),
        'product: example-metal-desk-lamp\nurl: https://unearthed.org.uk/test-products/ok-001/\ntitle_as_listed: Test lamp\n',
      );
      const r = await validateData(dir, { checkPhotos: false });
      const errors = r.issues.filter((i) => i.level === 'error');
      expect(errors).toEqual([expect.objectContaining({ file: expect.stringContaining('unearthed-test/ok-001.yaml'), message: expect.stringContaining('test shop') })]);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
