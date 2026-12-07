/**
 * Listing URL → (marketplace, listing ID). Shared by the validator, the `new:report` scaffolder,
 * the site and (later) the issue bot and browser extension.
 *
 * The rules live in each marketplace's YAML (`domains`, `listing_id`), so adding a marketplace
 * never needs a code change. This module has no Node dependencies.
 */
import type { Marketplace } from './schema.ts';

export interface MarketplaceRules {
  id: string;
  data: Pick<Marketplace, 'name' | 'domains' | 'short_link_domains' | 'listing_id'>;
}

export type ParseResult =
  | { ok: true; marketplace: string; id: string; canonicalUrl: string }
  | { ok: false; reason: 'invalid-url' | 'unknown-marketplace' | 'short-link' | 'no-id'; message: string; marketplace?: string };

function hostMatches(host: string, domain: string): boolean {
  return host === domain || host.endsWith(`.${domain}`);
}

export function findMarketplaceForHost(host: string, rules: MarketplaceRules[]): MarketplaceRules | undefined {
  const h = host.toLowerCase();
  return rules.find((m) => m.data.domains.some((d) => hostMatches(h, d)));
}

/** Whether `input` is an https address on this marketplace's own domains (or its share-link domains). */
export function isMarketplaceUrl(input: string, marketplaceId: string, rules: MarketplaceRules[]): boolean {
  const m = rules.find((r) => r.id === marketplaceId);
  if (!m) return false;
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return false;
  }
  if (url.protocol !== 'https:' || url.username || url.password) return false;
  const host = url.hostname.toLowerCase();
  return [...m.data.domains, ...m.data.short_link_domains].some((d) => hostMatches(host, d));
}

export function normaliseListingId(id: string, rules: MarketplaceRules): string {
  switch (rules.data.listing_id.case) {
    case 'upper':
      return id.toUpperCase();
    case 'lower':
      return id.toLowerCase();
    default:
      return id;
  }
}

export function isValidListingId(id: string, rules: MarketplaceRules): boolean {
  return new RegExp(rules.data.listing_id.pattern).test(id);
}

/** A clean URL for the listing: the marketplace's canonical form if it has one, else the input without query/hash. */
export function canonicalListingUrl(url: URL, id: string, rules: MarketplaceRules, idFromQuery: boolean): string {
  const template = rules.data.listing_id.canonical_url;
  if (template) return template.replace('{id}', encodeURIComponent(id));
  const clean = new URL(url.href);
  clean.hash = '';
  if (!idFromQuery) clean.search = '';
  return clean.href;
}

export function parseListingUrl(input: string, rules: MarketplaceRules[]): ParseResult {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return { ok: false, reason: 'invalid-url', message: `"${input}" is not a web address. Paste the full link, starting https://` };
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    return { ok: false, reason: 'invalid-url', message: 'Listing links must start with https://' };
  }
  const host = url.hostname.toLowerCase();

  const shortLinkOwner = rules.find((m) => m.data.short_link_domains.some((d) => hostMatches(host, d)));
  if (shortLinkOwner) {
    return {
      ok: false,
      reason: 'short-link',
      marketplace: shortLinkOwner.id,
      message: `${host} is a ${shortLinkOwner.data.name} share link, which hides the listing ID. Open it in a browser and copy the full address from the address bar.`,
    };
  }

  const m = findMarketplaceForHost(host, rules);
  if (!m) {
    return {
      ok: false,
      reason: 'unknown-marketplace',
      message: `${host} is not one of the marketplaces we know. Ask a maintainer to add it to data/marketplaces/.`,
    };
  }

  const path = url.pathname;
  const target = path + url.search;
  for (const pattern of m.data.listing_id.url_patterns) {
    const match = new RegExp(pattern, 'i').exec(target);
    const raw = match?.groups?.id;
    if (!raw) continue;
    const id = normaliseListingId(decodeURIComponent(raw), m);
    if (!isValidListingId(id, m)) continue;
    const idFromQuery = match!.index >= path.length;
    return { ok: true, marketplace: m.id, id, canonicalUrl: canonicalListingUrl(url, id, m, idFromQuery) };
  }
  return {
    ok: false,
    reason: 'no-id',
    marketplace: m.id,
    message: `Couldn't find the ${m.data.listing_id.label} in that ${m.data.name} link. Open the product page itself and copy its address.`,
  };
}
