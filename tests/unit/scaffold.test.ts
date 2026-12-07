import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { scaffold, slugify } from '../../scripts/lib/scaffold.ts';
import { validateData } from '../../scripts/lib/validate-data.ts';
import { fixtureWithOverlay } from './helpers.ts';

function writeAll(dir: string, files: { path: string; content: string }[]) {
  for (const f of files) {
    fs.mkdirSync(path.dirname(path.join(dir, f.path)), { recursive: true });
    fs.writeFileSync(path.join(dir, f.path), f.content);
  }
}

describe('new:report scaffolder', () => {
  it('creates a valid listing, seller, product and pending report', async () => {
    const { files, reportId } = scaffold({
      today: '2026-11-30',
      suffix: 'ab12',
      marketplace: 'amazon-uk',
      listingId: 'B0NEWLAMP1',
      listingUrl: 'https://www.amazon.co.uk/dp/B0NEWLAMP1',
      newListing: { title: 'New Lamp, Metal, UK Plug', soldBy: 'third-party', fulfilledBy: 'marketplace' },
      seller: { id: 'amazon-uk/A2NEWSELLER', create: { name: 'New Seller', marketplaceSellerId: 'A2NEWSELLER' } },
      product: { slug: 'new-metal-lamp', create: { name: 'New metal lamp', category: 'lamp', summary: 'A metal lamp.', modelCodes: ['N1'], brands: [] } },
      report: { markings: ['CE'], hazards: ['no-earth-connection'], submittedBy: 'anonymous', priceGbp: 12.5 },
    });
    expect(reportId).toBe('2026-11-30-ab12');
    expect(files.map((f) => f.path).sort()).toEqual([
      'listings/amazon-uk/B0NEWLAMP1.yaml',
      'products/new-metal-lamp.yaml',
      'reports/2026/2026-11-30-ab12/report.md',
      'sellers/amazon-uk/A2NEWSELLER.yaml',
    ]);
    const dir = fixtureWithOverlay();
    try {
      writeAll(dir, files);
      const r = await validateData(dir, { checkPhotos: false });
      expect(r.issues.filter((i) => i.level === 'error')).toEqual([]);
      // Pending, so not published and TODOs are allowed until review.
      expect(r.issues.some((i) => i.level === 'notice' && i.message.includes('pending'))).toBe(true);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('adds only a report to an existing listing', () => {
    const { files } = scaffold({
      today: '2026-11-30',
      suffix: 'cd34',
      marketplace: 'amazon-uk',
      listingId: 'B0TEST0001',
      listingUrl: 'https://www.amazon.co.uk/dp/B0TEST0001',
      existingListing: true,
      product: { slug: 'example-metal-desk-lamp' },
      report: { markings: [], hazards: ['no-earth-connection'], submittedBy: 'anonymous' },
    });
    expect(files.map((f) => f.path)).toEqual(['reports/2026/2026-11-30-cd34/report.md']);
  });

  it('slugifies names', () => {
    expect(slugify('Black metal desk lamp sold as "T1004"')).toBe('black-metal-desk-lamp-sold-as-t1004');
    expect(slugify('Lámpara  ÜBER')).toBe('lampara-uber');
  });
});
