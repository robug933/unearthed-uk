/**
 * How a product page groups its evidence when it has several reports: the same product bought by
 * different people, on different marketplaces, or as different listings on the same marketplace.
 * The page stays one per product; this module decides how reports, listings and findings are
 * grouped on it.
 */
import { severityRank, type FindingView, type HazardView, type ListingView, type MarketplaceView, type ProductView, type ReportView } from './model';

/** One hazard, and every report that found it. */
export interface FindingGroup {
  hazard: HazardView;
  entries: { report: ReportView; finding: FindingView }[];
  /** How many reports found it. */
  reports: number;
}

/**
 * Findings by hazard: worst severity first, then the most often reported. Within a hazard, in
 * report order (oldest first). A hazard found by three buyers is one group, not three cards.
 */
export function groupFindings(p: Pick<ProductView, 'reports'>, which: 'findings' | 'passed' = 'findings'): FindingGroup[] {
  const groups = new Map<string, FindingGroup>();
  for (const report of p.reports) {
    for (const finding of report[which]) {
      const g = groups.get(finding.hazard.id) ?? { hazard: finding.hazard, entries: [], reports: 0 };
      if (!g.entries.some((e) => e.report === report)) g.reports++;
      g.entries.push({ report, finding });
      groups.set(finding.hazard.id, g);
    }
  }
  return [...groups.values()].sort(
    (a, b) => severityRank(a.hazard.data.severity) - severityRank(b.hazard.data.severity) || b.reports - a.reports || a.hazard.data.title.localeCompare(b.hazard.data.title),
  );
}

/** Checks that found nothing wrong, by hazard (the same shape as findings). */
export const groupPassed = (p: Pick<ProductView, 'reports'>) => groupFindings(p, 'passed');

/** The newest "no problems found" check among a product's listings. */
export function latestCheck(p: Pick<ProductView, 'listings'>): NonNullable<ListingView['lastChecked']> | undefined {
  return p.listings.flatMap((l) => (l.lastChecked ? [l.lastChecked] : [])).sort((a, b) => a.date.localeCompare(b.date)).at(-1);
}

/** One marketplace and the product's listings on it. */
export interface ListingGroup {
  marketplace: MarketplaceView;
  listings: ListingView[];
  live: number;
}

/** Listings by marketplace: most listings first, then by name. Live listings first within each. */
export function groupListings(p: Pick<ProductView, 'listings'>): ListingGroup[] {
  const groups = new Map<string, ListingGroup>();
  for (const l of p.listings) {
    const g = groups.get(l.marketplaceId) ?? { marketplace: l.marketplace, listings: [], live: 0 };
    g.listings.push(l);
    if (l.metrics.status === 'live') g.live++;
    groups.set(l.marketplaceId, g);
  }
  const liveFirst = (a: ListingView, b: ListingView) => Number(b.metrics.status === 'live') - Number(a.metrics.status === 'live');
  return [...groups.values()]
    .map((g) => ({ ...g, listings: [...g.listings].sort(liveFirst) }))
    .sort((a, b) => b.listings.length - a.listings.length || a.marketplace.data.name.localeCompare(b.marketplace.data.name));
}

/**
 * Distinct people behind the reports. Named contributors count once however many reports they
 * sent; each anonymous report counts as one person (we can't tell them apart).
 */
export function buyerCount(p: Pick<ProductView, 'reports'>): number {
  const named = new Set(p.reports.map((r) => r.data.submitted_by).filter((s) => s !== 'anonymous'));
  return named.size + p.reports.filter((r) => r.data.submitted_by === 'anonymous').length;
}

/** A listing, named so it can be told apart from others on the same marketplace: "Amazon UK (ASIN B0…)". */
export const listingName = (l: ListingView) => `${l.marketplace.data.name} (${l.marketplace.data.listing_id.label} ${l.nativeId})`;

/** "3 reports from 2 buyers" / "1 report". */
export function evidenceSummary(p: Pick<ProductView, 'reports'>): string {
  const n = p.reports.length;
  const buyers = buyerCount(p);
  return n === 1 ? '1 report' : buyers === n ? `${n} reports from ${n} buyers` : `${n} reports from ${buyers === 1 ? '1 buyer' : `${buyers} buyers`}`;
}

/** "3 listings on 2 marketplaces, 2 still on sale" (undefined for a single listing). */
export function listingSummary(p: Pick<ProductView, 'listings'>): string | undefined {
  if (p.listings.length < 2) return undefined;
  const markets = new Set(p.listings.map((l) => l.marketplaceId)).size;
  const live = p.listings.filter((l) => l.metrics.status === 'live').length;
  const where = markets === 1 ? `on ${p.listings[0]!.marketplace.data.name}` : `on ${markets} marketplaces`;
  return `${p.listings.length} listings ${where}${live ? `, ${live} still on sale` : ''}`;
}
