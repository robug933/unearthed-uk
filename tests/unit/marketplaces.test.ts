import { describe, expect, it } from 'vitest';
import { parseListingUrl, type MarketplaceRules } from '../../src/lib/marketplaces.ts';
import { parsedFixture, SEED } from './helpers.ts';

const rules: MarketplaceRules[] = (await parsedFixture(SEED)).marketplaces;

const ok = (url: string, marketplace: string, id: string, canonical?: string) => {
  const r = parseListingUrl(url, rules);
  expect(r, url).toMatchObject({ ok: true, marketplace, id });
  if (canonical && r.ok) expect(r.canonicalUrl).toBe(canonical);
};

describe('listing URL parser', () => {
  it('reads Amazon UK ASINs from every common URL shape', () => {
    const c = 'https://www.amazon.co.uk/dp/B0ABCDEFGH';
    ok('https://www.amazon.co.uk/dp/B0ABCDEFGH', 'amazon-uk', 'B0ABCDEFGH', c);
    ok('https://www.amazon.co.uk/Metal-Desk-Lamp-Black/dp/B0ABCDEFGH/ref=sr_1_3?keywords=lamp&qid=1', 'amazon-uk', 'B0ABCDEFGH', c);
    ok('https://www.amazon.co.uk/gp/product/B0ABCDEFGH?th=1&psc=1', 'amazon-uk', 'B0ABCDEFGH', c);
    ok('https://amazon.co.uk/gp/aw/d/B0ABCDEFGH', 'amazon-uk', 'B0ABCDEFGH', c);
    ok('https://www.amazon.co.uk/dp/b0abcdefgh', 'amazon-uk', 'B0ABCDEFGH', c);
    ok('https://smile.amazon.co.uk/dp/B0ABCDEFGH#reviews', 'amazon-uk', 'B0ABCDEFGH', c);
  });

  it('reads eBay item numbers from paths and query strings', () => {
    const c = 'https://www.ebay.co.uk/itm/123456789012';
    ok('https://www.ebay.co.uk/itm/123456789012', 'ebay-uk', '123456789012', c);
    ok('https://www.ebay.co.uk/itm/Metal-lamp-UK-plug/123456789012?hash=item1cbe', 'ebay-uk', '123456789012', c);
    ok('https://cgi.ebay.co.uk/ws/eBayISAPI.dll?ViewItem&item=123456789012', 'ebay-uk', '123456789012', c);
    ok('https://m.ebay.co.uk/itm/123456789012', 'ebay-uk', '123456789012', c);
  });

  it('reads other marketplaces and drops tracking parameters', () => {
    ok('https://www.temu.com/uk/metal-lamp-g-601099512345678.html?refer_page_name=x', 'temu', '601099512345678', 'https://www.temu.com/uk/metal-lamp-g-601099512345678.html');
    ok('https://www.temu.com/goods.html?goods_id=601099512345678&x=1', 'temu', '601099512345678');
    ok('https://www.aliexpress.com/item/1005006123456789.html?spm=a2g0o', 'aliexpress', '1005006123456789', 'https://www.aliexpress.com/item/1005006123456789.html');
    ok('https://uk.aliexpress.com/item/1005006123456789.html', 'aliexpress', '1005006123456789');
    ok('https://shop.tiktok.com/view/product/1729384756123456789?region=GB', 'tiktok-shop', '1729384756123456789');
    ok('https://www.onbuy.com/gb/p/metal-desk-lamp~p12345678/', 'onbuy', 'p12345678');
    ok('https://www.manomano.co.uk/p/metal-lamp-black-12345678', 'manomano', '12345678');
    ok('https://www.fruugo.co.uk/metal-lamp/p-123456789-234567890', 'fruugo', '123456789-234567890');
    ok('https://www.etsy.com/uk/listing/1234567890/handmade-lamp?ref=x', 'etsy', '1234567890', 'https://www.etsy.com/uk/listing/1234567890');
    ok('https://www.shein.co.uk/Metal-Lamp-p-12345678.html', 'shein', '12345678');
    ok('https://www.shein.co.uk/Metal-Lamp-p-12345678-cat-1234.html?src=x', 'shein', '12345678');
    ok('https://www.wish.com/product/5f1a2b3c4d5e6f7a8b9c0d1e', 'wish', '5f1a2b3c4d5e6f7a8b9c0d1e');
    ok('https://www.diy.com/departments/metal-lamp/1234567890123_BQ.prd', 'bandq-marketplace', '1234567890123');
    ok('https://www.debenhams.com/product/metal-lamp_M0123456789', 'debenhams', 'm0123456789');
  });

  it('explains share links, unknown sites and missing IDs', () => {
    expect(parseListingUrl('https://amzn.eu/d/abc123', rules)).toMatchObject({ ok: false, reason: 'short-link', marketplace: 'amazon-uk' });
    expect(parseListingUrl('https://a.aliexpress.com/_mKabc', rules)).toMatchObject({ ok: false, reason: 'short-link', marketplace: 'aliexpress' });
    expect(parseListingUrl('https://www.amazon.com/dp/B0ABCDEFGH', rules)).toMatchObject({ ok: false, reason: 'unknown-marketplace' });
    expect(parseListingUrl('https://www.amazon.co.uk/s?k=lamp', rules)).toMatchObject({ ok: false, reason: 'no-id', marketplace: 'amazon-uk' });
    expect(parseListingUrl('not a url', rules)).toMatchObject({ ok: false, reason: 'invalid-url' });
    expect(parseListingUrl('ftp://www.amazon.co.uk/dp/B0ABCDEFGH', rules)).toMatchObject({ ok: false, reason: 'invalid-url' });
  });

  it('does not match look-alike domains', () => {
    expect(parseListingUrl('https://notamazon.co.uk/dp/B0ABCDEFGH', rules)).toMatchObject({ ok: false, reason: 'unknown-marketplace' });
    expect(parseListingUrl('https://amazon.co.uk.evil.example/dp/B0ABCDEFGH', rules)).toMatchObject({ ok: false, reason: 'unknown-marketplace' });
  });

  it('has a parser for every seed marketplace', () => {
    expect(rules.length).toBe(14); // with the test shop
    for (const m of rules) expect(m.data.listing_id.url_patterns.length).toBeGreaterThan(0);
  });
});
