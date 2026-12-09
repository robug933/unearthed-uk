import { describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { SITE_SIZES, makeSize, parseSizes, serialiseSizes, sizeKey, widths } from '../../scripts/lib/photo-sizes.ts';

const A = 'a'.repeat(64);
const B = 'b'.repeat(64);

describe('the site’s photo sizes', () => {
  it('are the widths the site uses, named by hash and width', () => {
    expect(widths()).toEqual([640, 1600]);
    expect(SITE_SIZES).toEqual({ thumb: 640, large: 1600 });
    expect(sizeKey(A, 640)).toBe(`${A}-640.webp`);
  });

  it('round-trips sizes.json, sorted, without duplicates or junk', () => {
    const text = serialiseSizes([B, A, B, 'not-a-hash']);
    expect(JSON.parse(text)).toEqual({ sizes: [640, 1600], hashes: [A, B] });
    expect([...parseSizes(text)]).toEqual([A, B]);
  });

  it('treats a missing, unreadable or other-widths list as empty, so everything is made again', () => {
    expect(parseSizes(null).size).toBe(0);
    expect(parseSizes('{not json').size).toBe(0);
    expect(parseSizes(JSON.stringify({ sizes: [640, 1200], hashes: [A] })).size).toBe(0);
    expect(parseSizes(JSON.stringify({ hashes: [A] })).size).toBe(0);
    expect([...parseSizes(JSON.stringify({ sizes: [1600, 640], hashes: [A, 7, 'x'] }))]).toEqual([A]);
  });

  it('makes WebP no wider than asked, and never enlarges', async () => {
    const full = await sharp({ create: { width: 2000, height: 1500, channels: 3, background: '#777' } }).jpeg().toBuffer();
    const thumb = await sharp(await makeSize(full, 640)).metadata();
    expect(thumb).toMatchObject({ format: 'webp', width: 640, height: 480 });
    const small = await sharp({ create: { width: 1000, height: 800, channels: 3, background: '#777' } }).jpeg().toBuffer();
    expect(await sharp(await makeSize(small, 1600)).metadata()).toMatchObject({ width: 1000, height: 800 });
  });
});
