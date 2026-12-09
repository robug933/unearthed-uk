import { afterEach, describe, expect, it, vi } from 'vitest';
import { isEmail, sendEmail } from '../../worker/src/email.ts';
import { duration, gauge, log, logSink, setupLogging } from '../../worker/src/log.ts';
import { measureInProgress, type SubmissionRecord } from '../../worker/src/tracking.ts';
import type { Env } from '../../worker/src/env.ts';
import {
  addressHash,
  askToWatch,
  confirmWatch,
  describeChanges,
  fingerprint,
  sendWatchDigest,
  stopKey,
  stopRequest,
  stopWatching,
  watchRequest,
  type ApiProduct,
} from '../../worker/src/watch.ts';

function kv() {
  const store = new Map<string, { value: string; metadata?: unknown }>();
  return {
    store,
    get: async (k: string) => store.get(k)?.value ?? null,
    put: async (k: string, value: string, o: { metadata?: unknown } = {}) => void store.set(k, { value, metadata: o.metadata }),
    delete: async (k: string) => void store.delete(k),
    list: async ({ prefix }: { prefix: string }) => ({
      keys: [...store].filter(([k]) => k.startsWith(prefix)).map(([name, v]) => ({ name, metadata: v.metadata })),
      list_complete: true,
    }),
  };
}

type Mail = { to: string; subject: string; text: string; headers?: Record<string, string> };

function env(over: Partial<Env> = {}) {
  const mail: Mail[] = [];
  const e = {
    SUBMIT_PAGE: 'https://example.org/unearthed/guides/submit/online/',
    API_URL: 'https://api.example.org',
    SESSION_SECRET: 'sss',
    RATE_LIMIT: kv(),
    WATCHES: kv(),
    EMAIL: { send: async (m: Mail) => (mail.push(m), { messageId: 'm' }) },
    ...over,
  } as unknown as Env & { WATCHES: ReturnType<typeof kv> };
  return { env: e, mail };
}

const lamp: ApiProduct = {
  slug: 'example-lamp',
  name: 'Black metal desk lamp',
  page: 'https://example.org/unearthed/products/example-lamp/',
  status: 'on-sale',
  listing_count: 1,
  report_count: 1,
};

const tokenFrom = (text: string) => new URLSearchParams(text.match(/#(confirm=[^\s]+)/)![1]).get('confirm')!;

afterEach(() => vi.unstubAllGlobals());

describe('sending email', () => {
  it('fails quietly: no binding, switched off, an error, or the daily cap', async () => {
    const msg = { to: 'a@example.com', subject: 'Hi', text: 'Hello' };
    expect(await sendEmail(env({ EMAIL: undefined }).env, msg)).toBe(false);
    expect(await sendEmail(env({ EMAIL_ENABLED: '0' }).env, msg)).toBe(false);
    const failing = env({ EMAIL: { send: () => Promise.reject(Object.assign(new Error('no'), { code: 'E_DELIVERY_FAILED' })) } });
    expect(await sendEmail(failing.env, msg)).toBe(false);
    const capped = env({ EMAIL_DAILY_LIMIT: '2' });
    expect([await sendEmail(capped.env, msg), await sendEmail(capped.env, msg), await sendEmail(capped.env, msg)]).toEqual([true, true, false]);
    expect(capped.mail).toHaveLength(2);
  });

  it('sends again without the unsubscribe headers if the service refuses them', async () => {
    const sent: Mail[] = [];
    const e = env({
      EMAIL: {
        send: async (m: Mail) => {
          if (m.headers) throw Object.assign(new Error('no'), { code: 'E_HEADER_NOT_ALLOWED' });
          sent.push(m);
          return { messageId: 'm' };
        },
      },
    });
    expect(await sendEmail(e.env, { to: 'a@example.com', subject: 'Hi\r\nBcc: x', text: 'Hello', unsubscribe: 'https://api.example.org/stop' })).toBe(true);
    expect(sent[0]!.subject).toBe('Hi Bcc: x');
  });

  it('accepts ordinary addresses only', () => {
    expect(isEmail('someone@example.co.uk')).toBe(true);
    for (const bad of ['', 'someone', 'a@b', 'a b@example.com', '<a@example.com>', 'a@example.com, b@example.com']) expect(isEmail(bad)).toBe(false);
  });
});

describe('logging', () => {
  it('records what happened, never the address or what was written', async () => {
    const lines: Record<string, unknown>[] = [];
    const write = logSink.write;
    logSink.write = (level, line) => void lines.push({ level, ...line });
    try {
      log('test', { kept: 1, dropped: undefined });
      expect(lines[0]).toEqual({ level: 'info', event: 'test', kept: 1, message: 'test kept=1' });
      const { env: e, mail } = env();
      await askToWatch(e, 'someone@example.com', lamp);
      await confirmWatch(e, tokenFrom(mail[0]!.text));
      await sendEmail(env({ EMAIL: { send: () => Promise.reject(new Error('to someone@example.com')) } }).env, { to: 'someone@example.com', subject: 'Hi', text: 'Private words', kind: 'test' });
      expect(lines.map((l) => l.event)).toEqual(['test', 'email.sent', 'email.not-sent']);
      expect(lines[1]).toMatchObject({ kind: 'watch-confirm' });
      const all = JSON.stringify(lines);
      expect(all).not.toContain('Private words');
      expect(all).not.toContain('Hi');
      expect(all).not.toContain('example.com');
      expect(lines[2]).toMatchObject({ error: 'to [address]' });
      expect(lines[1]!.message).toBe('Product example-lamp: watch-confirm email sent [email.sent]');
      expect(lines[2]!.message).toBe('test email not sent: to [address] [email.not-sent]');
      log('submission.pr-opened', { app: 'submission', id: '2026-12-08-ymtf', pr: 66, attempt: 1 });
      expect(lines[3]!.message).toBe('Submission 2026-12-08-ymtf: opened PR #66 (attempt 1) [submission.pr-opened]');
      log('api.error', { method: 'POST', path: '/api/submit', error: 'boom for a@b.com', github: 500 });
      expect(lines[4]!.message).toBe('POST /api/submit: unexpected error (GitHub 500): boom for [address] [api.error]');
      log('mine', { message: 'Hand-written', n: 2 });
      expect(lines[5]!.message).toBe('Hand-written');
      expect(duration(95_000)).toBe('1m 35s');
      expect(duration(90_000_000)).toBe('1d 1h');
    } finally {
      logSink.write = write;
    }
  });
});

describe('counting events', () => {
  it('counts each event with its outcome and time, and nothing that identifies anyone', () => {
    const points: { blobs?: string[]; doubles?: number[]; indexes?: string[] }[] = [];
    setupLogging({ METRICS: { writeDataPoint: (p) => void points.push(p) } });
    try {
      log('submission.pr-opened', { app: 'submission', id: '2026-12-08-ymtf', pr: 66, attempt: 1, ms: 1234.4 });
      log('api.refused', { method: 'POST', path: '/api/submit', status: 400, code: 'bad-photo' });
      log('email.not-sent', { kind: 'watch-confirm', about: 'Product x', error: 'to someone@example.com' }, 'warn');
      log('review.checked', { app: 'review', pr: 1, ok: false, title: 'Needs a review' });
      expect(points).toEqual([
        { blobs: ['submission.pr-opened', 'info', 'submission', ''], doubles: [1234], indexes: ['submission.pr-opened'] },
        { blobs: ['api.refused', 'info', '', 'bad-photo'], doubles: [0], indexes: ['api.refused'] },
        { blobs: ['email.not-sent', 'warn', '', 'watch-confirm'], doubles: [0], indexes: ['email.not-sent'] },
        { blobs: ['review.checked', 'info', 'review', 'failed'], doubles: [0], indexes: ['review.checked'] },
      ]);
      points.length = 0;
      gauge('submissions.in-progress', 'open', 3, 5000.4);
      expect(points).toEqual([{ blobs: ['submissions.in-progress', 'gauge', '', 'open'], doubles: [5000, 3], indexes: ['submissions.in-progress'] }]);
      setupLogging({ METRICS: { writeDataPoint: () => { throw new Error('down'); } } });
      expect(() => log('test')).not.toThrow();
    } finally {
      setupLogging({});
    }
  });
});

describe('measuring submissions in progress', () => {
  it('counts each state, and how long the oldest has waited (in review: since its PR opened)', () => {
    const r = (state: SubmissionRecord['state'], createdAt: string, prOpenedAt?: string) => ({ state, createdAt, prOpenedAt }) as SubmissionRecord;
    const now = new Date('2026-12-09T12:00:00Z');
    expect(
      measureInProgress([r('open', '2026-12-01T00:00:00Z', '2026-12-08T12:00:00Z'), r('open', '2026-12-09T10:00:00Z'), r('queued', '2026-12-09T11:00:00Z')], now),
    ).toEqual({
      queued: { count: 1, oldestMs: 3600_000 },
      waiting: { count: 0, oldestMs: 0 },
      open: { count: 2, oldestMs: 86_400_000 },
      failed: { count: 0, oldestMs: 0 },
    });
  });
});

describe('watching a product', () => {
  it('needs the emailed link confirmed, and keys never hold the address', async () => {
    const { env: e, mail } = env();
    expect(await askToWatch(e, 'Someone@Example.com', lamp)).toBe('sent');
    expect(mail[0]!.to).toBe('someone@example.com');
    expect(mail[0]!.text).toContain('https://example.org/unearthed/alerts/#confirm=');
    // Nothing is watched until the link is used.
    expect([...e.WATCHES.store.keys()].some((k) => k.startsWith('w:'))).toBe(false);
    expect(await confirmWatch(e, 'not-a-real-token-at-all')).toBeNull();
    expect(await confirmWatch(e, tokenFrom(mail[0]!.text))).toEqual({ product: 'example-lamp' });
    expect(await confirmWatch(e, tokenFrom(mail[0]!.text))).toBeNull(); // used
    const h = await addressHash(e, 'someone@example.com');
    expect(await e.WATCHES.get(`w:example-lamp:${h}`)).toBe('someone@example.com');
    expect([...e.WATCHES.store.keys()].join(' ')).not.toContain('example.com');
  });

  it('sends at most 3 confirmation emails a day to one address, without saying so', async () => {
    const { env: e, mail } = env();
    for (let i = 0; i < 5; i++) expect(await askToWatch(e, 'someone@example.com', lamp)).toBe('sent');
    expect(mail).toHaveLength(3);
    expect(await askToWatch(e, 'nope', lamp)).toBe('invalid-email');
    expect(await askToWatch(e, 'someone@example.com', undefined)).toBe('unknown-product');
  });

  it('emails a digest of what changed, once per address, and only after a product was first seen', async () => {
    const { env: e, mail } = env();
    await askToWatch(e, 'someone@example.com', lamp);
    await confirmWatch(e, tokenFrom(mail[0]!.text));
    mail.length = 0;
    expect(await sendWatchDigest(e, [lamp])).toEqual({ changed: 0, emails: 0 }); // first sight: remembered only
    expect(await sendWatchDigest(e, [lamp])).toEqual({ changed: 0, emails: 0 });
    const changed = { ...lamp, report_count: 3, status: 'removed' as const };
    expect(await sendWatchDigest(e, [changed])).toEqual({ changed: 1, emails: 1 });
    expect(mail[0]).toMatchObject({ to: 'someone@example.com', subject: 'Update: Black metal desk lamp' });
    expect(mail[0]!.text).toContain('2 new reports published.');
    expect(mail[0]!.text).toContain('No longer on sale');
    expect(mail[0]!.text).toContain('https://example.org/unearthed/alerts/#stop=');
    expect(mail[0]!.headers?.['List-Unsubscribe']).toMatch(/^<https:\/\/api\.example\.org\/api\/watch\/stop\?h=/);
    expect(await sendWatchDigest(e, [changed])).toEqual({ changed: 0, emails: 0 });
  });

  it('describes changes without ever calling a product safe', () => {
    const before = fingerprint(lamp);
    expect(describeChanges(before, before)).toEqual([]);
    const lines = describeChanges({ ...before, status: 'removed' }, { ...before, status: 'on-sale', listings: 2, checked: '2026-12-01' });
    expect(lines).toEqual([
      'Found on 1 more listing.',
      'Back on sale.',
      'Checked on 2026-12-01: no problems found. (That’s one buyer’s unit, not a safety certificate.)',
    ]);
    expect(lines.join(' ')).not.toMatch(/\bsafe\b/i);
  });

  it('stops everything and forgets the address, with the right key only', async () => {
    const { env: e, mail } = env();
    for (const p of [lamp, { ...lamp, slug: 'other', name: 'Other' }]) {
      await askToWatch(e, 'someone@example.com', p);
      await confirmWatch(e, tokenFrom(mail.at(-1)!.text));
    }
    const h = await addressHash(e, 'someone@example.com');
    expect(await stopWatching(e, h, 'f'.repeat(32))).toBe(false);
    expect(await stopWatching(e, h, await stopKey(e, h), 'other')).toBe(true);
    expect(await e.WATCHES.get(`w:other:${h}`)).toBeNull();
    expect(await e.WATCHES.get(`w:example-lamp:${h}`)).toBe('someone@example.com');
    // One-click unsubscribe from a mail client: a POST with the key in the query string.
    const url = new URL(`https://api.example.org/api/watch/stop?h=${h}&k=${await stopKey(e, h)}`);
    expect((await stopRequest(new Request(url, { method: 'POST', body: 'List-Unsubscribe=One-Click' }), e, url)).status).toBe(200);
    expect([...e.WATCHES.store.keys()].filter((k) => k.startsWith('w:') || k.startsWith('a:'))).toEqual([]);
  });

  it('only takes requests from the site, and says nothing about who is subscribed', async () => {
    const { env: e } = env();
    const req = (origin: string, body: unknown) =>
      new Request('https://api.example.org/api/watch', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const find = async (slug: string) => (slug === lamp.slug ? lamp : undefined);
    expect((await watchRequest(req('https://evil.example', { email: 'a@example.com', product: 'example-lamp' }), e, find)).status).toBe(403);
    expect((await watchRequest(req('https://example.org', { email: 'a@example.com', product: 'example-lamp' }), e, find)).status).toBe(202);
    expect((await watchRequest(req('https://example.org', { email: 'a@example.com', product: 'nope' }), e, find)).status).toBe(400);
    expect((await watchRequest(req('https://example.org', { email: 'a@example.com', product: 'example-lamp' }), { ...e, EMAIL: undefined }, find)).status).toBe(503);
  });
});
