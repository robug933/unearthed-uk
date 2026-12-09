import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import sharp from 'sharp';
import { PREVIEW, sha256Hex } from '../../scripts/lib/photo-store.ts';
import { isFullSize, photosToSlim, slimPhoto, storeFullPhoto } from '../../scripts/lib/slim-photos.ts';

const jpeg = (width: number, height: number) => sharp({ create: { width, height, channels: 3, background: '#777' } }).jpeg().toBuffer();

describe('photosToSlim', () => {
  it('lists the photos with no sha256', () => {
    const report = `---
listing: amazon-uk/B0TEST
photos:
  - file: 01-plug.jpg
    caption: The plug.
    sha256: ${'a'.repeat(64)}
  - file: 02-label.jpg
    caption: The label.
---

Text.
`;
    expect(photosToSlim(report)).toEqual(['02-label.jpg']);
  });
  it('is empty for a report with no photos, and refuses one with no front matter', () => {
    expect(photosToSlim('---\nlisting: x\n---\n')).toEqual([]);
    expect(() => photosToSlim('no front matter')).toThrow(/front matter/);
  });
});

describe('isFullSize and slimPhoto', () => {
  it('counts anything up to 1.25 × the preview edge as a preview', async () => {
    expect(await isFullSize(await jpeg(640, 480))).toBe(false);
    expect(await isFullSize(await jpeg(2000, 1500))).toBe(true);
    await expect(isFullSize(new Uint8Array([1, 2, 3]))).rejects.toThrow();
  });
  it('gives the full photo’s hash and a preview-sized JPEG', async () => {
    const full = await jpeg(2000, 1500);
    const { sha256, preview } = await slimPhoto(full);
    expect(sha256).toBe(sha256Hex(full));
    expect(await sharp(preview).metadata()).toMatchObject({ format: 'jpeg', width: PREVIEW.maxEdge });
  });
});

describe('storeFullPhoto', () => {
  afterEach(() => vi.unstubAllGlobals());
  const url = 'https://photos.example';

  it('uploads a photo the bucket doesn’t serve yet, then checks it’s served', async () => {
    const full = await jpeg(2000, 1500);
    const sha = sha256Hex(full);
    const bucket = new Map<string, Buffer>();
    vi.stubGlobal('fetch', async (u: string) => {
      const body = bucket.get(u.slice(url.length + 1));
      return body ? new Response(new Uint8Array(body)) : new Response(null, { status: 404 });
    });
    const put = vi.fn((_bucket: string, key: string, file: string) => void bucket.set(key, fs.readFileSync(file)));
    expect(await storeFullPhoto(sha, full, { photosUrl: url, bucket: 'b', put })).toEqual({ uploaded: true });
    expect(put).toHaveBeenCalledWith('b', `${sha}.jpg`, expect.any(String));
    expect(fs.existsSync(put.mock.calls[0]![2])).toBe(false); // its temporary file is gone
  });

  it('skips the upload if it’s already served', async () => {
    const full = await jpeg(2000, 1500);
    vi.stubGlobal('fetch', async () => new Response(null, { status: 200 }));
    const put = vi.fn();
    expect(await storeFullPhoto(sha256Hex(full), full, { photosUrl: url, put })).toEqual({ uploaded: false });
    expect(put).not.toHaveBeenCalled();
  });

  it('fails if what’s served afterwards isn’t the photo, or the hash is wrong', async () => {
    const full = await jpeg(2000, 1500);
    const sha = sha256Hex(full);
    vi.stubGlobal('fetch', async (_u: string, init?: RequestInit) => (init?.method === 'HEAD' ? new Response(null, { status: 404 }) : new Response('other bytes')));
    await expect(storeFullPhoto(sha, full, { photosUrl: url, put: () => undefined })).rejects.toThrow(/doesn't serve it/);
    await expect(storeFullPhoto('f'.repeat(64), full, { photosUrl: url, put: () => undefined })).rejects.toThrow(/match its hash/);
  });
});
