/**
 * Reading listings, for every marketplace: the one place that knows which adapter a marketplace
 * has, and where every request to a marketplace (or the Wayback Machine) is made, timed and
 * recorded.
 *
 * - `lookUpListing`: details for the online form and `npm run new:report` (official API first,
 *   where there is one, then the page; then the seller's profile page, where there is one).
 * - `checkListingStatus`: is it still on sale, and at what price (the daily check).
 * - `extractListingDetails`, `classifyListingPage`, `looksBlocked`: pure readers of a page.
 *
 * To add a marketplace, see README.md in this folder.
 */
import type { CheckStatus } from '../../../src/lib/schema.ts';
import { defined, fetchPage, gbp, type FetchResult, type ListingDetails, type SellerDetails } from '../listing-page.ts';
import { amazonUk } from './amazon.ts';
import { ebayUk } from './ebay.ts';
import { fromJsonLd, GENERIC, meta, pageTitle } from './generic.ts';
import { unearthedTest } from './unearthed-test.ts';
import { measured, outcomeOfMessage, outcomeOfStatus } from './measure.ts';
import type { LookupContext, LookupOutcome, MarketplaceAdapter } from './types.ts';

export type { LookupContext, LookupEvent, LookupOutcome, MarketplaceAdapter } from './types.ts';
export { LOOKUP_OUTCOMES } from './types.ts';

/** The page's <title> ends with the marketplace's name after a separator: "Lamp | eBay". */
const nameAfter = (name: string) => new RegExp(`\\s*[:|–-]\\s*${name}\\b.*$`, 'i');

/** By marketplace ID (data/marketplaces/<id>.yaml). Marketplaces not listed use the generic readers. */
export const ADAPTERS: Record<string, MarketplaceAdapter> = {
  'amazon-uk': amazonUk,
  'ebay-uk': ebayUk,
  etsy: { titleSuffix: nameAfter('Etsy(?: UK)?') },
  fruugo: { titleSuffix: nameAfter('Fruugo(?: UK)?') },
  manomano: { titleSuffix: nameAfter('ManoMano') },
  onbuy: { titleSuffix: nameAfter('OnBuy\\.com') },
  temu: { titleSuffix: nameAfter('Temu(?: UK)?') },
  'unearthed-test': unearthedTest,
};

export const adapterFor = (marketplace: string): MarketplaceAdapter => ADAPTERS[marketplace] ?? {};

const DEFAULT_TIMEOUT = 10_000;

// --- Reading a page (pure) ------------------------------------------------------------------------

export function extractListingDetails(html: string, marketplace: string): ListingDetails {
  const adapter = adapterFor(marketplace);
  const specific = adapter.readListingPage?.(html) ?? {};
  const ld = fromJsonLd(html);
  const title = specific.title ?? ld.title ?? meta(html, 'og:title') ?? pageTitle(html, adapter.titleSuffix);
  const details: ListingDetails = { ...ld, ...defined(specific), ...(title && { title }) };
  details.priceGbp ??= gbp(meta(html, 'product:price:amount'));
  return defined(details);
}

/** A captcha or bot check instead of the page. Without a marketplace, any site's signs count. */
export function looksBlocked(html: string, marketplace?: string): boolean {
  const rules = marketplace ? [GENERIC, adapterFor(marketplace)] : [GENERIC, ...Object.values(ADAPTERS)];
  return rules.some((r) => r.blocked?.some((re) => re.test(html)));
}

export type PageCheck = { status: CheckStatus; priceGbp?: number } | { skip: string };

/** What a fetched listing page says. Pages we can't read are skipped, never called removed. */
export function classifyListingPage(httpStatus: number, html: string, marketplace: string): PageCheck {
  const adapter = adapterFor(marketplace);
  const any = (list: 'removed' | 'unavailable') => [...GENERIC[list], ...(adapter[list] ?? [])].some((re) => re.test(html));
  if (httpStatus === 404 || httpStatus === 410) return { status: 'removed' };
  if (looksBlocked(html, marketplace)) return { skip: 'the marketplace asked for a captcha' };
  if (httpStatus >= 400) return { skip: `the page returned HTTP ${httpStatus}` };
  if (any('removed')) return { status: 'removed' };
  if (any('unavailable')) return { status: 'unavailable' };
  const d = extractListingDetails(html, marketplace);
  if (d.title) return { status: 'live', ...(d.priceGbp !== undefined && { priceGbp: d.priceGbp }) };
  return { skip: 'couldn’t read the page' };
}

// --- Fetching, timed ----------------------------------------------------------------------------

type PageRead = (FetchResult & { ok: false }) | { ok: true; details: ListingDetails };

/** The listing page, read. */
function readListingPage(url: string, marketplace: string, ctx: LookupContext): Promise<PageRead & { outcome?: LookupOutcome; httpStatus?: number }> {
  return measured(
    ctx,
    { marketplace, what: 'listing', via: 'page' },
    async () => {
      const page = await (ctx.fetchPage ?? fetchPage)(url, ctx.timeoutMs ?? DEFAULT_TIMEOUT);
      if (!page.ok) return { ok: false as const, reason: 'network' as const, message: page.message, outcome: outcomeOfMessage(page.message) };
      const httpStatus = page.status;
      if (looksBlocked(page.html, marketplace)) return { ok: false as const, reason: 'blocked' as const, message: 'the marketplace asked for a captcha instead of showing the page', outcome: 'blocked' as const, httpStatus };
      if (httpStatus >= 400) return { ok: false as const, reason: httpStatus === 404 || httpStatus === 410 ? ('not-found' as const) : ('http' as const), message: `the page returned HTTP ${httpStatus}`, outcome: outcomeOfStatus(httpStatus), httpStatus };
      const details = extractListingDetails(page.html, marketplace);
      if (!details.title) return { ok: false as const, reason: 'empty' as const, message: 'couldn’t find the listing details on the page', outcome: 'unreadable' as const, httpStatus };
      return { ok: true as const, details, httpStatus };
    },
    (r) => ({ outcome: r.ok ? 'ok' : r.outcome!, httpStatus: r.httpStatus }),
  );
}

/** The seller's business details from their profile page, where the marketplace has one. Never throws. */
async function readSellerPage(marketplace: string, sellerId: string, ctx: LookupContext): Promise<SellerDetails | undefined> {
  const page = adapterFor(marketplace).sellerPage;
  if (!page) return undefined;
  return measured(
    ctx,
    { marketplace, what: 'seller', via: 'page' },
    async () => {
      const r = await (ctx.fetchPage ?? fetchPage)(page.url(sellerId), ctx.timeoutMs ?? DEFAULT_TIMEOUT);
      if (!r.ok) return { seller: undefined, outcome: outcomeOfMessage(r.message), httpStatus: 0 };
      if (looksBlocked(r.html, marketplace)) return { seller: undefined, outcome: 'blocked' as const, httpStatus: r.status };
      if (r.status >= 400) return { seller: undefined, outcome: outcomeOfStatus(r.status), httpStatus: r.status };
      const seller = page.read(r.html);
      return Object.keys(seller).length ? { seller, outcome: 'ok' as const, httpStatus: r.status } : { seller: undefined, outcome: 'unreadable' as const, httpStatus: r.status };
    },
    (r) => r,
  )
    .then((r) => r.seller)
    .catch(() => undefined);
}

/**
 * A listing's details and its seller's: from the marketplace's official API where it has one and
 * it's set up (falling back to the page if the API fails, but not if it says there's no such
 * listing), otherwise from the page. Never throws.
 */
export async function lookUpListing(url: string, marketplace: string, listingId: string, ctx: LookupContext): Promise<FetchResult> {
  const adapter = adapterFor(marketplace);
  if (adapter.api?.enabled(ctx)) {
    const r = await adapter.api.getListing(listingId, ctx);
    if (r.ok) return { ok: true, details: r.details, ...(r.seller && { seller: r.seller }) };
    if (r.outcome === 'not-found') return { ok: false, reason: 'not-found', message: r.message };
  }
  const page = await readListingPage(url, marketplace, ctx).catch((e: unknown) => ({ ok: false as const, reason: 'network' as const, message: String((e as Error)?.message ?? e) }));
  if (!page.ok) return { ok: false, reason: page.reason, message: page.message };
  const seller = page.details.sellerId ? await readSellerPage(marketplace, page.details.sellerId, ctx) : undefined;
  return { ok: true, details: page.details, ...(seller && { seller }) };
}

/** Is the listing still on sale, and at what price? Official API first, where set up. Never throws. */
export async function checkListingStatus(url: string, marketplace: string, listingId: string, ctx: LookupContext): Promise<PageCheck> {
  const adapter = adapterFor(marketplace);
  if (adapter.api?.enabled(ctx)) {
    const r = await adapter.api.getListing(listingId, ctx);
    if (r.ok) return { status: r.status, ...(r.details.priceGbp !== undefined && { priceGbp: r.details.priceGbp }) };
    if (r.outcome === 'not-found') return { status: 'removed' };
  }
  return measured(
    ctx,
    { marketplace, what: 'listing', via: 'page' },
    async () => {
      const page = await (ctx.fetchPage ?? fetchPage)(url, ctx.timeoutMs ?? DEFAULT_TIMEOUT);
      if (!page.ok) return { found: { skip: page.message } as PageCheck, outcome: outcomeOfMessage(page.message), httpStatus: 0 };
      const found = classifyListingPage(page.status, page.html, marketplace);
      const outcome: LookupOutcome =
        'skip' in found ? (looksBlocked(page.html, marketplace) ? 'blocked' : page.status >= 400 ? outcomeOfStatus(page.status) : 'unreadable') : page.status === 404 || page.status === 410 ? 'not-found' : 'ok';
      return { found, outcome, httpStatus: page.status };
    },
    (r) => r,
  )
    .then((r) => r.found)
    .catch((e: unknown) => ({ skip: String((e as Error)?.message ?? e) }));
}

/** A Wayback Machine snapshot, timed like any other request. */
export async function archiveTimed(url: string, marketplace: string, ctx: LookupContext, archive: (url: string) => Promise<string | undefined>): Promise<string | undefined> {
  return measured(ctx, { marketplace, what: 'archive', via: 'wayback' }, () => archive(url).catch(() => undefined), (r) => ({ outcome: r ? 'ok' : 'failed' }));
}

/** API keys from environment variables (scripts on your own computer; the Worker has its own). */
export function credentialsFromEnv(env: Record<string, string | undefined>): LookupContext['credentials'] {
  return env.EBAY_CLIENT_ID && env.EBAY_CLIENT_SECRET ? { ebay: { clientId: env.EBAY_CLIENT_ID, clientSecret: env.EBAY_CLIENT_SECRET } } : {};
}
