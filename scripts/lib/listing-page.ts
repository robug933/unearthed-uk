/**
 * What a listing page tells us, and the plain helpers for reading pages.
 *
 * Reading a page is per marketplace: scripts/lib/marketplaces/ has an adapter for each site that
 * needs one (and the generic readers for the rest), and is where pages are fetched and timed.
 * Marketplaces change their markup and often block automated requests, so everything here is
 * optional: the form and the scaffolder offer what they find, and a person confirms it.
 */

export interface ListingDetails {
  title?: string;
  priceGbp?: number;
  sellerName?: string;
  /** The marketplace's own ID for the seller, e.g. Amazon's `seller=` value, eBay's user name. */
  sellerId?: string;
  soldBy?: 'marketplace' | 'third-party';
  fulfilledBy?: 'marketplace' | 'seller';
  brand?: string;
  manufacturer?: string;
  /** From the listing's product details ("Model Number", "Item model number", eBay's MPN). */
  modelNumber?: string;
  ean?: string;
}

/** A business seller's published details (Amazon's "Detailed Seller Information", eBay's legal info). */
export interface SellerDetails {
  businessName?: string;
  businessAddress?: string;
  businessType?: string;
  vatNumber?: string;
  tradeRegisterNumber?: string;
  /** UK producer registration for electrical waste, where the marketplace publishes it. */
  weeeNumber?: string;
}

/** What reading a listing gave, from its page or an official API. */
export type FetchResult =
  | { ok: true; details: ListingDetails; seller?: SellerDetails }
  | { ok: false; reason: 'blocked' | 'http' | 'network' | 'empty' | 'not-found'; message: string };

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', pound: '£' };

export function decodeHtml(s: string): string {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(Number(d)))
    .replace(/&([a-z]+);/gi, (m, n: string) => ENTITIES[n.toLowerCase()] ?? m);
}

/** Text of an HTML fragment: tags dropped, entities decoded, spaces collapsed; undefined if empty. */
export const clean = (s: string | undefined) => {
  const v = s && decodeHtml(s.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
  return v || undefined;
};

/** A positive amount from text such as "£1,024.50". */
export const gbp = (s: string | undefined) => {
  const m = s?.replace(/,/g, '').match(/(\d+(?:\.\d{1,2})?)/);
  const n = m ? Number(m[1]) : NaN;
  return Number.isFinite(n) && n > 0 ? n : undefined;
};

/** Without the undefined values. */
export const defined = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;

export const BROWSER_HEADERS = {
  // A plain browser request; marketplaces refuse obvious bots.
  'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36',
  Accept: 'text/html,application/xhtml+xml',
  'Accept-Language': 'en-GB,en;q=0.9',
};

export type PageResponse = { ok: true; status: number; html: string } | { ok: false; message: string };

/** Fetch a page as a browser would. Never throws; doesn't judge the content. */
export async function fetchPage(url: string, timeoutMs = 15_000): Promise<PageResponse> {
  try {
    const res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(timeoutMs), headers: BROWSER_HEADERS });
    return { ok: true, status: res.status, html: await res.text() };
  } catch (e) {
    return { ok: false, message: (e as Error).message };
  }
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
