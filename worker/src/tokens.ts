/**
 * Small HMAC-signed tokens: `base64url(json).base64url(hmac)`. Used for the signed-in session
 * (sent by the site as a Bearer token, so no third-party cookies) and the OAuth state.
 *
 * Both kinds share one secret, so every token carries its kind (`typ`) and `verify` only accepts
 * the kind it was asked for. Without that, the OAuth state handed out by /auth/login to anyone
 * would pass as a session.
 */
import { base64url, fromBase64url, utf8 } from './base64.ts';

export type TokenKind = 'session' | 'oauth-state';

async function key(secret: string) {
  return crypto.subtle.importKey('raw', utf8(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

export async function sign(kind: TokenKind, payload: Record<string, unknown>, secret: string, ttlSeconds: number, now = Date.now()): Promise<string> {
  const body = base64url(utf8(JSON.stringify({ ...payload, typ: kind, exp: Math.floor(now / 1000) + ttlSeconds })));
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', await key(secret), utf8(body)));
  return `${body}.${base64url(mac)}`;
}

/** The payload if the token is genuine, unexpired and of the given kind; otherwise null. */
export async function verify(kind: TokenKind, token: string, secret: string, now = Date.now()): Promise<Record<string, unknown> | null> {
  const [body, mac, extra] = token.split('.');
  if (!body || !mac || extra !== undefined) return null;
  let ok = false;
  try {
    ok = await crypto.subtle.verify('HMAC', await key(secret), fromBase64url(mac) as BufferSource, utf8(body));
  } catch {
    return null;
  }
  if (!ok) return null;
  try {
    const data: unknown = JSON.parse(new TextDecoder().decode(fromBase64url(body)));
    if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
    const { typ, exp } = data as { typ?: unknown; exp?: unknown };
    if (typ !== kind) return null;
    if (typeof exp !== 'number' || exp < Math.floor(now / 1000)) return null;
    return data as Record<string, unknown>;
  } catch {
    return null;
  }
}

export interface Session extends Record<string, unknown> {
  id: number;
  login: string;
  name: string;
  /** When the GitHub account was created (ISO time), for the minimum account age. Missing on older sessions. */
  created?: string;
}

/** GitHub logins: 1–39 letters, digits or single hyphens, not starting or ending with a hyphen. */
const GITHUB_LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/;

/** A signed-in session, or null unless the token is a valid session with a real GitHub identity. */
export async function verifySession(token: string, secret: string, now = Date.now()): Promise<Session | null> {
  const data = await verify('session', token, secret, now);
  if (!data) return null;
  const { id, login, name, created } = data;
  if (typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0) return null;
  if (typeof login !== 'string' || !GITHUB_LOGIN.test(login)) return null;
  return {
    id,
    login,
    name: typeof name === 'string' && name.trim() ? name : login,
    ...(typeof created === 'string' && !Number.isNaN(Date.parse(created)) && { created }),
  };
}
