/**
 * The test shop on Unearthed's own site (src/lib/test-shop.ts). Its pages embed their details as
 * JSON, so every field the form can fill in is read; its sellers' details are JSON files.
 */
import type { ListingDetails, SellerDetails } from '../listing-page.ts';
import type { MarketplaceAdapter } from './types.ts';

const LISTING_KEYS = ['title', 'priceGbp', 'sellerName', 'sellerId', 'soldBy', 'fulfilledBy', 'brand', 'manufacturer', 'modelNumber', 'ean'] as const;
const SELLER_KEYS = ['businessName', 'businessAddress', 'businessType', 'vatNumber', 'tradeRegisterNumber', 'weeeNumber'] as const;

/** Only the known keys, and only strings (and the price as a number). */
function pick<T>(raw: unknown, keys: readonly string[]): T {
  const out: Record<string, unknown> = {};
  if (raw && typeof raw === 'object') {
    for (const k of keys) {
      const v = (raw as Record<string, unknown>)[k];
      if (typeof v === 'string' || (k === 'priceGbp' && typeof v === 'number' && v > 0)) out[k] = v;
    }
  }
  return out as T;
}

function parse(text: string | undefined): unknown {
  try {
    return text ? JSON.parse(text) : undefined;
  } catch {
    return undefined;
  }
}

export const unearthedTest: MarketplaceAdapter = {
  titleSuffix: /\s*\|\s*Unearthed test shop\b.*$/i,
  readListingPage: (html) => pick<ListingDetails>(parse(html.match(/<script[^>]+id=["']test-listing["'][^>]*>([\s\S]*?)<\/script>/i)?.[1]), LISTING_KEYS),
  sellerPage: {
    url: (id) => `https://unearthed.org.uk/test-products/sellers/${encodeURIComponent(id)}.json`,
    read: (body) => pick<SellerDetails>(parse(body), SELLER_KEYS),
  },
};
