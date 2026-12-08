/**
 * Amazon UK: the buy box ("Dispatches from", "Sold by"), the product details table, the brand
 * byline and the seller's "Detailed Seller Information". Amazon has no API we can use (its
 * Product Advertising API needs an affiliate account with sales), so it's the page or nothing.
 */
import { clean, defined, gbp, type ListingDetails, type SellerDetails } from '../listing-page.ts';
import type { MarketplaceAdapter } from './types.ts';

function readListingPage(html: string): ListingDetails {
  const out: ListingDetails = {};
  out.title = clean(html.match(/<span[^>]+id=["']productTitle["'][^>]*>([\s\S]*?)<\/span>/i)?.[1]);

  // The label appears several times (also inside JSON); use the first one followed closely by a value.
  const row = (label: string) => {
    for (const m of html.matchAll(new RegExp(`${label}(?:</span>|&quot;|["'])[\\s\\S]{0,1500}?offer-display-feature-text-message["'][^>]*>([\\s\\S]*?)</span>`, 'gi'))) {
      const v = clean(m[1]);
      if (v) return v;
    }
    return undefined;
  };
  const shipsFrom = row('(?:Dispatches|Ships) from');
  const soldBy = row('Sold by');

  // Product details table: <th>Model Number</th><td>LST-CL-W02-BS</td>
  const detail = (label: string) =>
    clean(html.match(new RegExp(`>\\s*${label}\\s*</th>\\s*<td[^>]*>([\\s\\S]*?)</td>`, 'i'))?.[1])?.replace(/^‎|‎$/g, '');
  out.modelNumber = detail('(?:Item )?model number');
  out.manufacturer = detail('Manufacturer');
  out.brand = detail('Brand(?: Name)?');
  const ean = detail('EAN|GTIN');
  if (ean && /^\d{8,14}$/.test(ean)) out.ean = ean;
  // "Visit the Luxvista Store" / "Brand: Luxvista"
  const byline = clean(html.match(/id=["']bylineInfo["'][^>]*>([\s\S]*?)<\/a>/i)?.[1]);
  out.brand ??= byline?.match(/^(?:Visit the (.+?) Store|Brand: (.+))$/i)?.slice(1).find(Boolean);

  const sellerLink = html.match(/<a[^>]+id=["']sellerProfileTriggerId["'][^>]*>([\s\S]*?)<\/a>/i);
  out.sellerName = clean(sellerLink?.[1]) ?? (soldBy && !/^amazon/i.test(soldBy) ? soldBy : undefined);
  const sellerHref = sellerLink?.[0].match(/[?&;]seller=([A-Z0-9]{8,20})/i) ?? html.match(/[?&;]seller=([A-Z0-9]{8,20})/i);
  if (out.sellerName && sellerHref) out.sellerId = sellerHref[1]!.toUpperCase();

  if (soldBy) out.soldBy = /^amazon/i.test(soldBy) ? 'marketplace' : 'third-party';
  else if (out.sellerName) out.soldBy = 'third-party';
  if (shipsFrom) out.fulfilledBy = /^amazon/i.test(shipsFrom) ? 'marketplace' : 'seller';

  out.priceGbp = gbp(
    html.match(/<span[^>]+class=["']a-price[^"']*["'][^>]*>\s*<span[^>]+class=["']a-offscreen["'][^>]*>([^<]*)</i)?.[1] ??
      html.match(/class=["']a-offscreen["'][^>]*>\s*£([^<]*)</i)?.[1],
  );
  return defined(out);
}

/** "Detailed Seller Information" on the seller's profile page. */
export function readSellerPage(html: string): SellerDetails {
  const block = html.match(/Detailed Seller Information([\s\S]*?)(?:<!-- Detailed Seller Information -->|$)/i)?.[1] ?? '';
  const field = (label: string) => clean(block.match(new RegExp(`${label}:\\s*</span>\\s*<span[^>]*>([\\s\\S]*?)</span>`, 'i'))?.[1]);
  const address = block
    .split(/Business Address:/i)[1]
    ?.match(/<div[^>]*indent-left[^>]*>\s*<span[^>]*>[\s\S]*?<\/span>/gi)
    ?.map((l) => clean(l))
    .filter(Boolean)
    .join(', ');
  return defined({
    businessName: field('Business Name'),
    businessType: field('Business Type'),
    vatNumber: field('VAT Number'),
    tradeRegisterNumber: field('Trade Register Number'),
    businessAddress: address || undefined,
  });
}

export const amazonUk: MarketplaceAdapter = {
  readListingPage,
  titleSuffix: /\s*[:|–-]\s*Amazon\.co\.uk\b.*$/i,
  blocked: [/validateCaptcha|Enter the characters you see below|api-services-support@amazon/i],
  unavailable: [/id=["']availability["'][\s\S]{0,800}?(?:Currently unavailable|We don(?:'|&#39;|&#x27;|’)t know when or if this item will be back)/i],
  sellerPage: { url: (id) => `https://www.amazon.co.uk/sp?seller=${encodeURIComponent(id)}`, read: readSellerPage },
};
