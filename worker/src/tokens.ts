/**
 * Small HMAC-signed tokens: `base64url(json).base64url(hmac)`. Used for the signed-in session
 * (sent by the site as a Bearer token, so no third-party cookies) and the OAuth state.
 */
import { base64url, fromBase64url, utf8 } from './base64.ts';

async function key(secret: string) {
  return crypto.subtle.importKey('raw', utf8(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

export async function sign(payload: Record<string, unknown>, secret: string, ttlSeconds: number, now = Date.now()): Promise<string> {
  const body = base64url(utf8(JSON.stringify({ ...payload, exp: Math.floor(now / 1000) + ttlSeconds })));
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', await key(secret), utf8(body)));
  return `${body}.${base64url(mac)}`;
}

export async function verify<T extends Record<string, unknown>>(token: string, secret: string, now = Date.now()): Promise<T | null> {
  const [body, mac] = token.split('.');
  if (!body || !mac) return null;
  let ok = false;
  try {
    ok = await crypto.subtle.verify('HMAC', await key(secret), fromBase64url(mac) as BufferSource, utf8(body));
  } catch {
    return null;
  }
  if (!ok) return null;
  try {
    const data = JSON.parse(new TextDecoder().decode(fromBase64url(body))) as T & { exp?: number };
    if (typeof data.exp !== 'number' || data.exp < Math.floor(now / 1000)) return null;
    return data;
  } catch {
    return null;
  }
}

export interface Session extends Record<string, unknown> {
  id: number;
  login: string;
  name: string;
}
