import { describe, expect, it } from 'vitest';
import { findProductMatches, normCode, scoreProduct, titleWords, type ProductCandidate } from '../../src/lib/product-match.ts';

const t1013: ProductCandidate = {
  slug: 'long-life-lamp-company-t1013',
  name: 'Vintage Industrial Table Lamp Rustic Copper Water Pipe',
  page: 'https://unearthed.org.uk/products/long-life-lamp-company-t1013/',
  category: 'lamp',
  modelCodes: ['T1013'],
  brands: ['Long Life Lamp Company'],
  eans: ['5056283801234'],
  titles: ['Vintage Industrial Table Lamp Rustic Copper Water Pipe Style Bedside Desk Lamp T1013'],
};
const charger: ProductCandidate = {
  slug: 'acme-usb-charger-qc30',
  name: 'Three-port USB wall charger',
  page: 'https://unearthed.org.uk/products/acme-usb-charger-qc30/',
  category: 'charger',
  modelCodes: ['QC-30'],
  brands: ['Acme'],
  eans: [],
  titles: ['ACME 3 Port USB Plug Fast Charger QC3.0 Wall Adapter'],
};
const lampNoCode: ProductCandidate = {
  slug: 'steampunk-pipe-lamp',
  name: 'Steampunk pipe desk lamp',
  page: 'https://unearthed.org.uk/products/steampunk-pipe-lamp/',
  category: 'lamp',
  modelCodes: [],
  brands: [],
  eans: [],
  titles: ['Steampunk Industrial Iron Pipe Desk Lamp Edison Bulb Holder'],
};
const all = [t1013, charger, lampNoCode];

describe('product matching', () => {
  it('normalises model codes and title words', () => {
    expect(normCode('t-1013')).toBe('T1013');
    expect([...titleWords('The NEW Rustic-Copper lamp, 2 pack (UK)')]).toEqual(['rustic', 'copper', 'lamp']);
  });

  it('matches the same model code under another brand and listing', () => {
    const [m] = findProductMatches({ titles: ['Retro Copper Pipe Lamp T1013 Bedside Light'], brands: ['Lumio'] }, all);
    expect(m).toMatchObject({ slug: t1013.slug });
    expect(m!.reasons).toContain('same model code T1013');
  });

  it('matches a model code written differently in the identifiers', () => {
    const [m] = findProductMatches({ titles: ['Wall plug'], modelCodes: ['qc30'] }, all);
    expect(m).toMatchObject({ slug: charger.slug });
    expect(m!.reasons[0]).toBe('same model code QC-30');
  });

  it('matches an EAN', () => {
    const [m] = findProductMatches({ titles: ['Some lamp'], eans: ['5056283801234'] }, all);
    expect(m).toMatchObject({ slug: t1013.slug });
    expect(m!.reasons[0]).toBe('same EAN 5056283801234');
  });

  it('suggests a close title, but not a loosely similar one', () => {
    const close = findProductMatches({ titles: ['Vintage Industrial Copper Water Pipe Table Lamp Rustic'] }, all);
    expect(close.map((m) => m.slug)).toEqual([t1013.slug]);
    expect(close[0]!.reasons[0]).toMatch(/^similar title \(/);
    // Shares "industrial", "pipe", "desk", "lamp" with two products, but isn't close to either.
    expect(findProductMatches({ titles: ['Modern LED Desk Lamp with Wireless Charger Industrial Pipe Look'] }, all)).toEqual([]);
  });

  it('ranks stronger evidence first and caps the list', () => {
    const q = { titles: ['Steampunk Industrial Pipe Desk Lamp T1013'], modelCodes: ['T1013'] };
    expect(findProductMatches(q, all).map((m) => m.slug)).toEqual([t1013.slug, lampNoCode.slug]);
    expect(findProductMatches(q, all, { limit: 1 })).toHaveLength(1);
  });

  it('ignores codes that are just numbers or words', () => {
    expect(scoreProduct({ titles: ['2000 lumens'], modelCodes: ['2000', 'LAMP'] }, { ...t1013, modelCodes: ['2000', 'LAMP'] }).reasons).toEqual([]);
  });

  it('finds nothing for an unrelated product', () => {
    expect(findProductMatches({ titles: ['Oil filled radiator heater 2kW'], brands: ['Warmco'] }, all)).toEqual([]);
  });
});
