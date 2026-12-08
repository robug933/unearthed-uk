/**
 * Readers that work on any marketplace's page: schema.org JSON-LD (which many publish), Open
 * Graph tags and the page title; and the signs of a blocked or ended page that aren't specific
 * to one site.
 */
import { clean, gbp, type ListingDetails } from '../listing-page.ts';
import type { PageRules } from './types.ts';

export const GENERIC: Required<Pick<PageRules, 'blocked' | 'removed' | 'unavailable'>> = {
  blocked: [/captcha-delivery|cf-chl-|Access Denied|Pardon Our Interruption|are you a robot/i],
  removed: [/This item is no longer available/i, /The item you(?:'|’)re looking for is no longer available/i],
  unavailable: [/"availability"\s*:\s*"(?:https?:\/\/schema\.org\/)?(?:OutOfStock|Discontinued|SoldOut)"/i],
};

export function meta(html: string, prop: string): string | undefined {
  const re = new RegExp(
    `<meta[^>]+(?:property|name)=["']${prop}["'][^>]*content=["']([^"']*)["']|<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|name)=["']${prop}["']`,
    'i',
  );
  const m = html.match(re);
  return clean(m?.[1] ?? m?.[2]);
}

/** Product name, price and seller from schema.org JSON-LD. */
export function fromJsonLd(html: string): ListingDetails {
  const out: ListingDetails = {};
  for (const m of html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    let data: unknown;
    try {
      data = JSON.parse(m[1]!);
    } catch {
      continue;
    }
    const nodes: unknown[] = [];
    const walk = (n: unknown) => {
      if (Array.isArray(n)) n.forEach(walk);
      else if (n && typeof n === 'object') {
        nodes.push(n);
        const g = (n as Record<string, unknown>)['@graph'];
        if (g) walk(g);
      }
    };
    walk(data);
    for (const n of nodes as Record<string, unknown>[]) {
      const type = [n['@type']].flat().map(String);
      if (!type.includes('Product')) continue;
      out.title ??= clean(typeof n.name === 'string' ? n.name : undefined);
      const offers = [n.offers].flat()[0] as Record<string, unknown> | undefined;
      if (offers) {
        if (!offers.priceCurrency || offers.priceCurrency === 'GBP') out.priceGbp ??= gbp(String(offers.price ?? offers.lowPrice ?? ''));
        const seller = offers.seller as Record<string, unknown> | undefined;
        if (seller && typeof seller.name === 'string') out.sellerName ??= clean(seller.name);
      }
    }
  }
  return out;
}

/** The page's <title>, without the marketplace's own name after it. */
export function pageTitle(html: string, suffix?: RegExp): string | undefined {
  const t = clean(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]);
  return suffix ? t?.replace(suffix, '') || undefined : t;
}
