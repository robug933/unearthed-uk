/**
 * Best-effort details from a listing page, used to pre-fill `npm run new:report`.
 *
 * Marketplaces change their markup and often block automated requests, so everything here is
 * optional: the scaffolder offers what it finds as defaults and the contributor confirms them.
 */

export interface ListingDetails {
  title?: string;
  priceGbp?: number;
  sellerName?: string;
  /** The marketplace's own ID for the seller, e.g. Amazon's `seller=` value. */
  sellerId?: string;
  soldBy?: 'marketplace' | 'third-party';
  fulfilledBy?: 'marketplace' | 'seller';
  brand?: string;
  manufacturer?: string;
  /** From the listing's product details ("Model Number", "Item model number"). */
  modelNumber?: string;
  ean?: string;
}

/** From the seller's profile page (on Amazon: "Detailed Seller Information"). */
export interface SellerDetails {
  businessName?: string;
  businessAddress?: string;
  businessType?: string;
  vatNumber?: string;
  tradeRegisterNumber?: string;
}

export type FetchResult =
  | { ok: true; details: ListingDetails }
  | { ok: false; reason: 'blocked' | 'http' | 'network' | 'empty'; message: string };

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', pound: '£' };

export function decodeHtml(s: string): string {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(Number(d)))
    .replace(/&([a-z]+);/gi, (m, n: string) => ENTITIES[n.toLowerCase()] ?? m);
}

const clean = (s: string | undefined) => {
  const v = s && decodeHtml(s.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
  return v || undefined;
};

const gbp = (s: string | undefined) => {
  const m = s?.replace(/,/g, '').match(/(\d+(?:\.\d{1,2})?)/);
  const n = m ? Number(m[1]) : NaN;
  return Number.isFinite(n) && n > 0 ? n : undefined;
};

function meta(html: string, prop: string): string | undefined {
  const re = new RegExp(
    `<meta[^>]+(?:property|name)=["']${prop}["'][^>]*content=["']([^"']*)["']|<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|name)=["']${prop}["']`,
    'i',
  );
  const m = html.match(re);
  return clean(m?.[1] ?? m?.[2]);
}

/** Product name, price and seller from schema.org JSON-LD, which many marketplaces publish. */
function fromJsonLd(html: string): ListingDetails {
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

/** Amazon's buy box: "Dispatches from" / "Sold by" rows, the seller link and the price. */
function fromAmazon(html: string): ListingDetails {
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
    clean(html.match(new RegExp(`>\\s*${label}\\s*</th>\\s*<td[^>]*>([\\s\\S]*?)</td>`, 'i'))?.[1])?.replace(/^\u200e|\u200e$/g, '');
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
  return out;
}

export function looksBlocked(html: string): boolean {
  return /validateCaptcha|Enter the characters you see below|api-services-support@amazon|captcha-delivery|cf-chl-|Access Denied|Pardon Our Interruption|are you a robot/i.test(
    html,
  );
}

/** Pure: pull whatever we can from the page's HTML. */
export function extractListingDetails(html: string, marketplace: string): ListingDetails {
  const specific = marketplace.startsWith('amazon') ? fromAmazon(html) : {};
  const ld = fromJsonLd(html);
  const title =
    specific.title ??
    ld.title ??
    meta(html, 'og:title') ??
    clean(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1])
      // "Lamp … : Amazon.co.uk: Lighting" / "Lamp | eBay"
      ?.replace(/\s*[:|–-]\s*(?:Amazon\.co\.uk|eBay|Etsy UK|Temu UK|OnBuy\.com|ManoMano|Fruugo UK)\b.*$/i, '');
  const details: ListingDetails = {
    ...ld,
    ...Object.fromEntries(Object.entries(specific).filter(([, v]) => v !== undefined)),
    ...(title && { title }),
  };
  details.priceGbp ??= gbp(meta(html, 'product:price:amount'));
  return Object.fromEntries(Object.entries(details).filter(([, v]) => v !== undefined)) as ListingDetails;
}

/** Amazon's "Detailed Seller Information" block on the seller profile page. */
export function extractSellerDetails(html: string): SellerDetails {
  const block = html.match(/Detailed Seller Information([\s\S]*?)(?:<!-- Detailed Seller Information -->|$)/i)?.[1] ?? '';
  const field = (label: string) => clean(block.match(new RegExp(`${label}:\\s*</span>\\s*<span[^>]*>([\\s\\S]*?)</span>`, 'i'))?.[1]);
  const address = block
    .split(/Business Address:/i)[1]
    ?.match(/<div[^>]*indent-left[^>]*>\s*<span[^>]*>[\s\S]*?<\/span>/gi)
    ?.map((l) => clean(l))
    .filter(Boolean)
    .join(', ');
  const out: SellerDetails = {
    businessName: field('Business Name'),
    businessType: field('Business Type'),
    vatNumber: field('VAT Number'),
    tradeRegisterNumber: field('Trade Register Number'),
    businessAddress: address || undefined,
  };
  return Object.fromEntries(Object.entries(out).filter(([, v]) => v !== undefined)) as SellerDetails;
}

const SELLER_PAGES: Record<string, (id: string) => string> = {
  'amazon-uk': (id) => `https://www.amazon.co.uk/sp?seller=${encodeURIComponent(id)}`,
};

/** Fetch a page as a browser would. Never throws; doesn't judge the content. */
export async function fetchPage(url: string, timeoutMs = 15_000): Promise<{ ok: true; status: number; html: string } | { ok: false; message: string }> {
  try {
    const res = await fetch(url, {
      redirect: 'follow',
      signal: AbortSignal.timeout(timeoutMs),
      headers: BROWSER_HEADERS,
    });
    return { ok: true, status: res.status, html: await res.text() };
  } catch (e) {
    return { ok: false, message: (e as Error).message };
  }
}

const BROWSER_HEADERS = {
  // A plain browser request; marketplaces refuse obvious bots.
  'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36',
  Accept: 'text/html,application/xhtml+xml',
  'Accept-Language': 'en-GB,en;q=0.9',
};

async function getPage(url: string, timeoutMs: number): Promise<{ ok: true; html: string } | { ok: false; reason: 'blocked' | 'http' | 'network'; message: string }> {
  try {
    const res = await fetch(url, {
      redirect: 'follow',
      signal: AbortSignal.timeout(timeoutMs),
      headers: BROWSER_HEADERS,
    });
    const html = await res.text();
    if (looksBlocked(html)) return { ok: false, reason: 'blocked', message: 'the marketplace asked for a captcha instead of showing the page' };
    if (!res.ok) return { ok: false, reason: 'http', message: `the page returned HTTP ${res.status}` };
    return { ok: true, html };
  } catch (e) {
    return { ok: false, reason: 'network', message: (e as Error).message };
  }
}

/** The seller's business details, where the marketplace publishes them. Never throws. */
export async function fetchSellerDetails(marketplace: string, sellerId: string, timeoutMs = 10_000): Promise<SellerDetails | undefined> {
  const page = SELLER_PAGES[marketplace];
  if (!page) return undefined;
  const r = await getPage(page(sellerId), timeoutMs);
  if (!r.ok) return undefined;
  const d = extractSellerDetails(r.html);
  return Object.keys(d).length ? d : undefined;
}

/** Fetch the listing page and extract details. Never throws. */
export async function fetchListingDetails(url: string, marketplace: string, timeoutMs = 10_000): Promise<FetchResult> {
  const page = await getPage(url, timeoutMs);
  if (!page.ok) return page;
  const details = extractListingDetails(page.html, marketplace);
  if (!details.title) return { ok: false, reason: 'empty', message: "couldn't find the listing details on the page" };
  return { ok: true, details };
}

/**
 * Likely model codes in a listing title: tokens mixing letters and digits ("T1004", "LX-200"),
 * skipping sizes, ratings and bulb fittings ("40W", "230V", "E27", "1.5m", "2pcs").
 */
export function guessModelCodes(title: string): string[] {
  const NOT_A_MODEL = [
    /^\d+(?:\.\d+)?(?:w|kw|v|a|ma|mah|wh|hz|mm|cm|m|ft|in|inch|kg|g|lm|k|pcs?|pack|x|w?h)$/i,
    /^(?:e|b|gu|gx|g|mr|r|ba|bc|es|ses|ga)\d+[a-z]?$/i, // bulb caps and fittings
    /^\d+x\d+(?:x\d+)?(?:mm|cm|m)?$/i, // dimensions
    /^(?:ip|uk|eu|us|bs|en|iec)\d+/i, // ratings and standards
    /^(?:\d+(?:st|nd|rd|th)|\d{4}s?|usb[a-c\d]*|led\d*|[a-z]\d)$/i,
  ];
  const seen = new Set<string>();
  const codes: string[] = [];
  for (const raw of title.split(/[\s,()[\]{}/|;:+]+/)) {
    const t = raw.replace(/^[-.'"]+|[-.'"]+$/g, '');
    if (t.length < 3 || t.length > 20) continue;
    if (!/[a-z]/i.test(t) || !/\d/.test(t)) continue;
    if (NOT_A_MODEL.some((re) => re.test(t))) continue;
    const key = t.toUpperCase();
    if (!seen.has(key)) {
      seen.add(key);
      codes.push(t);
    }
  }
  return codes;
}

const CATEGORY_WORDS: [RegExp, string][] = [
  [/\b(extension lead|extension cable|power strip|multi ?plug|gang socket|cable reel)\b/i, 'extension-lead'],
  [/\b(travel adaptor|travel adapter|plug adaptor|plug adapter|adaptor plug|adapter plug)\b/i, 'adaptor'],
  [/\b(charger|charging)\b/i, 'charger'],
  [/\b(power supply|psu|power adapter|power adaptor|ac adapter|transformer|led driver)\b/i, 'power-supply'],
  [/\b(heater|radiator|fan heater)\b/i, 'heater'],
  [/\b(kettle|toaster|air fryer|blender|microwave|coffee machine|slow cooker|rice cooker|hot plate)\b/i, 'kitchen-appliance'],
  [/\b(hair dryer|hairdryer|straightener|curling|hair clipper|trimmer|shaver|epilator)\b/i, 'hair-and-beauty'],
  [/\b(drill|grinder|saw|sander|soldering|heat gun|nail gun)\b/i, 'power-tool'],
  [/\b(ceiling light|pendant|chandelier|wall light|downlight|light fitting|spotlight|flood ?light)\b/i, 'light-fitting'],
  [/\b(lamp|lamps)\b/i, 'lamp'],
];

/** A best guess at the product category from the listing title. */
export function guessCategory(title: string): string | undefined {
  return CATEGORY_WORDS.find(([re]) => re.test(title))?.[1];
}

/** The listing title up to its first comma or dash, at most `words` words: "Luxvista E27 Vintage Wooden Table Lamp Base". */
export function shortTitle(title: string, words = 8): string {
  const head = title.split(/\s*[,|–—(]\s*|\s+-\s+/)[0] ?? title;
  return head.split(/\s+/).slice(0, words).join(' ').trim();
}
