/**
 * Date arithmetic and the numbers the site leads with. Pure functions, no I/O, so they are
 * easy to test. Dates are `YYYY-MM-DD` strings, treated as UTC calendar days.
 */
import type { Check, CheckStatus } from './schema.ts';

const DAY_MS = 86_400_000;

export function dayNumber(date: string): number {
  const ms = Date.parse(`${date}T00:00:00Z`);
  if (Number.isNaN(ms)) throw new Error(`Not a YYYY-MM-DD date: ${date}`);
  return Math.floor(ms / DAY_MS);
}

/** Whole days from `from` to `to` (negative if `to` is earlier). */
export function daysBetween(from: string, to: string): number {
  return dayNumber(to) - dayNumber(from);
}

export function todayIso(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

export function minDate(dates: Iterable<string | undefined>): string | undefined {
  let min: string | undefined;
  for (const d of dates) if (d && (!min || d < min)) min = d;
  return min;
}

export function maxDate(dates: Iterable<string | undefined>): string | undefined {
  let max: string | undefined;
  for (const d of dates) if (d && (!max || d > max)) max = d;
  return max;
}

export function median(values: number[]): number | undefined {
  if (values.length === 0) return undefined;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

export type ListingStatus = CheckStatus | 'unknown';

export interface ListingMetrics {
  /** Status at the most recent check, or `unknown` if never checked. */
  status: ListingStatus;
  lastChecked?: string;
  lastConfirmedLive?: string;
  /** The first check that found it removed, after the last time it was seen live. */
  removedOn?: string;
  /**
   * Days from first report to the removal being seen. An upper bound: it was removed some time
   * between the last live check and this date.
   */
  daysToRemoval?: number;
  /** Days from first report to `today`, while the listing is still live. */
  daysOnSaleSinceReported?: number;
}

/**
 * @param checks       the listing's sightings, in any order
 * @param firstReported the date it was first reported to the marketplace or Trading Standards
 * @param today        build date, so results are reproducible
 */
export function listingMetrics(checks: Check[], firstReported: string | undefined, today: string): ListingMetrics {
  const sorted = [...checks].sort((a, b) => a.date.localeCompare(b.date));
  const last = sorted.at(-1);
  const status: ListingStatus = last?.status ?? 'unknown';
  const lastConfirmedLive = maxDate(sorted.filter((c) => c.status === 'live').map((c) => c.date));

  const m: ListingMetrics = { status, lastChecked: last?.date, lastConfirmedLive };

  if (status === 'removed') {
    m.removedOn = sorted.find((c) => c.status === 'removed' && (!lastConfirmedLive || c.date > lastConfirmedLive))?.date;
    if (firstReported && m.removedOn) m.daysToRemoval = Math.max(0, daysBetween(firstReported, m.removedOn));
  }
  if (status === 'live' && firstReported) {
    m.daysOnSaleSinceReported = Math.max(0, daysBetween(firstReported, today));
  }
  return m;
}
