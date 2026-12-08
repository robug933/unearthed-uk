/**
 * What people check with "Is it already on Unearthed?" (src/scripts/already-reported.ts), so we
 * can see which shops people buy from (sites we don't cover yet) and which unrecorded listings
 * people keep checking.
 *
 * The page sends a beacon to POST /api/events/listing-check with the result of a check: the
 * outcome, the website's name (hostname) and, for marketplaces we cover, the listing
 * (`<marketplace>/<listing id>`). Never the full link, which can hold order numbers or tracking
 * codes. Each one is a data point in Workers Analytics Engine (dataset `unearthed_listing_checks`,
 * kept 3 months): blob1 outcome, blob2 host, blob3 listing; index outcome. No IP address or
 * account is stored; the IP is only the key for the rate limit.
 * Query it with `npm run stats:listing-checks` (scripts/listing-check-stats.ts).
 */
import { siteOrigin, type Env } from './env.ts';

export const OUTCOMES = ['recorded', 'new', 'unknown-marketplace', 'short-link', 'no-id', 'invalid-url'] as const;
export type Outcome = (typeof OUTCOMES)[number];

const HOST = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/;
const LISTING = /^[a-z0-9]+(?:-[a-z0-9]+)*\/[A-Za-z0-9_-]{1,40}$/;

export interface ListingCheckEvent {
  outcome: Outcome;
  host: string;
  listing?: string;
}

/** A valid event from the body, or null. */
export function parseListingCheckEvent(body: unknown): ListingCheckEvent | null {
  if (!body || typeof body !== 'object') return null;
  const { outcome, host, listing } = body as Record<string, unknown>;
  if (typeof outcome !== 'string' || !(OUTCOMES as readonly string[]).includes(outcome)) return null;
  const h = typeof host === 'string' ? host.toLowerCase() : '';
  if (h && !HOST.test(h)) return null;
  if (!h && outcome !== 'invalid-url') return null;
  const withListing = outcome === 'recorded' || outcome === 'new';
  if (withListing && (typeof listing !== 'string' || !LISTING.test(listing))) return null;
  return { outcome: outcome as Outcome, host: h, ...(withListing && { listing: listing as string }) };
}

export async function listingCheck(req: Request, env: Env): Promise<Response> {
  const done = new Response(null, { status: 204 });
  // Only from our own pages (browsers send Origin with cross-site POSTs, beacons included).
  if (req.headers.get('Origin') !== siteOrigin(env)) return new Response(null, { status: 403 });
  const text = await req.text().catch(() => '');
  if (text.length > 1000) return new Response(null, { status: 413 });
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return new Response(null, { status: 400 });
  }
  const ev = parseListingCheckEvent(parsed);
  if (!ev) return new Response(null, { status: 400 });
  const ip = req.headers.get('CF-Connecting-IP') ?? 'unknown';
  if (env.EVENT_LIMIT && !(await env.EVENT_LIMIT.limit({ key: `events:${ip}` })).success) return done;
  env.EVENTS?.writeDataPoint({ blobs: [ev.outcome, ev.host, ev.listing ?? ''], doubles: [1], indexes: [ev.outcome] });
  return done;
}
