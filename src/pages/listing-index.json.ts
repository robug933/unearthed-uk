/**
 * Every public listing by `<marketplace>/<listing id>`, with the marketplace rules to read a
 * listing link: for the "Is it already on Unearthed?" check (src/lib/already-reported.ts), which
 * runs in the browser. Not part of the public API (see /api/v1/ for that).
 */
import type { APIRoute } from 'astro';
import { json } from '../lib/api-context';
import { listingAnchor, type ListingIndex } from '../lib/already-reported';
import { paths } from '../lib/links';
import { getModel, getTestShop } from '../lib/site-data';

export const GET: APIRoute = async () => {
  const model = await getModel();
  // The test shop's merged listings too, so a test can follow a link to its (unlisted) page.
  const testShop = await getTestShop();
  const index: ListingIndex = {
    // The test shop too, so its links can be tried.
    marketplaces: [...model.marketplaces, ...model.testMarketplaces].map((m) => ({
      id: m.id,
      data: { name: m.data.name, domains: m.data.domains, short_link_domains: m.data.short_link_domains, listing_id: m.data.listing_id },
    })),
    listings: Object.fromEntries(
      [...model.listings.filter((l) => l.public && l.product), ...testShop.listings]
        .map((l) => [
          `${l.marketplaceId}/${l.nativeId}`,
          {
            product: l.product.id,
            name: l.product.data.name,
            page: `${paths.product(l.product.id)}#${listingAnchor(l.marketplaceId, l.nativeId)}`,
            reports: l.reports.length,
            status: l.metrics.status,
            ...(l.metrics.lastChecked && { lastChecked: l.metrics.lastChecked }),
            problems: l.hasProblems,
            ...(l.lastChecked && { noProblemsFound: { date: l.lastChecked.date, current: l.lastChecked.current } }),
            ...(l.fixedSince && { fixedSince: l.fixedSince }),
          },
        ]),
    ),
  };
  return json(index);
};
