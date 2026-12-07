/**
 * npm run new:report
 *
 * Asks for the listing URL, works out the marketplace and listing ID, reuses an existing
 * listing/product/seller when there is one, and creates the files for a new report.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { z } from 'zod';
import { checkbox, confirm, input, number, select } from '@inquirer/prompts';
import { loadRawData, resolveDataDir } from '../src/lib/fs-data.ts';
import { CATEGORIES, MARKINGS, hazardSchema, listingSchema, marketplaceSchema, productSchema, sellerSchema } from '../src/lib/schema.ts';
import { isValidListingId, normaliseListingId, parseListingUrl, type MarketplaceRules } from '../src/lib/marketplaces.ts';
import { todayIso } from '../src/lib/metrics.ts';
import { randomSuffix, scaffold, slugify, type ScaffoldInput } from './lib/scaffold.ts';

const dataDir = resolveDataDir();
const { data: raw } = loadRawData(dataDir);
const parseAll = <S extends z.ZodType>(entries: { id: string; data: unknown }[], schema: S) =>
  entries.flatMap((e) => {
    const r = schema.safeParse(e.data);
    return r.success ? [{ id: e.id, data: r.data as z.output<S> }] : [];
  });

const marketplaces: MarketplaceRules[] = parseAll(raw.marketplaces, marketplaceSchema);
const listings = parseAll(raw.listings, listingSchema);
const products = parseAll(raw.products, productSchema);
const sellers = parseAll(raw.sellers, sellerSchema);
const hazards = parseAll(raw.hazards, hazardSchema);

const today = todayIso();
const isDate = (v: string) => !v || /^\d{4}-\d{2}-\d{2}$/.test(v) || 'Use YYYY-MM-DD, or leave blank';

console.log('\nNew Unearthed report. Press Ctrl+C to stop at any time; nothing is written until the end.\n');

// 1. Listing --------------------------------------------------------------------------------------
let marketplace = '';
let listingId = '';
let listingUrl = '';
for (;;) {
  const url = await input({ message: 'Listing URL (copy it from the browser address bar):', required: true });
  const r = parseListingUrl(url, marketplaces);
  if (r.ok) {
    ({ marketplace, id: listingId, canonicalUrl: listingUrl } = r);
    break;
  }
  console.log(`  ${r.message}`);
  if (r.reason === 'no-id' && r.marketplace) {
    const m = marketplaces.find((x) => x.id === r.marketplace)!;
    if (await confirm({ message: `Type the ${m.data.listing_id.label} yourself instead?`, default: true })) {
      const id = await input({
        message: `${m.data.listing_id.label}:`,
        validate: (v) => isValidListingId(normaliseListingId(v.trim(), m), m) || `Doesn't look like a ${m.data.listing_id.label}`,
      });
      marketplace = m.id;
      listingId = normaliseListingId(id.trim(), m);
      listingUrl = new URL(url).href;
      break;
    }
  }
}
const mp = marketplaces.find((m) => m.id === marketplace)!;
const existing = listings.find((l) => l.id.toLowerCase() === `${marketplace}/${listingId}`.toLowerCase());
console.log(`\n  ${mp.data.name}, ${mp.data.listing_id.label} ${listingId}`);

const answers: Partial<ScaffoldInput> = { today, suffix: randomSuffix(), marketplace, listingId, listingUrl };

if (existing) {
  const prod = products.find((p) => p.id === existing.data.product);
  console.log(`  Already recorded: product "${prod?.data.name ?? existing.data.product}". Your report will be added to it.\n`);
  answers.existingListing = true;
  answers.listingId = existing.id.split('/')[1]!;
  answers.product = { slug: existing.data.product };
} else {
  console.log('  New listing.\n');
  const title = await input({ message: 'Listing title, exactly as shown:', required: true });
  const soldBy = await select({
    message: 'Who is it sold by?',
    choices: [
      { name: 'A third-party seller ("Sold by …")', value: 'third-party' as const },
      { name: `${mp.data.name} itself`, value: 'marketplace' as const },
    ],
  });
  const fulfilledBy = await select({
    message: 'Who stored and shipped it?',
    choices: [
      { name: `${mp.data.name} (e.g. "Fulfilled by Amazon")`, value: 'marketplace' as const },
      { name: 'The seller', value: 'seller' as const },
      { name: "Don't know", value: 'unknown' as const },
    ],
  });
  answers.newListing = { title, soldBy, fulfilledBy };

  // Seller
  if (soldBy === 'third-party') {
    const onMp = sellers.filter((s) => s.id.startsWith(`${marketplace}/`));
    const choice = await select({
      message: 'Seller:',
      choices: [
        { name: 'A new seller', value: '__new' },
        ...onMp.map((s) => ({ name: s.data.name, value: s.id })),
        { name: 'Skip for now', value: '__skip' },
      ],
    });
    if (choice === '__new') {
      const name = await input({ message: 'Seller name, as shown after "Sold by":', required: true });
      const sellerId = await input({
        message: `${mp.data.name} seller ID, if you can find it (on Amazon: the "seller=" part of the seller's page address). Blank to use the name:`,
      });
      const businessName = await input({ message: 'Business name on the seller profile (blank if none):' });
      const businessAddress = await input({ message: 'Business address on the seller profile (blank if none):' });
      const native = (sellerId.trim() || slugify(name) || 'seller').replace(/[^A-Za-z0-9._-]/g, '-');
      answers.seller = {
        id: `${marketplace}/${native}`,
        create: {
          name,
          ...(sellerId.trim() && { marketplaceSellerId: sellerId.trim() }),
          ...(businessName.trim() && { businessName: businessName.trim() }),
          ...(businessAddress.trim() && { businessAddress: businessAddress.trim() }),
        },
      };
      if (sellers.some((s) => s.id === answers.seller!.id)) answers.seller = { id: answers.seller.id };
    } else if (choice !== '__skip') answers.seller = { id: choice };
  }

  // Product
  const words = new Set(title.toLowerCase().split(/\W+/).filter((w) => w.length > 2));
  const score = (p: (typeof products)[number]) =>
    [...p.data.identifiers.model_codes, ...p.data.identifiers.brands, ...p.data.name.split(/\W+/)].filter((w) => words.has(w.toLowerCase())).length;
  const likely = products.filter((p) => !p.data.merged_into).sort((a, b) => score(b) - score(a));
  const prodChoice = await select({
    message: 'Is this the same physical product as one already recorded?',
    choices: [
      { name: 'No, a new product', value: '__new' },
      ...likely.slice(0, 15).map((p) => ({ name: `${p.data.name}${score(p) ? ' (possible match)' : ''}`, value: p.id })),
    ],
  });
  if (prodChoice === '__new') {
    const name = await input({ message: 'Short, neutral product name (e.g. Black metal desk lamp sold as "T1004"):', required: true });
    const category = await select({ message: 'Category:', choices: CATEGORIES.map((c) => ({ value: c })) });
    const summary = await input({ message: 'One plain sentence describing it:', required: true });
    const modelCodes = await input({ message: 'Model codes on the product or box, comma-separated (blank if none):' });
    const brands = await input({ message: 'Brand names it is sold under, comma-separated (blank if none):' });
    let slug = slugify(name) || `product-${answers.suffix}`;
    if (products.some((p) => p.id === slug)) slug = `${slug}-${answers.suffix}`;
    const list = (s: string) => s.split(',').map((x) => x.trim()).filter(Boolean);
    answers.product = { slug, create: { name, category, summary, modelCodes: list(modelCodes), brands: list(brands) } };
  } else answers.product = { slug: prodChoice };
}

// 2. Report ---------------------------------------------------------------------------------------
console.log('\nYour purchase\n');
const purchased = await input({ message: 'Order date (YYYY-MM-DD, blank if unsure):', validate: isDate });
const price = await number({ message: 'Price paid in £ (blank if unsure):', required: false, min: 0, step: 'any' });
const markings = await checkbox({ message: 'Markings on the product or its label:', choices: MARKINGS.map((m) => ({ value: m })) });
const found = await checkbox({
  message: "What's wrong? (space to select, enter when done)",
  choices: hazards.map((h) => ({ name: `${h.data.title} — ${h.data.summary}`, value: h.id })),
  required: true,
  pageSize: 15,
});
const submittedBy = await input({ message: 'Credit you as (a name or handle, or "anonymous"):', default: 'anonymous' });

answers.report = {
  ...(purchased && { purchased }),
  ...(price !== undefined && { priceGbp: price }),
  markings,
  hazards: found,
  submittedBy,
};

// 3. Write ----------------------------------------------------------------------------------------
const { files, reportDir } = scaffold(answers as ScaffoldInput);
for (const f of files) {
  const target = path.join(dataDir, f.path);
  if (fs.existsSync(target)) {
    console.error(`\n${path.relative(process.cwd(), target)} already exists; not overwriting. Nothing was written.`);
    process.exit(1);
  }
}
for (const f of files) {
  const target = path.join(dataDir, f.path);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, f.content);
  console.log(`  + ${path.relative(process.cwd(), target)}`);
}
fs.mkdirSync(path.join(dataDir, reportDir, 'photos'), { recursive: true });

const rel = path.relative(process.cwd(), path.join(dataDir, reportDir));
console.log(`
Next:
  1. Copy your photos into ${rel}/photos/
  2. npm run images:normalise -- ${rel}/photos
  3. Edit ${rel}/report.md: list the photos with captions, describe each finding, add who you told
  4. npm run validate
  5. npm run dev, and check the page at http://localhost:4321/
  6. Open a pull request
`);
