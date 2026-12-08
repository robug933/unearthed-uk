import { describe, expect, it } from 'vitest';
import { handleContactEmail, isAutomated, replyMime, type IncomingEmail } from '../../worker/src/contact.ts';
import type { Env } from '../../worker/src/env.ts';
import { memoryKv } from './helpers.ts';

const env = (over: Partial<Env> = {}) =>
  ({
    SUBMIT_PAGE: 'https://unearthed.example/guides/submit/online/',
    GITHUB_REPO: 'unearthed-report/uk',
    SESSION_SECRET: 'sss',
    CONTACT_FORWARD_TO: 'maintainer@example.net',
    RATE_LIMIT: memoryKv(),
    ...over,
  }) as unknown as Env;

function mail(headers: Record<string, string> = {}, from = 'buyer@example.com') {
  const seen = { forwarded: [] as string[], replies: [] as { from: string; to: string; raw: string }[], rejected: '' };
  const msg: IncomingEmail = {
    from,
    to: 'contact@unearthed.example',
    headers: new Headers({ Subject: 'A lamp', 'Message-ID': '<abc@example.com>', ...headers }),
    forward: async (to) => void seen.forwarded.push(to),
    reply: async (m) => void seen.replies.push(m as { from: string; to: string; raw: string }),
    setReject: (r) => void (seen.rejected = r),
  };
  return { msg, seen };
}
const make = (from: string, to: string, raw: string) => ({ from, to, raw });

describe('mail to contact@', () => {
  it('is forwarded, and gets one threaded, automatic reply pointing to the forms', async () => {
    const e = env();
    const { msg, seen } = mail();
    expect(await handleContactEmail(msg, e, make)).toEqual({ forwarded: true, replied: true });
    expect(seen.forwarded).toEqual(['maintainer@example.net']);
    const r = seen.replies[0]!;
    expect([r.from, r.to]).toEqual(['contact@unearthed.example', 'buyer@example.com']);
    expect(r.raw).toContain('Subject: Re: A lamp\r\n');
    expect(r.raw).toContain('In-Reply-To: <abc@example.com>\r\n');
    expect(r.raw).toContain('Auto-Submitted: auto-replied\r\n');
    expect(r.raw).toContain('https://github.com/unearthed-report/uk/issues/new?template=correction.yml');
    expect(r.raw).toContain('We don’t act on emails about a product, listing, seller or report.');
    // Once a week per sender.
    const again = mail();
    expect(await handleContactEmail(again.msg, e, make)).toEqual({ forwarded: true, replied: false });
    expect(again.seen.forwarded).toHaveLength(1);
  });

  it('never replies to automated mail, lists or bounces', () => {
    for (const h of [{ 'Auto-Submitted': 'auto-replied' }, { Precedence: 'bulk' }, { 'List-Id': '<x.example>' }] as Record<string, string>[]) expect(isAutomated(mail(h).msg)).toBe(true);
    for (const from of ['mailer-daemon@example.com', 'no-reply@example.com', 'noreply@example.com', '<>']) expect(isAutomated(mail({}, from).msg)).toBe(true);
    expect(isAutomated(mail({ 'Auto-Submitted': 'no' }).msg)).toBe(false);
  });

  it('keeps headers to one line, so a subject can’t add its own', () => {
    // A stand-in: the runtime's Headers wouldn't hold a line break, but don't rely on that.
    const raw: Record<string, string> = { subject: 'Hi\r\nBcc: victim@example.com', 'message-id': '<a@b>\nBcc: x@y' };
    const headers = { get: (k: string) => raw[k.toLowerCase()] ?? null, has: (k: string) => k.toLowerCase() in raw } as unknown as Headers;
    const out = replyMime(env(), { from: 'buyer@example.com', to: 'contact@unearthed.example', headers });
    expect(out.split('\r\n\r\n')[0]).not.toMatch(/^Bcc:/m);
    expect(out).toContain('Subject: Re: Hi Bcc: victim@example.com\r\n');
  });

  it('still forwards when the reply fails, and rejects if there is nowhere to forward', async () => {
    const { msg, seen } = mail();
    msg.reply = async () => Promise.reject(new Error('no'));
    expect(await handleContactEmail(msg, env(), make)).toEqual({ forwarded: true, replied: false });
    expect(seen.forwarded).toHaveLength(1);
    const none = mail();
    expect(await handleContactEmail(none.msg, env({ CONTACT_FORWARD_TO: undefined }), make)).toEqual({ forwarded: false, replied: false });
    expect(none.seen.rejected).not.toBe('');
  });
});
