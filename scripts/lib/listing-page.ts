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

  const row = (label: string) =>
    clean(
      html.match(
        new RegExp(`${label}[\\s\\S]{0,800}?offer-display-feature-text-message["'][^>]*>([\\s\\S]*?)</span>`, 'i'),
      )?.[1],
    );
  const shipsFrom = row('(?:Dispatches|Ships) from');
  const soldBy = row('Sold by');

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

/** Fetch the listing page and extract details. Never throws. */
export async function fetchListingDetails(url: string, marketplace: string, timeoutMs = 10_000): Promise<FetchResult> {
  let html: string;
  try {
    const res = await fetch(url, {
      redirect: 'follow',
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        // A plain browser request; marketplaces refuse obvious bots.
        'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml',
        'Accept-Language': 'en-GB,en;q=0.9',
      },
    });
    html = await res.text();
    if (!res.ok && !looksBlocked(html)) return { ok: false, reason: 'http', message: `the page returned HTTP ${res.status}` };
  } catch (e) {
    return { ok: false, reason: 'network', message: (e as Error).message };
  }
  if (looksBlocked(html)) return { ok: false, reason: 'blocked', message: 'the marketplace asked for a captcha instead of showing the page' };
  const details = extractListingDetails(html, marketplace);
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
