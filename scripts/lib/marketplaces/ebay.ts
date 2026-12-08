/**
 * eBay UK. With API keys (EBAY_CLIENT_ID and EBAY_CLIENT_SECRET), listings are read through eBay's
 * official Browse API instead of the page: no scraping, no captchas, and a business seller's legal
 * details come with the listing. Without keys, the page is read like any other.
 *
 * - The key is an application token from the client-credentials grant, kept until shortly before
 *   it expires (two hours).
 * - Listing IDs in links are eBay's "legacy" item numbers: GET /item/get_item_by_legacy_id. A
 *   listing with variations (sizes, colours) answers error 11006, and is read as its item group.
 * - Error 11001 (or 404): no such listing, or it has ended.
 * - Only a business seller's published legal details are kept (name, address, VAT, registration
 *   and WEEE numbers), never a contact name, email address or phone number.
 */
import type { CheckStatus } from '../../../src/lib/schema.ts';
import { defined, type ListingDetails, type SellerDetails } from '../listing-page.ts';
import { failureOfStatus, measured, outcomeOfError, outcomeOfStatus } from './measure.ts';
import type { ApiListing, LookupContext, MarketplaceAdapter } from './types.ts';

const API = 'https://api.ebay.com';
const SCOPE = 'https://api.ebay.com/oauth/api_scope';
const MARKETPLACE = 'EBAY_GB';
const MARKETPLACE_ID = 'ebay-uk';

// --- The Browse API's item, as far as we read it --------------------------------------------------

interface Address {
  addressLine1?: string;
  addressLine2?: string;
  city?: string;
  county?: string;
  stateOrProvince?: string;
  postalCode?: string;
  country?: string;
  countryName?: string;
}
export interface EbayItem {
  title?: string;
  price?: { value?: string; currency?: string };
  brand?: string;
  mpn?: string;
  gtin?: string;
  manufacturer?: { companyName?: string };
  localizedAspects?: { name?: string; value?: string }[];
  itemEndDate?: string;
  estimatedAvailabilities?: { estimatedAvailabilityStatus?: string }[];
  seller?: {
    username?: string;
    sellerAccountType?: string;
    sellerLegalInfo?: {
      name?: string;
      registrationNumber?: string;
      weeeNumber?: string;
      vatDetails?: { vatId?: string; issuingCountry?: string }[];
      sellerProvidedLegalAddress?: Address;
    };
  };
}

const text = (s: unknown) => (typeof s === 'string' && s.trim() ? s.trim().replace(/\s+/g, ' ') : undefined);

/** Pure: what we keep from one item. */
export function readItem(item: EbayItem, now = Date.now()): { status: CheckStatus; details: ListingDetails; seller?: SellerDetails } {
  const aspect = (name: RegExp) => text(item.localizedAspects?.find((a) => name.test(a.name ?? ''))?.value);
  const price = item.price?.currency === 'GBP' ? Number(item.price.value) : NaN;
  const gtin = text(item.gtin) ?? aspect(/^(EAN|GTIN|UPC)$/i);
  const details: ListingDetails = defined({
    title: text(item.title),
    priceGbp: Number.isFinite(price) && price > 0 ? price : undefined,
    sellerName: text(item.seller?.username),
    sellerId: text(item.seller?.username),
    soldBy: 'third-party' as const, // eBay doesn't sell on its own site
    fulfilledBy: 'seller' as const,
    brand: text(item.brand) ?? aspect(/^Brand$/i),
    manufacturer: text(item.manufacturer?.companyName),
    modelNumber: text(item.mpn) ?? aspect(/^(MPN|Model)$/i),
    ean: gtin && /^\d{8,14}$/.test(gtin) ? gtin : undefined,
  });

  const legal = item.seller?.sellerAccountType === 'INDIVIDUAL' ? undefined : item.seller?.sellerLegalInfo;
  const a = legal?.sellerProvidedLegalAddress;
  const address = a && [a.addressLine1, a.addressLine2, a.city, a.county, a.stateOrProvince, a.postalCode, a.countryName ?? a.country].map(text).filter(Boolean).join(', ');
  const vat = legal?.vatDetails?.map((v) => text(v.vatId) && `${text(v.vatId)}${text(v.issuingCountry) ? ` (${text(v.issuingCountry)})` : ''}`).filter(Boolean).join(', ');
  const seller: SellerDetails = defined({
    businessName: text(legal?.name),
    businessAddress: address || undefined,
    businessType: item.seller?.sellerAccountType === 'BUSINESS' ? 'Business seller' : undefined,
    vatNumber: vat || undefined,
    tradeRegisterNumber: text(legal?.registrationNumber),
    weeeNumber: text(legal?.weeeNumber),
  });

  const ended = item.itemEndDate && Date.parse(item.itemEndDate) <= now;
  const stock = (item.estimatedAvailabilities ?? []).map((e) => e.estimatedAvailabilityStatus);
  const status: CheckStatus = ended ? 'removed' : stock.length && stock.every((s) => s === 'OUT_OF_STOCK') ? 'unavailable' : 'live';
  return { status, details, ...(Object.keys(seller).length && { seller }) };
}

// --- Talking to eBay ----------------------------------------------------------------------------

let token: { value: string; until: number; key: string } | null = null;

/** For tests. */
export const forgetEbayToken = () => {
  token = null;
};

async function appToken(ctx: LookupContext): Promise<string | { error: ApiListing & { ok: false } }> {
  const keys = ctx.credentials!.ebay!;
  const key = keys.clientId;
  if (token && token.key === key && token.until > Date.now()) return token.value;
  const doFetch = ctx.fetch ?? fetch;
  try {
    const res = await measured(
      ctx,
      { marketplace: MARKETPLACE_ID, what: 'token', via: 'api' },
      () =>
        doFetch(`${API}/identity/v1/oauth2/token`, {
          method: 'POST',
          headers: { Authorization: `Basic ${btoa(`${keys.clientId}:${keys.clientSecret}`)}`, 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ grant_type: 'client_credentials', scope: SCOPE }).toString(),
          signal: AbortSignal.timeout(ctx.timeoutMs ?? 10_000),
        }),
      (r) => ({ outcome: outcomeOfStatus(r.status), httpStatus: r.status }),
    );
    const body = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number };
    if (!res.ok || !body.access_token) return { error: { ok: false, outcome: failureOfStatus(res.status), httpStatus: res.status, message: `eBay refused our API key (HTTP ${res.status})` } };
    // Renew five minutes early.
    token = { value: body.access_token, until: Date.now() + Math.max(60, (body.expires_in ?? 7200) - 300) * 1000, key };
    return token.value;
  } catch (e) {
    return { error: { ok: false, outcome: outcomeOfError(e), message: `couldn’t reach eBay: ${(e as Error).message}` } };
  }
}

async function browse(path: string, ctx: LookupContext): Promise<{ status: number; body: Record<string, unknown> } | { error: ApiListing & { ok: false } }> {
  const t = await appToken(ctx);
  if (typeof t !== 'string') return t;
  const doFetch = ctx.fetch ?? fetch;
  try {
    const res = await doFetch(`${API}/buy/browse/v1${path}`, {
      headers: { Authorization: `Bearer ${t}`, 'X-EBAY-C-MARKETPLACE-ID': MARKETPLACE, Accept: 'application/json' },
      signal: AbortSignal.timeout(ctx.timeoutMs ?? 10_000),
    });
    if (res.status === 401) forgetEbayToken();
    return { status: res.status, body: (await res.json().catch(() => ({}))) as Record<string, unknown> };
  } catch (e) {
    return { error: { ok: false, outcome: outcomeOfError(e), message: `couldn’t reach eBay: ${(e as Error).message}` } };
  }
}

const errorIds = (body: Record<string, unknown>) => ((body.errors as { errorId?: number }[] | undefined) ?? []).map((e) => e.errorId);

/** One listing by its item number, through the Browse API. Never throws. */
async function getListing(listingId: string, ctx: LookupContext): Promise<ApiListing> {
  let judged: ApiListing | undefined;
  return measured(
    ctx,
    { marketplace: MARKETPLACE_ID, what: 'listing', via: 'api' },
    async () => {
      let r = await browse(`/item/get_item_by_legacy_id?legacy_item_id=${encodeURIComponent(listingId)}`, ctx);
      // A listing with variations: read its item group, and take the first variation's details.
      if (!('error' in r) && r.status >= 400 && errorIds(r.body).includes(11006)) {
        r = await browse(`/item/get_items_by_item_group?item_group_id=${encodeURIComponent(listingId)}`, ctx);
        if (!('error' in r) && r.status < 400) {
          const items = (r.body.items as EbayItem[] | undefined) ?? [];
          if (!items.length) return (judged = { ok: false, outcome: 'not-found', httpStatus: r.status, message: 'eBay has no listing with that number, or it has ended' });
          const first = readItem(items[0]!);
          const statuses = items.map((i) => readItem(i).status);
          const status: CheckStatus = statuses.includes('live') ? 'live' : statuses.includes('unavailable') ? 'unavailable' : 'removed';
          return (judged = { ok: true, ...first, status });
        }
      }
      if ('error' in r) return (judged = r.error);
      if (r.status === 404 || errorIds(r.body).includes(11001)) return (judged = { ok: false, outcome: 'not-found', httpStatus: r.status, message: 'eBay has no listing with that number, or it has ended' });
      if (r.status >= 400) return (judged = { ok: false, outcome: failureOfStatus(r.status), httpStatus: r.status, message: `eBay’s API answered HTTP ${r.status}` });
      const item = readItem(r.body as EbayItem);
      if (!item.details.title) return (judged = { ok: false, outcome: 'unreadable', httpStatus: r.status, message: 'eBay’s answer had no title' });
      return (judged = { ok: true, ...item });
    },
    (res) => (res.ok ? { outcome: 'ok', httpStatus: 200 } : { outcome: res.outcome, httpStatus: res.httpStatus }),
  ).catch(() => judged ?? { ok: false, outcome: 'failed', message: 'eBay’s API failed' });
}

export const ebayUk: MarketplaceAdapter = {
  titleSuffix: /\s*[:|–-]\s*eBay\b.*$/i,
  removed: [/This listing (?:was|has) ended/i],
  api: {
    enabled: (ctx) => !!(ctx.credentials?.ebay?.clientId && ctx.credentials.ebay.clientSecret),
    getListing,
  },
};
