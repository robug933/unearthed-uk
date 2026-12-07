import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { photoFileName, productSlug, scaffold, slugify } from '../../scripts/lib/scaffold.ts';
import { placeholderImage } from '../../scripts/lib/images.ts';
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
      report: { markings: ['CE'], findings: [{ hazard: 'no-earth-connection' }], submittedBy: 'anonymous', priceGbp: 12.5 },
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
      report: { markings: [], findings: [{ hazard: 'no-earth-connection' }], submittedBy: 'anonymous' },
    });
    expect(files.map((f) => f.path)).toEqual(['reports/2026/2026-11-30-cd34/report.md']);
  });

  it('slugifies names', () => {
    expect(slugify('Black metal desk lamp sold as "T1004"')).toBe('black-metal-desk-lamp-sold-as-t1004');
    expect(slugify('Lámpara  ÜBER')).toBe('lampara-uber');
  });

  it('writes photos, descriptions, actions and the account so nothing is left TODO', async () => {
    const { files, reportDir } = scaffold({
      today: '2026-11-30',
      suffix: 'ef56',
      marketplace: 'amazon-uk',
      listingId: 'B0TEST0001',
      listingUrl: 'https://www.amazon.co.uk/dp/B0TEST0001',
      existingListing: true,
      product: { slug: 'example-metal-desk-lamp' },
      report: {
        markings: ['CE'],
        findings: [{ hazard: 'no-earth-connection', description: 'The earth pin is plastic.', photos: ['01-plug-earth-pin.jpg'] }],
        photos: [{ file: '01-plug-earth-pin.jpg', caption: 'The plug, opened.', kind: 'plug' }],
        actions: [{ date: '2026-11-30', to: 'marketplace', organisation: 'Amazon UK customer service', outcome: 'pending' }],
        account: 'I bought it and opened the plug.',
        submittedBy: 'anonymous',
      },
    });
    const report = files.find((f) => f.path.endsWith('report.md'))!.content;
    expect(report).not.toContain('TODO');
    expect(report).not.toContain('# Photos:');
    const dir = fixtureWithOverlay();
    try {
      writeAll(dir, files);
      fs.mkdirSync(path.join(dir, reportDir, 'photos'), { recursive: true });
      fs.writeFileSync(path.join(dir, reportDir, 'photos', '01-plug-earth-pin.jpg'), await placeholderImage());
      const r = await validateData(dir, { checkPhotos: false });
      expect(r.issues.filter((i) => i.level === 'error' && i.file.includes(reportDir))).toEqual([]);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('names photos so they sort and are findable', () => {
    expect(photoFileName(0, 'plug', 'The plug, opened. Nothing is connected to the earth terminal.')).toBe('01-plug-the-plug-opened-nothing-is.jpg');
    expect(photoFileName(11, 'other', '')).toBe('12-other.jpg');
    expect(photoFileName(2, 'label', 'Ünïcode “quotes”')).toMatch(/^[a-z0-9][a-z0-9-]*\.jpg$/);
  });

  it('names product files from the brand and model, not from typed text', () => {
    const none = () => false;
    expect(productSlug({ brands: ['Luxvista'], modelCodes: ['LST-CL-W02-BS'], title: 'Luxvista E27 Lamp' }, none, 'ab12')).toBe('luxvista-lst-cl-w02-bs');
    expect(productSlug({ brands: [], modelCodes: ['T1004'], title: 'Vintage Industrial Water Pipe Table Lamp, Retro' }, none, 'ab12')).toBe('vintage-industrial-water-pipe-t1004');
    expect(productSlug({ brands: [], modelCodes: [], title: 'Luxvista E27 Vintage Wooden Table Lamp Base, Industrial' }, none, 'ab12')).toBe('luxvista-e27-vintage-wooden-table-lamp');
    expect(productSlug({ brands: ['A'], modelCodes: ['B1'], title: 'x' }, (s) => s === 'a-b1', 'ab12')).toBe('a-b1-ab12');
  });
});
