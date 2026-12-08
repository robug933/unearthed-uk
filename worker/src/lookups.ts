/**
 * Every request the Worker makes to a marketplace (pages and official APIs) or the Wayback
 * Machine, with how it went and how long it took, so we can see when a marketplace starts blocking
 * us and how slow lookups are. Each is a data point in Workers Analytics Engine (dataset
 * `unearthed_lookups`, kept 3 months):
 *   blob1 caller ("lookup": the online form; "check": the daily check), blob2 marketplace,
 *   blob3 what (listing, seller, token, archive), blob4 via (page, api, wayback), blob5 outcome;
 *   double1 milliseconds, double2 HTTP status (0: no response); index marketplace.
 * Nothing about the person who asked, and no URLs. Query it with `npm run stats:lookups`.
 */
import type { LookupContext, LookupEvent } from '../../scripts/lib/marketplaces/index.ts';
import type { Env } from './env.ts';

export function recordLookup(env: Env, e: LookupEvent) {
  env.LOOKUPS?.writeDataPoint({
    blobs: [e.caller, e.marketplace, e.what, e.via, e.outcome],
    doubles: [Math.max(0, Math.round(e.ms)), e.httpStatus],
    indexes: [e.marketplace],
  });
}

/** The context for reading listings from the Worker: recorded, with the API keys it has. */
export function lookupContext(env: Env, caller: LookupContext['caller'], extra: Partial<LookupContext> = {}): LookupContext {
  return {
    caller,
    record: (e) => recordLookup(env, e),
    ...(env.EBAY_CLIENT_ID && env.EBAY_CLIENT_SECRET && { credentials: { ebay: { clientId: env.EBAY_CLIENT_ID, clientSecret: env.EBAY_CLIENT_SECRET } } }),
    ...extra,
  };
}
