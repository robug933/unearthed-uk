import { describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { makePreview, setPhotoHash, PREVIEW, PREVIEW_TOLERANCE } from '../../scripts/lib/photo-store.ts';

describe('setPhotoHash', () => {
  const report = `---
# A help comment that must survive
listing: amazon-uk/B0TEST
photos:
  - file: 01-plug.jpg
    caption: The plug.
    kind: plug
  - file: 02-label.jpg
    caption: The label.
    kind: label
findings: []
---

My account.
`;
  it('adds the hash to the right photo and keeps everything else', () => {
    const sha = 'b'.repeat(64);
    const out = setPhotoHash(report, '02-label.jpg', sha);
    expect(out).toContain('# A help comment that must survive');
    expect(out).toMatch(/- file: 02-label\.jpg\n\s+caption: The label\.\n\s+kind: label\n\s+sha256: b{64}/);
    expect(out.match(/sha256/g)).toHaveLength(1);
    expect(out.endsWith('\nMy account.\n')).toBe(true);
  });
  it('leaves the text alone when the photo isn’t listed', () => {
    expect(setPhotoHash(report, 'nope.jpg', 'c'.repeat(64))).toBe(report);
  });
});

describe('makePreview', () => {
  it('fits within the preview size', async () => {
    const big = await sharp({ create: { width: 3000, height: 2000, channels: 3, background: '#777' } }).jpeg().toBuffer();
    const meta = await sharp(await makePreview(big)).metadata();
    expect(Math.max(meta.width!, meta.height!)).toBe(PREVIEW.maxEdge);
  });
  it('still counts the older 640px previews as previews (anything up to 1.25 × the edge)', () => {
    expect(PREVIEW.maxEdge * PREVIEW_TOLERANCE).toBeGreaterThanOrEqual(640);
  });
});
