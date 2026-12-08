import fs from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { forgetEbayToken, readItem, type EbayItem } from '../../scripts/lib/marketplaces/ebay.ts';
import { ADAPTERS, checkListingStatus, credentialsFromEnv, lookUpListing, type LookupContext, type LookupEvent } from '../../scripts/lib/marketplaces/index.ts';
import { measured } from '../../scripts/lib/marketplaces/measure.ts';

const NOW = Date.parse('2026-12-08T12:00:00Z');

const BUSINESS: EbayItem = {
  title: 'Retro Desk Lamp E27, Black Metal',
  price: { value: '19.99', currency: 'GBP' },
  brand: 'Lumo',
  mpn: 'LM-200',
  gtin: '5012345678900',
  manufacturer: { companyName: 'Lumo Lighting Ltd' },
  estimatedAvailabilities: [{ estimatedAvailabilityStatus: 'IN_STOCK' }],
  seller: {
    username: 'lumo_lights',
    sellerAccountType: 'BUSINESS',
    sellerLegalInfo: {
      name: 'Lumo Trading Co., Ltd',
      registrationNumber: '12345678',
      weeeNumber: 'WEE/AB1234CD',
      vatDetails: [{ vatId: 'GB123456789', issuingCountry: 'GB' }],
      sellerProvidedLegalAddress: { addressLine1: '1 Example Road', city: 'Shenzhen', postalCode: '518000', countryName: 'China' },
      // Personal contact details: never kept.
      ...({ legalContactFirstName: 'Wei', legalContactLastName: 'Zhang', email: 'wei@example.com', phone: '+86 1234' } as object),
    },
  },
};

describe('the adapters', () => {
  it('are only for marketplaces we have', () => {
    const ids = new Set(fs.readdirSync('data/marketplaces').map((f) => f.replace(/\.yaml$/, '')));
    expect(Object.keys(ADAPTERS).filter((id) => !ids.has(id))).toEqual([]);
  });
});

describe('eBay: reading an item from the Browse API', () => {
  it('reads the listing and a business seller’s published details, never contact details', () => {
    const r = readItem(BUSINESS, NOW);
    expect(r.status).toBe('live');
    expect(r.details).toEqual({
      title: 'Retro Desk Lamp E27, Black Metal',
      priceGbp: 19.99,
      sellerName: 'lumo_lights',
      sellerId: 'lumo_lights',
      soldBy: 'third-party',
      fulfilledBy: 'seller',
      brand: 'Lumo',
      manufacturer: 'Lumo Lighting Ltd',
      modelNumber: 'LM-200',
      ean: '5012345678900',
    });
    expect(r.seller).toEqual({
      businessName: 'Lumo Trading Co., Ltd',
      businessAddress: '1 Example Road, Shenzhen, 518000, China',
      businessType: 'Business seller',
      vatNumber: 'GB123456789 (GB)',
      tradeRegisterNumber: '12345678',
      weeeNumber: 'WEE/AB1234CD',
    });
    expect(JSON.stringify(r)).not.toMatch(/Wei|Zhang|wei@example|\+86/);
  });

  it('keeps nothing about a private seller but their user name', () => {
    const r = readItem({ ...BUSINESS, seller: { ...BUSINESS.seller, sellerAccountType: 'INDIVIDUAL' } }, NOW);
    expect(r.seller).toBeUndefined();
    expect(r.details.sellerName).toBe('lumo_lights');
  });

  it('says when it can’t be bought, or has ended; ignores prices in other currencies', () => {
    expect(readItem({ ...BUSINESS, estimatedAvailabilities: [{ estimatedAvailabilityStatus: 'OUT_OF_STOCK' }] }, NOW).status).toBe('unavailable');
    expect(readItem({ ...BUSINESS, itemEndDate: '2026-12-01T00:00:00.000Z' }, NOW).status).toBe('removed');
    expect(readItem({ ...BUSINESS, itemEndDate: '2026-12-20T00:00:00.000Z' }, NOW).status).toBe('live');
    expect(readItem({ ...BUSINESS, price: { value: '25', currency: 'USD' } }, NOW).details.priceGbp).toBeUndefined();
    expect(readItem({ title: 'Lamp', localizedAspects: [{ name: 'Brand', value: 'Unbranded' }, { name: 'Model', value: 'X1' }] }, NOW).details).toMatchObject({ brand: 'Unbranded', modelNumber: 'X1' });
  });
});

/** A fake eBay: answers by path, and counts token requests. */
function fakeEbay(items: Record<string, { status: number; body: unknown }>) {
  const calls: string[] = [];
  const doFetch = (async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    calls.push(`${init?.method ?? 'GET'} ${url.pathname}${url.search}`);
    if (url.pathname === '/identity/v1/oauth2/token') {
      expect(init?.headers).toMatchObject({ Authorization: `Basic ${btoa('id:secret')}` });
      return Response.json({ access_token: 'tok', expires_in: 7200 });
    }
    expect(init?.headers).toMatchObject({ Authorization: 'Bearer tok', 'X-EBAY-C-MARKETPLACE-ID': 'EBAY_GB' });
    const key = url.searchParams.get('legacy_item_id') ?? `group:${url.searchParams.get('item_group_id')}`;
    const r = items[key] ?? { status: 404, body: { errors: [{ errorId: 11001 }] } };
    return Response.json(r.body, { status: r.status });
  }) as typeof fetch;
  return { calls, doFetch };
}

describe('looking up a listing: official API first, then the page', () => {
  let events: LookupEvent[];
  let pages: string[];
  const ctx = (doFetch: typeof fetch, extra: Partial<LookupContext> = {}): LookupContext => ({
    caller: 'lookup',
    credentials: { ebay: { clientId: 'id', clientSecret: 'secret' } },
    fetch: doFetch,
    record: (e) => events.push(e),
    fetchPage: async (url) => (pages.push(url), { ok: true, status: 200, html: '<title>Brass lamp | eBay</title>' }),
    ...extra,
  });
  const URL_ = 'https://www.ebay.co.uk/itm/123456789012';
  beforeEach(() => {
    events = [];
    pages = [];
    forgetEbayToken();
  });

  it('reads eBay through the API, reusing its token, and records both requests', async () => {
    const ebay = fakeEbay({ '123456789012': { status: 200, body: BUSINESS } });
    const r = await lookUpListing(URL_, 'ebay-uk', '123456789012', ctx(ebay.doFetch));
    expect(r).toMatchObject({ ok: true, details: { title: 'Retro Desk Lamp E27, Black Metal', modelNumber: 'LM-200' }, seller: { weeeNumber: 'WEE/AB1234CD' } });
    await lookUpListing(URL_, 'ebay-uk', '123456789012', ctx(ebay.doFetch));
    expect(ebay.calls.filter((c) => c.includes('oauth2'))).toHaveLength(1);
    expect(pages).toEqual([]);
    expect(events.map((e) => [e.what, e.via, e.outcome, e.httpStatus])).toEqual([
      ['token', 'api', 'ok', 200],
      ['listing', 'api', 'ok', 200],
      ['listing', 'api', 'ok', 200],
    ]);
    expect(events.every((e) => e.caller === 'lookup' && e.marketplace === 'ebay-uk' && e.ms >= 0)).toBe(true);
  });

  it('reads a listing with variations as its item group', async () => {
    const ebay = fakeEbay({
      '123456789012': { status: 400, body: { errors: [{ errorId: 11006 }] } },
      'group:123456789012': { status: 200, body: { items: [{ ...BUSINESS, estimatedAvailabilities: [{ estimatedAvailabilityStatus: 'OUT_OF_STOCK' }] }, BUSINESS] } },
    });
    expect(await lookUpListing(URL_, 'ebay-uk', '123456789012', ctx(ebay.doFetch))).toMatchObject({ ok: true, details: { title: 'Retro Desk Lamp E27, Black Metal' } });
    expect(await checkListingStatus(URL_, 'ebay-uk', '123456789012', ctx(ebay.doFetch))).toEqual({ status: 'live', priceGbp: 19.99 });
  });

  it('believes the API when there’s no such listing, and falls back to the page when the API fails', async () => {
    const gone = fakeEbay({});
    expect(await lookUpListing(URL_, 'ebay-uk', '123456789012', ctx(gone.doFetch))).toMatchObject({ ok: false, reason: 'not-found' });
    expect(await checkListingStatus(URL_, 'ebay-uk', '123456789012', ctx(gone.doFetch))).toEqual({ status: 'removed' });
    expect(pages).toEqual([]);

    const down = fakeEbay({ '123456789012': { status: 503, body: {} } });
    expect(await lookUpListing(URL_, 'ebay-uk', '123456789012', ctx(down.doFetch))).toEqual({ ok: true, details: { title: 'Brass lamp' } });
    expect(pages).toEqual([URL_]);
    expect(events.slice(-2).map((e) => [e.what, e.via, e.outcome, e.httpStatus])).toEqual([
      ['listing', 'api', 'http-error', 503],
      ['listing', 'page', 'ok', 200],
    ]);
  });

  it('reads the page when there are no API keys', async () => {
    const ebay = fakeEbay({ '123456789012': { status: 200, body: BUSINESS } });
    expect(await lookUpListing(URL_, 'ebay-uk', '123456789012', ctx(ebay.doFetch, { credentials: {} }))).toEqual({ ok: true, details: { title: 'Brass lamp' } });
    expect(ebay.calls).toEqual([]);
    expect(credentialsFromEnv({})).toEqual({});
    expect(credentialsFromEnv({ EBAY_CLIENT_ID: 'a', EBAY_CLIENT_SECRET: 'b' })).toEqual({ ebay: { clientId: 'a', clientSecret: 'b' } });
  });

  it('records why a page couldn’t be read', async () => {
    const page = (status: number, html: string) => ctx(fakeEbay({}).doFetch, { credentials: {}, fetchPage: async () => ({ ok: true, status, html }) });
    expect(await lookUpListing('https://www.amazon.co.uk/dp/B0TEST0001', 'amazon-uk', 'B0TEST0001', page(503, '<form action="/errors/validateCaptcha">'))).toMatchObject({ ok: false, reason: 'blocked' });
    expect(await lookUpListing('https://www.amazon.co.uk/dp/B0TEST0001', 'amazon-uk', 'B0TEST0001', page(200, '<html></html>'))).toMatchObject({ ok: false, reason: 'empty' });
    expect(await checkListingStatus('https://www.amazon.co.uk/dp/B0TEST0001', 'amazon-uk', 'B0TEST0001', page(404, ''))).toEqual({ status: 'removed' });
    const offline = ctx(fakeEbay({}).doFetch, { credentials: {}, fetchPage: async () => ({ ok: false, message: 'The operation was aborted due to timeout' }) });
    expect(await checkListingStatus('https://www.amazon.co.uk/dp/B0TEST0001', 'amazon-uk', 'B0TEST0001', offline)).toEqual({ skip: 'The operation was aborted due to timeout' });
    expect(events.map((e) => [e.marketplace, e.what, e.via, e.outcome, e.httpStatus])).toEqual([
      ['amazon-uk', 'listing', 'page', 'blocked', 503],
      ['amazon-uk', 'listing', 'page', 'unreadable', 200],
      ['amazon-uk', 'listing', 'page', 'not-found', 404],
      ['amazon-uk', 'listing', 'page', 'timeout', 0],
    ]);
  });

  it('carries on if recording fails', async () => {
    const broken: LookupContext = { caller: 'cli', record: () => { throw new Error('no dataset'); } };
    expect(await measured(broken, { marketplace: 'x', what: 'listing', via: 'page' }, async () => 42, () => ({ outcome: 'ok' }))).toBe(42);
  });
});
