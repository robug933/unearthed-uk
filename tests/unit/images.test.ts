import fs from 'node:fs';
import path from 'node:path';
import exifr from 'exifr';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { normaliseImage, normalisedName } from '../../scripts/lib/images.ts';
import { checkPhoto } from '../../scripts/lib/validate-data.ts';
import { INVALID } from './helpers.ts';

const gpsPhoto = path.join(INVALID, 'gps-exif-photo/reports/2026/2026-10-01-test1/photos/01-as-delivered.jpg');

describe('photo privacy', () => {
  it('the GPS fixture really contains a location', async () => {
    expect(await exifr.gps(fs.readFileSync(gpsPhoto))).toMatchObject({ latitude: 51.5 });
    const issues = await checkPhoto(gpsPhoto);
    expect(issues.map((i) => i.message).join()).toMatch(/GPS location/);
  });

  it('normalising strips all metadata, rotates and resizes', async () => {
    const big = await sharp({ create: { width: 3000, height: 1000, channels: 3, background: '#888' } })
      .withExif({ IFD0: { Make: 'X' }, IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '51/1 30/1 0/1' } })
      .jpeg()
      .toBuffer();
    const out = await normaliseImage(big);
    const meta = await sharp(out).metadata();
    expect(meta.exif).toBeUndefined();
    expect(meta.xmp).toBeUndefined();
    expect(meta.width).toBe(2000);
    expect(await exifr.gps(out).catch(() => undefined)).toBeUndefined();
  });

  it('makes safe file names', () => {
    expect(normalisedName('IMG_2041 (1).HEIC')).toBe('img-2041-1.jpg');
    expect(normalisedName('Plug Opened.jpeg')).toBe('plug-opened.jpg');
  });
});
