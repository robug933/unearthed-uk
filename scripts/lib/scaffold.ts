/**
 * Builds the files for a new report (and, when needed, a new listing, seller and product).
 * Pure: takes answers, returns files. scripts/new-report.ts asks the questions and writes them.
 */
import { stringify } from 'yaml';
import type { Category, Listing } from '../../src/lib/schema.ts';

export interface ScaffoldInput {
  today: string;
  /** Random suffix for the report ID (4+ lower-case letters/digits). */
  suffix: string;
  marketplace: string;
  listingId: string;
  listingUrl: string;
  /** Set when the listing file already exists; nothing about the listing is written. */
  existingListing?: boolean;
  newListing?: {
    title: string;
    soldBy: Listing['sold_by'];
    fulfilledBy: Listing['fulfilled_by'];
  };
  /** Existing seller ID (`<marketplace>/<id>`) or a new one to create. */
  seller?: { id: string; create?: { name: string; marketplaceSellerId?: string; businessName?: string; businessAddress?: string } };
  product: { slug: string; create?: { name: string; category: Category; summary: string; modelCodes: string[]; brands: string[] } };
  report: {
    purchased?: string;
    priceGbp?: number;
    markings: string[];
    hazards: string[];
    submittedBy: string;
  };
}

export interface ScaffoldFile {
  path: string; // relative to the data directory
  content: string;
}

export function slugify(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/, '');
}

export function randomSuffix(): string {
  return Math.random().toString(36).slice(2, 6).padEnd(4, '0');
}

const yaml = (data: unknown) => stringify(data, { lineWidth: 100 });

export function scaffold(input: ScaffoldInput): { files: ScaffoldFile[]; reportId: string; reportDir: string } {
  const files: ScaffoldFile[] = [];
  const reportId = `${input.today}-${input.suffix}`;
  const year = input.today.slice(0, 4);
  const reportDir = `reports/${year}/${reportId}`;

  if (input.product.create) {
    const p = input.product.create;
    files.push({
      path: `products/${input.product.slug}.yaml`,
      content: yaml({
        name: p.name,
        category: p.category,
        summary: p.summary,
        identifiers: { model_codes: p.modelCodes, brands: p.brands, eans: [] },
      }),
    });
  }

  if (input.seller?.create) {
    const s = input.seller.create;
    files.push({
      path: `sellers/${input.seller.id}.yaml`,
      content: yaml({
        name: s.name,
        ...(s.marketplaceSellerId && { marketplace_seller_id: s.marketplaceSellerId }),
        ...(s.businessName && { business_name: s.businessName }),
        ...(s.businessAddress && { business_address: s.businessAddress }),
      }),
    });
  }

  if (!input.existingListing) {
    const l = input.newListing;
    if (!l) throw new Error('newListing is required when the listing does not exist yet');
    files.push({
      path: `listings/${input.marketplace}/${input.listingId}.yaml`,
      content: yaml({
        product: input.product.slug,
        url: input.listingUrl,
        title_as_listed: l.title,
        ...(input.seller && { seller: input.seller.id }),
        sold_by: l.soldBy,
        fulfilled_by: l.fulfilledBy,
        checks: [{ date: input.today, status: 'live' }],
      }),
    });
  }

  const r = input.report;
  const front = {
    listing: `${input.marketplace}/${input.listingId}`,
    ...(r.purchased && { purchased: r.purchased }),
    ...(r.priceGbp !== undefined && { price_gbp: r.priceGbp }),
    markings: r.markings,
    submitted: input.today,
    submitted_by: r.submittedBy || 'anonymous',
    verification: 'pending',
    photos: [],
    findings: r.hazards.map((h) => ({
      hazard: h,
      description: 'TODO: what you saw or measured, in plain facts.',
      photos: [],
    })),
    actions: [],
  };
  const body = `TODO: In your own words: what you bought, what you found, and what happened when you reported it.
Stick to facts you can show. See the evidence standard: /guides/evidence-standard/
`;
  const help = `# Photos: copy them into photos/ in this folder, run
#   npm run images:normalise -- data/${reportDir}/photos
# and list each one under photos: with a caption, e.g.
#   - { file: 03-plug-opened.jpg, caption: The plug opened. Nothing is connected to the earth terminal., kind: plug }
# Then add the file names to each finding's photos: list.
# Who you told: add an entry under actions: for each report you made, e.g.
#   - { date: ${input.today}, to: marketplace, organisation: Amazon UK customer service, outcome: declined, quote: 'their reply word for word' }
`;
  files.push({ path: `${reportDir}/report.md`, content: `---\n${help}${yaml(front)}---\n\n${body}` });

  return { files, reportId, reportDir };
}
