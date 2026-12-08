/**
 * What a marketplace adapter can tell us, and what every lookup is given.
 *
 * An adapter holds only what's particular to one marketplace. Everything is optional: a
 * marketplace with no adapter is read with the generic readers (schema.org JSON-LD, og:title,
 * <title>). See README.md in this folder for how to add one.
 */
import type { CheckStatus } from '../../../src/lib/schema.ts';
import type { ListingDetails, PageResponse, SellerDetails } from '../listing-page.ts';

export interface PageRules {
  /** The end of the page's <title> after the product name, e.g. "| eBay". */
  titleSuffix?: RegExp;
  /** The marketplace showed a captcha or a bot check instead of the page. */
  blocked?: RegExp[];
  /** The listing is gone (ended, deleted). */
  removed?: RegExp[];
  /** The listing is there but can't be bought now. */
  unavailable?: RegExp[];
}

/** What an official API said about a listing. */
export type ApiListing =
  | { ok: true; status: CheckStatus; details: ListingDetails; seller?: SellerDetails }
  | { ok: false; outcome: Exclude<LookupOutcome, 'ok'>; httpStatus?: number; message: string };

export interface MarketplaceAdapter extends PageRules {
  /** Details from the listing page beyond the generic readers; these win where both find something. */
  readListingPage?(html: string): ListingDetails;
  /** The seller's public profile page, and how to read their business details from it. */
  sellerPage?: { url(sellerId: string): string; read(html: string): SellerDetails };
  /**
   * An official API, used instead of the page when it's set up (its keys are in the context). If
   * it fails for any reason but "no such listing", the page is tried instead.
   */
  api?: {
    enabled(ctx: LookupContext): boolean;
    getListing(listingId: string, ctx: LookupContext): Promise<ApiListing>;
  };
}

// --- Measuring ----------------------------------------------------------------------------------

export const LOOKUP_OUTCOMES = ['ok', 'blocked', 'not-found', 'http-error', 'network', 'timeout', 'unreadable', 'rate-limited', 'unauthorised', 'failed'] as const;
export type LookupOutcome = (typeof LOOKUP_OUTCOMES)[number];

/** One request to the outside world, for the success rates and timings (`npm run stats:lookups`). */
export interface LookupEvent {
  /** Who asked: the online form's lookup, the daily check, or a script on someone's computer. */
  caller: LookupContext['caller'];
  marketplace: string;
  what: 'listing' | 'seller' | 'token' | 'archive';
  via: 'page' | 'api' | 'wayback';
  outcome: LookupOutcome;
  /** 0 when there was no response. */
  httpStatus: number;
  ms: number;
}

export interface LookupContext {
  caller: 'lookup' | 'check' | 'cli';
  /** Where each request's outcome and time go (Workers Analytics Engine in the Worker). */
  record?: (e: LookupEvent) => void;
  /** Fetches pages (tests replace it). */
  fetchPage?: (url: string, timeoutMs: number) => Promise<PageResponse>;
  /** Calls APIs (tests replace it). */
  fetch?: typeof fetch;
  /** API keys, for adapters with an official API. Without them the page is read. */
  credentials?: { ebay?: { clientId: string; clientSecret: string } };
  timeoutMs?: number;
}
