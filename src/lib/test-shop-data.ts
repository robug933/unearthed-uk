/**
 * Data from the test shop (src/lib/test-shop.ts; marketplaces with `test: true`): what a test
 * submission adds once merged. It's split off so the site's model never sees it: no list, count,
 * search, feed or API includes it. Its products and sellers get pages of their own, with a "test
 * data" banner and noindex, so a test can be followed to the end. No Astro imports: the sitemap
 * filter in astro.config.mjs uses it too.
 */

interface Entry {
  id: string;
  data: unknown;
}

export interface TestShopData<E extends Entry = Entry> {
  marketplaces: E[];
  listings: E[];
  reports: E[];
  products: E[];
  sellers: E[];
}

export interface TestShopIds {
  listings: Set<string>;
  reports: Set<string>;
  products: Set<string>;
  sellers: Set<string>;
}

const field = (e: Entry, name: string): unknown => (e.data && typeof e.data === 'object' ? (e.data as Record<string, unknown>)[name] : undefined);

/** Which entries belong to the test shop. A product counts only if every listing of it does. */
export function testShopIds(data: TestShopData): TestShopIds {
  const shops = new Set(data.marketplaces.filter((m) => field(m, 'test') === true).map((m) => m.id));
  const inShop = (id: string) => shops.has(id.split('/')[0]!);
  const listings = new Set(data.listings.filter((l) => inShop(l.id)).map((l) => l.id));
  const realProducts = new Set(data.listings.filter((l) => !listings.has(l.id)).map((l) => field(l, 'product')));
  return {
    listings,
    reports: new Set(data.reports.filter((r) => listings.has(String(field(r, 'listing')))).map((r) => r.id)),
    products: new Set(data.listings.filter((l) => listings.has(l.id)).map((l) => String(field(l, 'product'))).filter((p) => !realProducts.has(p))),
    sellers: new Set(data.sellers.filter((s) => inShop(s.id)).map((s) => s.id)),
  };
}

/** The data without the test shop's listings, reports, products and sellers. */
export function withoutTestShop<T extends TestShopData>(data: T, ids = testShopIds(data)): T {
  return {
    ...data,
    listings: data.listings.filter((e) => !ids.listings.has(e.id)),
    reports: data.reports.filter((e) => !ids.reports.has(e.id)),
    products: data.products.filter((e) => !ids.products.has(e.id)),
    sellers: data.sellers.filter((e) => !ids.sellers.has(e.id)),
  };
}

/** Site paths (without the base path) of the test shop's pages, for the sitemap filter. */
export function testShopPagePaths(ids: TestShopIds): string[] {
  return [...[...ids.products].map((p) => `/products/${p}/`), ...[...ids.sellers].map((s) => `/sellers/${s}/`)];
}
