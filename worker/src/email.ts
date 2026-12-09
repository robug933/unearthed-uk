/**
 * Sending email through Cloudflare Email Service (the `EMAIL` send_email binding), from the
 * sending subdomain noreply.unearthed.org.uk (infra/cloudflare.tf).
 *
 * Email is optional, like AI: `sendEmail` never throws. With no binding, EMAIL_ENABLED "0", the
 * daily cap reached, a timeout or any error, it returns false and nothing waits on it.
 *
 * Addresses live only in KV (see notify.ts and watch.ts): never in git, pull requests or logs.
 */
import { log } from './log.ts';
import type { Env, KVLike } from './env.ts';

export interface EmailBinding {
  send(message: {
    to: string;
    from: string | { email: string; name: string };
    subject: string;
    text: string;
    html?: string;
    headers?: Record<string, string>;
  }): Promise<{ messageId: string }>;
}

export interface OutgoingEmail {
  to: string;
  subject: string;
  /** Plain text. Every email is plain text: nothing to render, nothing to track. */
  text: string;
  /** One-click unsubscribe (RFC 8058): a URL that takes a POST. Also added to the footer by the caller. */
  unsubscribe?: string;
  /** What kind of email, for the logs (never the address). */
  kind?: string;
  /** What it's about, for the logs: "Submission <id>", "Product <slug>" (never the address). */
  about?: string;
}

const SEND_TIMEOUT_MS = 10_000;
export const DEFAULT_FROM = 'updates@noreply.unearthed.org.uk';

/** Very loose on purpose: the mail server is the real judge. One address, no spaces or angle brackets. */
export const EMAIL_PATTERN = /^[^\s@<>(),;:"[\]]{1,64}@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;
export const normaliseEmail = (s: string) => s.trim().toLowerCase();
export const isEmail = (s: string) => s.length <= 254 && EMAIL_PATTERN.test(s);

export const emailEnabled = (env: Env) => !!env.EMAIL && env.EMAIL_ENABLED !== '0';

/** Count one email against today's cap; false when the cap is reached. */
async function underDailyCap(kv: KVLike | undefined, cap: number, now: Date): Promise<boolean> {
  if (!kv) return true;
  const key = `email-sent:${now.toISOString().slice(0, 10)}`;
  const sent = Number((await kv.get(key)) ?? 0);
  if (sent >= cap) return false;
  await kv.put(key, String(sent + 1), { expirationTtl: 2 * 86_400 });
  return true;
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return Promise.race([p, new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), ms))]);
}

/** Send one email. True if Cloudflare accepted it. Never throws. */
export async function sendEmail(env: Env, mail: OutgoingEmail, now = new Date()): Promise<boolean> {
  if (!emailEnabled(env)) return false;
  try {
    if (!(await underDailyCap(env.RATE_LIMIT, Number(env.EMAIL_DAILY_LIMIT || 500), now))) {
      log('email.cap-reached', { kind: mail.kind, about: mail.about }, 'warn');
      return false;
    }
    const message = {
      to: mail.to,
      from: { email: env.EMAIL_FROM || DEFAULT_FROM, name: 'Unearthed' },
      subject: mail.subject.replace(/[\r\n]+/g, ' ').slice(0, 200),
      text: mail.text,
      ...(mail.unsubscribe && {
        headers: { 'List-Unsubscribe': `<${mail.unsubscribe}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
      }),
    };
    try {
      await withTimeout(env.EMAIL!.send(message), SEND_TIMEOUT_MS);
    } catch (e) {
      // If the service won't take the unsubscribe headers, the link in the footer still works.
      const code = (e as { code?: string }).code;
      if (!message.headers || (code !== 'E_HEADER_NOT_ALLOWED' && code !== 'E_HEADERS_TOO_MANY')) throw e;
      const { headers: _dropped, ...plain } = message;
      await withTimeout(env.EMAIL!.send(plain), SEND_TIMEOUT_MS);
    }
    log('email.sent', { kind: mail.kind, about: mail.about });
    return true;
  } catch (e) {
    // The code only: never the address.
    log('email.not-sent', { kind: mail.kind, about: mail.about, error: (e as { code?: string }).code ?? (e as Error).message ?? 'error' }, 'warn');
    return false;
  }
}

/** The footer every email ends with. */
export function footer(lines: string[]): string {
  return ['', '--', ...lines, 'Unearthed: https://unearthed.org.uk/', 'This address does not take replies.'].join('\n');
}

/** HMAC-SHA256 of `message` with the Worker's session secret, as lower-case hex. */
export async function hmacHex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message)));
  return [...sig].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Compare two strings in time that doesn't depend on where they differ. */
export function sameString(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export function randomToken(bytes = 18): string {
  const b = crypto.getRandomValues(new Uint8Array(bytes));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** A page on the site, from SUBMIT_PAGE (…/guides/submit/online/). */
export const sitePage = (env: Env, path: string) => new URL(`../../../${path.replace(/^\/+/, '')}`, env.SUBMIT_PAGE).href;
