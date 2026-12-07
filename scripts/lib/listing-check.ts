/**
 * Automatic listing checks: is a recorded listing still on sale, and at what price?
 *
 * Shared by the API Worker's daily cron (worker/src/checks.ts, which commits to the repository) and
 * `npm run check:listings` (which edits data/ locally). Pages the marketplace won't show us
 * (captchas, errors, layouts we can't read) are skipped, never recorded as removed.
 */
import { isMap, isSeq, parse as parseYaml, parseDocument, YAMLSeq } from 'yaml';
import { isMarketplaceUrl, type MarketplaceRules } from '../../src/lib/marketplaces.ts';
import type { CheckStatus } from '../../src/lib/schema.ts';
import { extractListingDetails, fetchPage, looksBlocked } from './listing-page.ts';

export const CHECKER = 'unearthed-checker';
/** Record an unchanged listing again after this many days, so the site can say "still on sale on …". */
export const RECHECK_DAYS = 7;
/** A removed listing is looked at again this often, in case it comes back. */
export const REMOVED_RECHECK_DAYS = 30;
/** Take a fresh Wayback snapshot at least this often while a listing is live. */
export const ARCHIVE_DAYS = 30;

export type PageCheck = { status: CheckStatus; priceGbp?: number } | { skip: string };

interface CheckEntry {
  date: string;
  status: CheckStatus;
  price_gbp?: number;
  archive_url?: string;
  by?: string;
  note?: string;
}

const UNAVAILABLE = [
  // Amazon's buy box
  /id=["']availability["'][\s\S]{0,800}?(?:Currently unavailable|We don(?:'|&#39;|&#x27;|’)t know when or if this item will be back)/i,
  // schema.org offers
  /"availability"\s*:\s*"(?:https?:\/\/schema\.org\/)?(?:OutOfStock|Discontinued|SoldOut)"/i,
];
const REMOVED = [/This listing (?:was|has) ended/i, /This item is no longer available/i, /The item you(?:'|’)re looking for is no longer available/i];

/** Pure: what a fetched listing page says. */
export function classifyListingPage(httpStatus: number, html: string, marketplace: string): PageCheck {
  if (httpStatus === 404 || httpStatus === 410) return { status: 'removed' };
  if (looksBlocked(html)) return { skip: 'the marketplace asked for a captcha' };
  if (httpStatus >= 400) return { skip: `the page returned HTTP ${httpStatus}` };
  if (REMOVED.some((r) => r.test(html))) return { status: 'removed' };
  if (UNAVAILABLE.some((r) => r.test(html))) return { status: 'unavailable' };
  const d = extractListingDetails(html, marketplace);
  if (d.title) return { status: 'live', ...(d.priceGbp !== undefined && { priceGbp: d.priceGbp }) };
  return { skip: 'couldn’t read the page' };
}

const days = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);
const latest = (checks: CheckEntry[]) => [...checks].sort((a, b) => a.date.localeCompare(b.date)).at(-1);

/** Worth fetching today? */
export function dueForCheck(checks: CheckEntry[], today: string): boolean {
  const last = latest(checks);
  if (!last) return true;
  if (last.date >= today) return false;
  if (last.status === 'removed') return days(last.date, today) >= REMOVED_RECHECK_DAYS;
  return true;
}

/** The check to append, or null if nothing new is worth recording. */
export function nextCheck(checks: CheckEntry[], found: { status: CheckStatus; priceGbp?: number }, today: string): { check: CheckEntry; changed: boolean } | null {
  const last = latest(checks);
  if (last && last.date >= today) return null;
  const changed =
    !last || last.status !== found.status || (found.priceGbp !== undefined && last.price_gbp !== undefined && found.priceGbp !== last.price_gbp);
  if (!changed && last && days(last.date, today) < RECHECK_DAYS) return null;
  return {
    check: { date: today, status: found.status, ...(found.priceGbp !== undefined && { price_gbp: found.priceGbp }), by: CHECKER },
    changed,
  };
}

/** Snapshot this time? When something changed, or nothing archived recently while it's live. */
export function wantArchive(checks: CheckEntry[], next: { check: CheckEntry; changed: boolean }, today: string): boolean {
  if (next.check.status === 'removed') return false; // nothing left to archive
  if (next.changed) return true;
  const lastArchived = [...checks].filter((c) => c.archive_url).sort((a, b) => a.date.localeCompare(b.date)).at(-1);
  return !lastArchived || days(lastArchived.date, today) >= ARCHIVE_DAYS;
}

/** Append a check to a listing's YAML, keeping comments and layout. */
export function appendCheck(yamlText: string, check: CheckEntry): string {
  const doc = parseDocument(yamlText);
  let checks = doc.get('checks');
  if (!isSeq(checks)) {
    checks = new YAMLSeq();
    doc.set('checks', checks);
  }
  const seq = checks as YAMLSeq;
  seq.flow = false;
  seq.add(doc.createNode(check));
  for (const item of seq.items) if (isMap(item)) item.flow = false;
  return doc.toString({ lineWidth: 100, flowCollectionPadding: false });
}

/**
 * Ask the Wayback Machine to save the page; returns the snapshot URL, or undefined if it didn't
 * (it's slow and rate-limited for anonymous use, so this is best effort).
 */
export async function archivePage(url: string, timeoutMs = 90_000): Promise<string | undefined> {
  const snapshot = /^https:\/\/web\.archive\.org\/web\/\d{14}\//;
  try {
    const res = await fetch(`https://web.archive.org/save/${url}`, { redirect: 'follow', signal: AbortSignal.timeout(timeoutMs), headers: { 'User-Agent': 'unearthed-checker (+https://unearthed.org.uk)' } });
    const loc = res.headers.get('content-location');
    if (loc && /^\/web\/\d{14}\//.test(loc)) return `https://web.archive.org${loc}`;
    if (snapshot.test(res.url)) return res.url;
  } catch {
    // fall through to "did someone archive it today?"
  }
  try {
    const res = await fetch(`https://archive.org/wayback/available?url=${encodeURIComponent(url)}`, { signal: AbortSignal.timeout(15_000) });
    const j = (await res.json()) as { archived_snapshots?: { closest?: { url?: string; timestamp?: string; available?: boolean } } };
    const c = j.archived_snapshots?.closest;
    const today = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    if (c?.available && c.url && c.timestamp?.startsWith(today)) return c.url.replace(/^http:/, 'https:');
  } catch {
    // no snapshot
  }
  return undefined;
}

export interface ListingCheckResult {
  /** `marketplace/listing-id` */
  id: string;
  outcome: 'recorded' | 'unchanged' | 'skipped' | 'not-due';
  /** What the page showed, and the last recorded status before this check. */
  status?: CheckStatus;
  previousStatus?: CheckStatus;
  /** For people: what happened. */
  summary: string;
  /** The listing's new YAML when outcome is "recorded". */
  newText?: string;
}

export interface CheckDeps {
  /** Only https addresses on the listing's own marketplace are fetched, whatever the YAML says. */
  marketplaces: MarketplaceRules[];
  fetchPage?: typeof fetchPage;
  /** Undefined or returning undefined: no snapshot. */
  archive?: (url: string) => Promise<string | undefined>;
}

/** Check one listing, given its YAML. Never throws. */
export async function checkListing(id: string, yamlText: string, today: string, deps: CheckDeps, opts: { force?: boolean } = {}): Promise<ListingCheckResult> {
  let listing: { url?: string; draft?: boolean; checks?: CheckEntry[] };
  try {
    listing = (parseYaml(yamlText) ?? {}) as typeof listing;
  } catch {
    return { id, outcome: 'skipped', summary: 'the YAML doesn’t parse' };
  }
  const checks = listing.checks ?? [];
  if (listing.draft) return { id, outcome: 'not-due', summary: 'draft' };
  if (!listing.url) return { id, outcome: 'skipped', summary: 'no url' };
  if (!opts.force && !dueForCheck(checks, today)) return { id, outcome: 'not-due', summary: 'checked recently' };

  const marketplace = id.split('/')[0]!;
  if (!isMarketplaceUrl(listing.url, marketplace, deps.marketplaces)) return { id, outcome: 'skipped', summary: `not fetched: the url isn't an https address on ${marketplace}` };
  const page = await (deps.fetchPage ?? fetchPage)(listing.url, 15_000);
  if (!page.ok) return { id, outcome: 'skipped', summary: page.message };
  const found = classifyListingPage(page.status, page.html, marketplace);
  if ('skip' in found) return { id, outcome: 'skipped', summary: found.skip };
  const next = nextCheck(checks, found, today);
  const describe = `${found.status}${found.priceGbp !== undefined ? ` £${found.priceGbp.toFixed(2)}` : ''}`;
  const statuses = { status: found.status, ...(latest(checks) && { previousStatus: latest(checks)!.status }) };
  if (!next) return { id, outcome: 'unchanged', summary: `${describe} (no change)`, ...statuses };
  if (deps.archive && wantArchive(checks, next, today)) {
    const archived = await deps.archive(listing.url).catch(() => undefined);
    if (archived) next.check.archive_url = archived;
  }
  return {
    id,
    outcome: 'recorded',
    ...statuses,
    summary: `${describe}${next.changed ? ' (changed)' : ''}${next.check.archive_url ? ', archived' : ''}`,
    newText: appendCheck(yamlText, next.check),
  };
}

/** Oldest-checked first, so a capped run still gets round everything over a few days. */
export function byLastCheck<T extends { text: string }>(items: T[]): T[] {
  const lastDate = (t: string) => {
    try {
      const checks = ((parseYaml(t) ?? {}) as { checks?: CheckEntry[] }).checks ?? [];
      return latest(checks)?.date ?? '';
    } catch {
      return '';
    }
  };
  return items.map((i) => ({ i, d: lastDate(i.text) })).sort((a, b) => a.d.localeCompare(b.d)).map((x) => x.i);
}
