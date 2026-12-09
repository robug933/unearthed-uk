/**
 * Structured logs for Workers Logs (Cloudflare dashboard → Workers & Pages → unearthed → Observability, or
 * `npx wrangler tail --config worker/wrangler.jsonc`). Each line is one JSON object with an
 * `event` name, which Workers Logs indexes, so any field can be filtered on: `event`, `app`
 * (which GitHub App was used), `id` (a submission), `pr`, `delivery` (a webhook delivery, as shown
 * in the App's Recent deliveries on GitHub) and so on.
 *
 * Each line also has a `message`, the one-line summary the Observability list shows, such as
 * `api.refused POST /api/submit 400 code=bad-photo`. It is made from the event and its fields, so
 * it holds nothing the fields don't; a caller can pass its own `message` field instead.
 *
 * Never log email addresses, tokens or other secrets, names, IP addresses, request bodies, or
 * anything a person wrote. GitHub account numbers, references (submission IDs, pull request
 * numbers, commit SHAs, listing IDs), outcomes and counts are fine. The privacy page says so.
 */

export type Level = 'info' | 'warn' | 'error';
export type Value = string | number | boolean | null | undefined | string[] | number[];
export type Fields = Record<string, Value>;

/** Where lines go; tests swap it. Quiet under Vitest unless swapped, so test output stays readable. */
export const logSink: { write: (level: Level, line: Record<string, unknown>) => void } = {
  write(level, line) {
    if ((globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.VITEST) return;
    if (level === 'error') console.error(line);
    else if (level === 'warn') console.warn(line);
    else console.log(line);
  },
};

/** Anything shaped like an email address, in case one turns up in an error message. */
const ADDRESS = /[^\s<>"'@]+@[^\s<>"'@]+\.[^\s<>"'@]+/g;
const scrub = (v: Value): Value =>
  typeof v === 'string' ? v.replace(ADDRESS, '[address]') : Array.isArray(v) ? (v as (string | number)[]).map((x) => (typeof x === 'string' ? x.replace(ADDRESS, '[address]') : x)) as Value : v;

export function log(event: string, fields: Fields = {}, level: Level = 'info'): void {
  const line: Record<string, unknown> = { event };
  for (const [k, v] of Object.entries(fields)) if (v !== undefined) line[k] = scrub(v);
  if (typeof line.message !== 'string') line.message = summarise(event, line);
  logSink.write(level, line);
}

const MESSAGE_MAX = 300;
const FIELD_MAX = 80;
const short = (v: unknown): string => {
  const s = Array.isArray(v) ? v.join(',') : String(v);
  return s.length > FIELD_MAX ? `${s.slice(0, FIELD_MAX - 1)}…` : s;
};

/** `event METHOD path status k=v … — error`: the request first, the error last, everything else between. */
function summarise(event: string, line: Record<string, unknown>): string {
  const parts = [event];
  const { method, path, status, error } = line;
  if (typeof method === 'string' && typeof path === 'string') parts.push(`${method} ${path}`);
  if (typeof status === 'number') parts.push(String(status));
  for (const [k, v] of Object.entries(line)) {
    if (k === 'event' || k === 'error' || (k === 'status' && typeof status === 'number')) continue;
    if ((k === 'method' || k === 'path') && typeof method === 'string' && typeof path === 'string') continue;
    parts.push(`${k}=${short(v)}`);
  }
  let text = parts.join(' ');
  if (error !== undefined) text += ` — ${String(error)}`;
  return text.length > MESSAGE_MAX ? `${text.slice(0, MESSAGE_MAX - 1)}…` : text;
}

/** An error's message, short enough for a log line. */
export const errorText = (e: unknown): string => String((e as Error)?.message ?? e).slice(0, 500);

/** Which GitHub App an installation token belongs to, by App ID (set once per Worker from env). */
const appNames = new Map<string, string>();
export function nameApps(apps: Record<string, string | undefined>): void {
  for (const [name, id] of Object.entries(apps)) if (id) appNames.set(String(id), name);
}
export const appName = (appId: string): string => appNames.get(String(appId)) ?? `app ${appId}`;
