import { afterEach, describe, expect, it, vi } from 'vitest';
import { healthRequest, lateJobs, raiseProblems, readHealth, recordRuns } from '../../worker/src/health.ts';
import type { Env, KVLike } from '../../worker/src/env.ts';
import type { SubmissionRecord } from '../../worker/src/tracking.ts';

const memoryKv = (): KVLike => {
  const m = new Map<string, string>();
  return { get: async (k) => m.get(k) ?? null, put: async (k, v) => void m.set(k, v) };
};
const at = (iso: string) => new Date(iso);

describe('health', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('records runs, starting a new job’s clock at once, and says which are late', async () => {
    const kv = memoryKv();
    const h = await recordRuns(kv, ['cron'], at('2026-12-09T05:17:00Z'));
    expect(h).toEqual({ cron: '2026-12-09T05:17:00.000Z', listingChecks: '2026-12-09T05:17:00.000Z', watchDigest: '2026-12-09T05:17:00.000Z' });
    await recordRuns(kv, ['cron', 'listingChecks'], at('2026-12-09T06:17:00Z'));
    const later = await readHealth(kv);
    expect(later.watchDigest).toBe('2026-12-09T05:17:00.000Z');
    expect(lateJobs(later, at('2026-12-09T07:17:00Z'))).toEqual([]);
    expect(lateJobs(later, at('2026-12-09T08:30:00Z'))).toEqual(['cron']);
    expect(lateJobs(later, at('2026-12-10T08:30:00Z'))).toEqual(['cron', 'listingChecks', 'watchDigest']);
    expect(lateJobs({})).toEqual(['cron', 'listingChecks', 'watchDigest']);
  });

  it('answers 503 when a job is late, with only times and the commit', async () => {
    const kv = memoryKv();
    const env = { TRACKING: kv, GIT_COMMIT: 'abc1234' } as unknown as Env;
    expect((await healthRequest(new Request('https://x/api/health'), env)).status).toBe(503);
    await recordRuns(kv, ['cron']);
    const res = await healthRequest(new Request('https://x/api/health'), env);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, late: [], commit: 'abc1234' });
  });

  it('opens an issue for submissions waiting too long for review, and for a daily job that hasn’t run', async () => {
    const posted: { title: string; body: string; labels: string[] }[] = [];
    vi.stubGlobal('fetch', async (_input: string, init: RequestInit = {}) => {
      if ((init.method ?? 'GET') === 'GET') return new Response('[]');
      posted.push(JSON.parse(String(init.body)));
      return new Response(JSON.stringify({ number: 80, html_url: 'https://github.com/x/y/issues/80' }));
    });
    const now = at('2026-12-20T12:00:00Z');
    const rec = (id: string, prOpenedAt: string, n: number) =>
      ({ id, state: 'open', createdAt: prOpenedAt, prOpenedAt, pr: { number: n, url: '' } }) as SubmissionRecord;
    const env = { GITHUB_REPO: 'unearthed-report/uk', REVIEW_ALERT_DAYS: '7' } as unknown as Env;
    const raised = await raiseProblems(env, async () => 't', {
      now,
      health: { cron: '2026-12-20T11:17:00Z', listingChecks: '2026-12-18T05:40:00Z', watchDigest: '2026-12-19T17:10:00Z' },
      active: [rec('2026-12-01-aaaa', '2026-12-01T00:00:00Z', 60), rec('2026-12-18-bbbb', '2026-12-18T00:00:00Z', 70)],
    });
    expect(raised).toEqual(['Submissions waiting for review for over 7 days', 'The daily listing check hasn’t run for over a day']);
    expect(posted[0]!.labels).toEqual(['health']);
    expect(posted[0]!.body).toContain('#60 (submission `2026-12-01-aaaa`): 19d 12h');
    expect(posted[0]!.body).not.toContain('#70');
  });

  it('asks GitHub nothing when all is well', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const env = { GITHUB_REPO: 'unearthed-report/uk' } as unknown as Env;
    const now = new Date();
    const h = { cron: now.toISOString(), listingChecks: now.toISOString(), watchDigest: now.toISOString() };
    expect(await raiseProblems(env, async () => 't', { now, health: h, active: [] })).toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
  });
});
