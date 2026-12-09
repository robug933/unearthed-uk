/**
 * The test shop: made-up listings on Unearthed's own site (/test-products/<id>/), so the online
 * form, the listing lookup and the daily check can be tried without a real marketplace. The
 * marketplace is data/marketplaces/unearthed-test.yaml (`test: true`): hidden from the site. Test
 * submissions can be merged; the site keeps their data apart (src/lib/test-shop-data.ts).
 *
 * Each page shows one case the lookup has to handle. An ID not listed here is a 404, which the
 * daily check reads as a removed listing.
 */
import type { ListingDetails, SellerDetails } from '../../scripts/lib/listing-page.ts';

export interface TestListing {
  id: string;
  /** What this page is for, shown on it. */
  purpose: string;
  /**
   * `listing`: a normal page. `unreadable`: no product details at all. `ended`: the marketplace
   * says it's gone. `blocked`: a bot check instead of the page.
   */
  page: 'listing' | 'unreadable' | 'ended' | 'blocked';
  details?: ListingDetails;
  inStock?: boolean;
}

export const TEST_SELLERS: Record<string, SellerDetails> = {
  'test-seller-1': {
    businessName: 'Example Lighting Trading Ltd',
    businessAddress: '1 Test Street, Testville, TE5 7ST, GB',
    businessType: 'Private limited company',
    vatNumber: 'GB000000000',
    tradeRegisterNumber: '00000000',
    weeeNumber: 'WEE/AA0000AA',
  },
  'test-seller-2': {
    businessName: 'Shenzhen Example Electronics Co., Ltd',
    businessAddress: 'Room 000, Example Building, Shenzhen, CN',
  },
};

export const TEST_LISTINGS: TestListing[] = [
  {
    id: 'ok-001',
    purpose: 'Everything readable: title, price, brand, model, barcode, and a seller with business details.',
    page: 'listing',
    inStock: true,
    details: {
      title: 'Lumora LX-200 Vintage Wooden Table Lamp Base, E27, 230V',
      priceGbp: 24.99,
      brand: 'Lumora',
      manufacturer: 'Lumora Lighting',
      modelNumber: 'LX-200',
      ean: '5012345678900',
      sellerName: 'Example Lighting',
      sellerId: 'test-seller-1',
      soldBy: 'third-party',
      fulfilledBy: 'marketplace',
    },
  },
  {
    id: 'ok-002',
    purpose: 'The same lamp as ok-001 from another seller, to try a product with several listings.',
    page: 'listing',
    inStock: true,
    details: {
      title: 'LX-200 Wooden Table Lamp E27 Bedside Light',
      priceGbp: 15.49,
      modelNumber: 'LX-200',
      sellerName: 'ExampleElec Store',
      sellerId: 'test-seller-2',
      soldBy: 'third-party',
      fulfilledBy: 'seller',
    },
  },
  {
    id: 'bad-001',
    purpose: 'A page with no product details: the form should ask the person for them.',
    page: 'unreadable',
  },
  {
    id: 'sparse-001',
    purpose: 'Only a title and a price; no seller.',
    page: 'listing',
    inStock: true,
    details: { title: '65W USB-C Fast Charger UK Plug', priceGbp: 7.99 },
  },
  {
    id: 'out-of-stock-001',
    purpose: 'There, but out of stock: the daily check should say "unavailable".',
    page: 'listing',
    inStock: false,
    details: { title: '4 Gang Extension Lead 3m', priceGbp: 9.5, sellerName: 'Example Lighting', sellerId: 'test-seller-1' },
  },
  {
    id: 'ended-001',
    purpose: 'The marketplace says it has ended: the daily check should say "removed".',
    page: 'ended',
  },
  {
    id: 'blocked-001',
    purpose: 'A bot check instead of the page: the lookup should give up and ask the person.',
    page: 'blocked',
  },
];

/** The listing's details as the page embeds them, read by scripts/lib/marketplaces/unearthed-test.ts. */
export const TEST_DETAILS_ID = 'test-listing';
