import fs from 'node:fs';
import path from 'node:path';
import { generateKeyPairSync, createPublicKey, verify as nodeVerify } from 'node:crypto';
import exifr from 'exifr';
import sharp from 'sharp';
import { parse as parseYaml } from 'yaml';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { workerDataJson, workerData } from '../../scripts/lib/worker-data.ts';
import { validateData } from '../../scripts/lib/validate-data.ts';
import { appJwt, pemToPkcs8 } from '../../worker/src/github.ts';
import { stripJpegMetadata } from '../../worker/src/jpeg.ts';
import { planSubmission, submissionSchema, SubmissionError, type RepoReader } from '../../worker/src/submission.ts';
import { sign, verify } from '../../worker/src/tokens.ts';
import { resetCapacityCache } from '../../worker/src/capacity.ts';
import { fixtureWithOverlay } from './helpers.ts';

const FIXTURE = path.resolve('tests/fixtures/valid');
const user = { id: 42, login: 'octo', name: 'Octo Cat' };
const fixtureRepo = (dir: string): RepoReader => ({
  read: async (p) => {
    const f = path.join(dir, p.replace(/^data\//, ''));
    return fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : null;
  },
});

describe('worker data', () => {
  it('is up to date with data/ (run npm run worker:data)', () => {
    expect(fs.readFileSync('worker/src/generated/data.json', 'utf8')).toBe(workerDataJson(path.resolve('data')));
  });
});

describe('signed tokens', () => {
  it('round-trips, and rejects tampering and expiry', async () => {
    const t = await sign({ ...user }, 'secret', 60, 1_000_000);
    expect(await verify(t, 'secret', 1_000_000)).toMatchObject(user);
    expect(await verify(t, 'other', 1_000_000)).toBeNull();
    expect(await verify(t.replace(/^./, 'x'), 'secret', 1_000_000)).toBeNull();
    expect(await verify(t, 'secret', 1_000_000 + 61_000)).toBeNull();
    expect(await verify('garbage', 'secret')).toBeNull();
  });
});

describe('GitHub App JWT', () => {
  it.each(['pkcs1', 'pkcs8'] as const)('signs with a %s key', async (type) => {
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const pem = privateKey.export({ type, format: 'pem' }).toString();
    const jwt = await appJwt('123', pem.replace(/\n/g, '\\n'), 1_700_000_000_000);
    const [h, p, s] = jwt.split('.');
    expect(JSON.parse(Buffer.from(p!, 'base64url').toString())).toEqual({ iat: 1_699_999_940, exp: 1_700_000_540, iss: '123' });
    expect(nodeVerify('sha256', Buffer.from(`${h}.${p}`), createPublicKey(privateKey), Buffer.from(s!, 'base64url'))).toBe(true);
    expect(pemToPkcs8(pem)[0]).toBe(0x30);
  });
});

describe('JPEG metadata stripping', () => {
  it('removes EXIF and GPS but keeps a decodable image', async () => {
    const withGps = await sharp({ create: { width: 64, height: 48, channels: 3, background: '#c33' } })
      .jpeg()
      .withExif({ IFD0: { Make: 'PhoneCo', ImageDescription: 'my house' }, IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '51/1 30/1 0/1' } })
      .toBuffer();
    expect(await exifr.parse(withGps)).toMatchObject({ Make: 'PhoneCo' });
    const clean = stripJpegMetadata(new Uint8Array(withGps));
    expect(await exifr.parse(Buffer.from(clean)).catch(() => undefined)).toBeUndefined();
    expect(Buffer.from(clean).includes('PhoneCo')).toBe(false);
    expect(await sharp(clean).metadata()).toMatchObject({ width: 64, height: 48, format: 'jpeg' });
  });

  it('rejects files that are not JPEGs', () => {
    expect(() => stripJpegMetadata(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toThrow(/not a JPEG/);
  });
});

describe('web submission', () => {
  const data = workerData(FIXTURE);
  const base = {
    listingUrl: 'https://www.amazon.co.uk/Some-Lamp/dp/B0WEBLAMP1/ref=sr_1_1?keywords=lamp',
    listing: { title: 'Web Lamp, Metal, UK Plug', soldBy: 'third-party', fulfilledBy: 'seller', sellerName: 'Web Seller', sellerId: 'A9WEBSELLER' },
    product: { name: 'Metal lamp sold as WL1', category: 'lamp', summary: 'A metal lamp.', modelCodes: ['WL1'] },
    markings: ['CE'],
    findings: [{ hazard: 'no-earth-connection', description: 'The earth pin is plastic.', photos: [0] }],
    photos: [{ caption: 'The plug, opened.', kind: 'plug' }],
    actions: [{ date: '2026-12-01', to: 'marketplace', organisation: 'Amazon UK customer service', outcome: 'pending' }],
    account: 'I bought it and opened the plug.',
    credit: 'github',
    confirmPublic: true,
  };

  it('builds files that pass the validator', async () => {
    const plan = await planSubmission(submissionSchema.parse(base), user, { data, repo: fixtureRepo(FIXTURE), dataPath: 'data', today: '2026-12-07', suffix: 'web1' });
    expect(plan.files.map((f) => f.path).sort()).toEqual([
      'data/listings/amazon-uk/B0WEBLAMP1.yaml',
      'data/products/web-lamp-wl1.yaml',
      'data/reports/2026/2026-12-07-web1/report.md',
      'data/sellers/amazon-uk/A9WEBSELLER.yaml',
    ]);
    expect(plan.photoPaths).toEqual(['data/reports/2026/2026-12-07-web1/photos/01-plug-the-plug-opened.jpg']);
    const report = plan.files.find((f) => f.path.endsWith('report.md'))!.content;
    expect(report).toContain('submitted_by: "@octo"');
    expect(report).not.toContain('TODO');

    const dir = fixtureWithOverlay();
    try {
      for (const f of plan.files) {
        const target = path.join(dir, f.path.replace(/^data\//, ''));
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, f.content);
      }
      const photo = path.join(dir, plan.photoPaths[0]!.replace(/^data\//, ''));
      fs.mkdirSync(path.dirname(photo), { recursive: true });
      fs.writeFileSync(photo, await sharp({ create: { width: 1200, height: 900, channels: 3, background: '#888' } }).jpeg().toBuffer());
      const r = await validateData(dir, { checkPhotos: true });
      expect(r.issues.filter((i) => i.level === 'error')).toEqual([]);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('adds only a report when the listing is already recorded', async () => {
    const listingFile = fs.readdirSync(path.join(FIXTURE, 'listings/amazon-uk'))[0]!;
    const asin = listingFile.replace(/\.yaml$/, '');
    const { listing: _l, product: _p, ...rest } = base;
    const plan = await planSubmission(submissionSchema.parse({ ...rest, listingUrl: `https://www.amazon.co.uk/dp/${asin}`, credit: 'anonymous' }), user, {
      data,
      repo: fixtureRepo(FIXTURE),
      dataPath: 'data',
      today: '2026-12-07',
      suffix: 'web2',
    });
    expect(plan.files.map((f) => f.path)).toEqual(['data/reports/2026/2026-12-07-web2/report.md']);
    expect(plan.lookup.existing?.product).toBe((parseYaml(fs.readFileSync(path.join(FIXTURE, 'listings/amazon-uk', listingFile), 'utf8')) as { product: string }).product);
    expect(plan.files[0]!.content).toContain('submitted_by: anonymous');
  });

  it('asks for listing details when the listing is new', async () => {
    const { listing: _l, product: _p, ...rest } = base;
    await expect(
      planSubmission(submissionSchema.parse(rest), user, { data, repo: fixtureRepo(FIXTURE), dataPath: 'data', today: '2026-12-07', suffix: 'web3' }),
    ).rejects.toMatchObject({ code: 'needs-listing-details' });
  });

  it('requires a description and a photo for every problem, and an account', () => {
    expect(submissionSchema.safeParse({ ...base, findings: [{ hazard: 'no-earth-connection', description: 'x', photos: [] }] }).success).toBe(false);
    expect(submissionSchema.safeParse({ ...base, findings: [{ hazard: 'no-earth-connection', description: ' ', photos: [0] }] }).success).toBe(false);
    expect(submissionSchema.safeParse({ ...base, account: '' }).success).toBe(false);
  });

  it('rejects unknown hazards, bad photo references and unknown marketplaces', async () => {
    const ctx = { data, repo: fixtureRepo(FIXTURE), dataPath: 'data', today: '2026-12-07', suffix: 'web4' };
    await expect(planSubmission(submissionSchema.parse({ ...base, findings: [{ hazard: 'made-up', description: 'x', photos: [0] }] }), user, ctx)).rejects.toBeInstanceOf(SubmissionError);
    await expect(planSubmission(submissionSchema.parse({ ...base, findings: [{ hazard: 'no-earth-connection', description: 'x', photos: [3] }] }), user, ctx)).rejects.toThrow(/photo 4/);
    await expect(planSubmission(submissionSchema.parse({ ...base, listingUrl: 'https://example.com/x' }), user, ctx)).rejects.toMatchObject({ code: 'unknown-listing' });
    expect(submissionSchema.safeParse({ ...base, confirmPublic: false }).success).toBe(false);
    expect(submissionSchema.safeParse({ ...base, listing: { ...base.listing, title: 'two\nlines' } }).success).toBe(false);
  });
});

describe('worker HTTP handler', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    resetCapacityCache();
  });

  it('opens a pull request authored as the signed-in user', async () => {
    const { default: worker } = await import('../../worker/src/index.ts');
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const env = {
      SUBMIT_PAGE: 'https://example.org/unearthed/guides/submit/online/',
      GITHUB_REPO: 'unearthed-uk/unearthed',
      GITHUB_APP_ID: '1',
      GITHUB_CLIENT_ID: 'cid',
      GITHUB_CLIENT_SECRET: 'cs',
      GITHUB_APP_PRIVATE_KEY: privateKey.export({ type: 'pkcs1', format: 'pem' }).toString(),
      SESSION_SECRET: 'sss',
    };
    const calls: { method: string; path: string; body?: Record<string, unknown> }[] = [];
    vi.stubGlobal('fetch', async (input: string, init: RequestInit = {}) => {
      const u = new URL(input);
      const method = init.method ?? 'GET';
      const body = init.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
      calls.push({ method, path: u.pathname, ...(body && { body }) });
      const ok = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json' } });
      if (u.pathname.endsWith('/installation')) return ok({ id: 7 });
      if (u.pathname.endsWith('/access_tokens')) return ok({ token: 'inst', expires_at: new Date(Date.now() + 3600_000).toISOString() });
      if (u.pathname.includes('/contents/')) return ok({ message: 'Not Found' }, 404);
      if (u.pathname.endsWith('/git/ref/heads/main')) return ok({ object: { sha: 'base' } });
      if (u.pathname.endsWith('/git/commits/base')) return ok({ tree: { sha: 'tree0' } });
      if (u.pathname.endsWith('/git/blobs')) return ok({ sha: 'blob1' });
      if (u.pathname.endsWith('/git/trees')) return ok({ sha: 'tree1' });
      if (u.pathname.endsWith('/git/commits')) return ok({ sha: 'c1' });
      if (u.pathname.endsWith('/git/refs')) return ok({});
      if (u.pathname.endsWith('/pulls')) return ok({ html_url: 'https://github.com/unearthed-uk/unearthed/pull/9', number: 9 });
      if (u.pathname.endsWith('/labels')) return ok([]);
      if (u.pathname === '/rate_limit') return ok({ resources: { core: { remaining: 4000 } } });
      return ok({ message: `unexpected ${method} ${u.pathname}` }, 500);
    });

    const jpeg = await sharp({ create: { width: 32, height: 32, channels: 3, background: '#000' } }).jpeg().withExif({ IFD0: { Make: 'PhoneCo' } }).toBuffer();
    const form = new FormData();
    form.set(
      'data',
      JSON.stringify({
        listingUrl: 'https://www.amazon.co.uk/dp/B0WEBLAMP1',
        listing: { title: 'Web Lamp', soldBy: 'marketplace', fulfilledBy: 'marketplace' },
        product: { name: 'Web lamp', category: 'lamp', summary: 'A lamp.' },
        findings: [{ hazard: 'no-earth-connection', description: 'No earth.', photos: [0] }],
        photos: [{ caption: 'The plug.', kind: 'plug' }],
        account: 'I bought it and opened the plug.',
        credit: 'github',
        confirmPublic: true,
      }),
    );
    form.append('photos', new File([jpeg], 'p.jpg', { type: 'image/jpeg' }));
    const token = await sign(user, 'sss', 600);

    const signedOut = await worker.fetch(new Request('https://w.example/api/submit', { method: 'POST', body: form }), env);
    expect(signedOut.status).toBe(401);
    expect(signedOut.headers.get('Access-Control-Allow-Origin')).toBe('https://example.org');

    const res = await worker.fetch(new Request('https://w.example/api/submit', { method: 'POST', body: form, headers: { Authorization: `Bearer ${token}` } }), env);
    const out = (await res.json()) as { pullRequest: string; reportId: string };
    expect(res.status, JSON.stringify(out)).toBe(200);
    expect(out.pullRequest).toBe('https://github.com/unearthed-uk/unearthed/pull/9');

    const commit = calls.find((c) => c.path.endsWith('/git/commits') && c.method === 'POST')!;
    expect(commit.body!.author).toMatchObject({ name: 'Octo Cat', email: '42+octo@users.noreply.github.com' });
    const blob = calls.find((c) => c.path.endsWith('/git/blobs'))!;
    expect(Buffer.from(String(blob.body!.content), 'base64').includes('PhoneCo')).toBe(false);
    const tree = calls.find((c) => c.path.endsWith('/git/trees'))!.body!.tree as { path: string }[];
    expect(tree.map((t) => t.path)).toContain(`data/reports/${out.reportId.slice(0, 4)}/${out.reportId}/photos/01-plug-the-plug.jpg`);
    const pr = calls.find((c) => c.path.endsWith('/pulls'))!;
    expect(pr.body).toMatchObject({ head: `submission/${out.reportId}`, base: 'main', title: 'Report: Web lamp' });
    expect(String(pr.body!.body)).toContain('https://example.org/unearthed/guides/evidence-standard/');
  });

  it('sends GitHub sign-in a state it can check on the way back', async () => {
    const { default: worker } = await import('../../worker/src/index.ts');
    const env = { SUBMIT_PAGE: 'https://example.org/guides/submit/online/', GITHUB_CLIENT_ID: 'cid', SESSION_SECRET: 's' } as never;
    const res = await worker.fetch(new Request('https://w.example/auth/login'), env);
    expect(res.status).toBe(302);
    const loc = new URL(res.headers.get('Location')!);
    expect(loc.origin + loc.pathname).toBe('https://github.com/login/oauth/authorize');
    expect(loc.searchParams.get('redirect_uri')).toBe('https://w.example/auth/callback');
    expect(res.headers.get('Set-Cookie')).toMatch(/HttpOnly; Secure; SameSite=Lax/);

    const forged = await worker.fetch(new Request(`https://w.example/auth/callback?code=x&state=${loc.searchParams.get('state')}`), env);
    expect(forged.headers.get('Location')).toMatch(/^https:\/\/example\.org\/guides\/submit\/online\/#error=/);
  });

  it('reports capacity, enforces the daily limit, and points to the GitHub form when GitHub limits us', async () => {
    const { default: worker } = await import('../../worker/src/index.ts');
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const store = new Map<string, string>();
    const env = {
      SUBMIT_PAGE: 'https://example.org/guides/submit/online/',
      GITHUB_REPO: 'unearthed-uk/unearthed',
      GITHUB_APP_ID: '1',
      GITHUB_CLIENT_ID: 'cid',
      GITHUB_CLIENT_SECRET: 'cs',
      GITHUB_APP_PRIVATE_KEY: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
      SESSION_SECRET: 'sss',
      DAILY_LIMIT: '1',
      RATE_LIMIT: { get: async (k: string) => store.get(k) ?? null, put: async (k: string, v: string) => void store.set(k, v) },
    };
    let remaining = 4000;
    let prResponse: 'ok' | 'secondary-limit' = 'ok';
    vi.stubGlobal('fetch', async (input: string, init: RequestInit = {}) => {
      const u = new URL(input);
      const ok = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json' } });
      if (u.pathname.endsWith('/installation')) return ok({ id: 7 });
      if (u.pathname.endsWith('/access_tokens')) return ok({ token: 'inst', expires_at: new Date(Date.now() + 3600_000).toISOString() });
      if (u.pathname === '/rate_limit') return ok({ resources: { core: { remaining } } });
      if (u.pathname.includes('/contents/')) return ok({}, 404);
      if (u.pathname.endsWith('/git/ref/heads/main')) return ok({ object: { sha: 'base' } });
      if (u.pathname.endsWith('/git/commits/base')) return ok({ tree: { sha: 't0' } });
      if (u.pathname.endsWith('/git/blobs')) return ok({ sha: 'b1' });
      if (u.pathname.endsWith('/git/trees')) return ok({ sha: 't1' });
      if (u.pathname.endsWith('/git/commits') && init.method === 'POST') return ok({ sha: 'c1' });
      if (u.pathname.endsWith('/git/refs'))
        return prResponse === 'ok' ? ok({}) : ok({ message: 'You have exceeded a secondary rate limit.' }, 403);
      if (u.pathname.endsWith('/pulls')) return ok({ html_url: 'https://github.com/x/y/pull/1', number: 1 });
      if (u.pathname.endsWith('/labels')) return ok([]);
      return ok({ message: `unexpected ${u.pathname}` }, 500);
    });
    const jpeg = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#000' } }).jpeg().toBuffer();
    const form = () => {
      const f = new FormData();
      f.set('data', JSON.stringify({
        listingUrl: 'https://www.amazon.co.uk/dp/B0WEBLAMP1',
        listing: { title: 'Web Lamp', soldBy: 'marketplace', fulfilledBy: 'marketplace' },
        product: { name: 'Web lamp', category: 'lamp', summary: 'A lamp.' },
        findings: [{ hazard: 'no-earth-connection', description: 'No earth.', photos: [0] }],
        photos: [{ caption: 'The plug.', kind: 'plug' }],
        account: 'I bought it.',
        confirmPublic: true,
      }));
      f.append('photos', new File([jpeg], 'p.jpg', { type: 'image/jpeg' }));
      return f;
    };
    const auth = { Authorization: `Bearer ${await sign(user, 'sss', 600)}` };
    const submit = async () => {
      const res = await worker.fetch(new Request('https://w.example/api/submit', { method: 'POST', body: form(), headers: auth }), env);
      return { status: res.status, body: (await res.json()) as { error?: { code: string; fallbackUrl?: string } } };
    };
    const statusNow = async () => {
      resetCapacityCache();
      return (await (await worker.fetch(new Request('https://w.example/api/status'), env)).json()) as { open: boolean; reason?: string; fallbackUrl: string };
    };

    expect(await statusNow()).toMatchObject({ open: true, fallbackUrl: 'https://github.com/unearthed-uk/unearthed/issues/new?template=submit-evidence.yml' });
    remaining = 10;
    expect(await statusNow()).toMatchObject({ open: false, reason: 'github-limit' });
    remaining = 4000;
    resetCapacityCache();

    prResponse = 'secondary-limit';
    const limited = await submit();
    expect(limited.status).toBe(503);
    expect(limited.body.error).toMatchObject({ code: 'github-limit', fallbackUrl: expect.stringContaining('submit-evidence.yml') });

    prResponse = 'ok';
    expect((await submit()).status).toBe(200);
    expect([...store.keys()].some((k) => k.startsWith('global:'))).toBe(true);
    const second = await submit();
    expect(second.status).toBe(429);
    expect(second.body.error).toMatchObject({ code: 'account-limit', fallbackUrl: expect.stringContaining('submit-evidence.yml') });

    store.set(`global:${new Date().toISOString().slice(0, 13)}`, '20');
    expect(await statusNow()).toMatchObject({ open: false, reason: 'busy' });
  });
});
