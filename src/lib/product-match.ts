/**
 * "Is this the same product as one we already have?" The same physical design is often sold under
 * many listings, sellers and brand names. This scores existing products against what we know about
 * a new listing, so the submission form can suggest them, the Worker can list them for maintainers
 * in the pull request, and validation can flag likely duplicates.
 *
 * Evidence, strongest first: the same EAN; the same model code (in the identifiers, or written in a
 * title); the same brand; title words in common. Suggestions are hints: a person decides.
 * Runs in the browser, the Worker and Node, so it uses no Node or DOM APIs.
 */

/** One existing product, as published in /product-index.json. */
export interface ProductCandidate {
  slug: string;
  name: string;
  /** Its page on the site, absolute. */
  page: string;
  category: string;
  modelCodes: string[];
  brands: string[];
  eans: string[];
  /** Listing titles, as listed. */
  titles: string[];
}

export interface ProductQuery {
  /** Listing title and/or the product name someone typed. */
  titles: string[];
  modelCodes?: string[];
  brands?: string[];
  eans?: string[];
}

export interface ProductMatch {
  slug: string;
  name: string;
  page: string;
  score: number;
  /** Why, for people: "same model code T1013". */
  reasons: string[];
}

/** Scores at or above this are suggested. Title words alone need a close match to get here. */
export const SUGGEST_AT = 35;

const STOP = new Set(
  'the and for with from your you our new uk set pack pcs piece pieces style type use used home office room living bedroom kitchen black white grey gray silver gold brown'.split(
    ' ',
  ),
);

/** Model codes compare without case, spaces or punctuation: "T-1013", "t1013" and "T 1013" match. */
export const normCode = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '');
const normBrand = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
/** Codes worth comparing: at least 3 characters, with letters and digits (not "2000" or "LAMP"). */
export const isCode = (s: string) => s.length >= 3 && /\d/.test(s) && /[A-Z]/.test(s);

export function titleWords(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length >= 3 && !STOP.has(w) && !/^\d+$/.test(w)),
  );
}

/** Model-code-like tokens written in a title: "Lamp T1013 Copper" → T1013. */
const codesIn = (text: string) => new Set(text.split(/[\s,;/()[\]]+/).map(normCode).filter(isCode));

function dice(a: Set<string>, b: Set<string>): { score: number; shared: string[] } {
  if (!a.size || !b.size) return { score: 0, shared: [] };
  const shared = [...a].filter((w) => b.has(w));
  return { score: (2 * shared.length) / (a.size + b.size), shared };
}

export function scoreProduct(q: ProductQuery, c: ProductCandidate): { score: number; reasons: string[] } {
  const reasons: string[] = [];
  let score = 0;

  const qEans = new Set((q.eans ?? []).map((e) => e.replace(/\D/g, '')).filter(Boolean));
  const ean = c.eans.find((e) => qEans.has(e));
  if (ean) {
    score += 80;
    reasons.push(`same EAN ${ean}`);
  }

  const qCodes = new Set([...(q.modelCodes ?? []).map(normCode), ...q.titles.flatMap((t) => [...codesIn(t)])].filter(isCode));
  const cCodes = new Set(c.modelCodes.map(normCode).filter(isCode));
  const cTitleCodes = new Set([c.name, ...c.titles].flatMap((t) => [...codesIn(t)]));
  const code = [...qCodes].find((x) => cCodes.has(x));
  if (code) {
    score += 60;
    reasons.push(`same model code ${c.modelCodes.find((m) => normCode(m) === code) ?? code}`);
  } else {
    const inTitle = [...qCodes].find((x) => cTitleCodes.has(x));
    if (inTitle) {
      score += 40;
      reasons.push(`model code ${inTitle} in its listing title`);
    }
  }

  const qBrands = new Set((q.brands ?? []).map(normBrand).filter((b) => b.length >= 2));
  const brand = c.brands.find((b) => qBrands.has(normBrand(b)));
  if (brand) {
    score += 15;
    reasons.push(`same brand ${brand}`);
  }

  const qWords = titleWords(q.titles.join(' '));
  let best = { score: 0, shared: [] as string[] };
  for (const t of [c.name, ...c.titles]) {
    const d = dice(qWords, titleWords(t));
    if (d.score > best.score) best = d;
  }
  if (best.score >= 0.3) {
    score += Math.round(60 * best.score);
    reasons.push(`similar title (${best.shared.slice(0, 5).join(', ')})`);
  }
  return { score, reasons };
}

/** The best few existing products for this query, best first. */
export function findProductMatches(q: ProductQuery, candidates: ProductCandidate[], opts: { limit?: number; min?: number } = {}): ProductMatch[] {
  return candidates
    .map((c) => ({ c, ...scoreProduct(q, c) }))
    .filter((m) => m.score >= (opts.min ?? SUGGEST_AT))
    .sort((a, b) => b.score - a.score || a.c.name.localeCompare(b.c.name))
    .slice(0, opts.limit ?? 3)
    .map(({ c, score, reasons }) => ({ slug: c.slug, name: c.name, page: c.page, score, reasons }));
}

/** Shown for products the AI found described alike (worker/src/ai.ts). */
export const SIMILAR_REASON = 'similar description';

/**
 * Add the products with these slugs (AI "similar description" matches) after the matches found
 * here, skipping ones already in the list or not in `candidates`. At most `limit` in all.
 */
export function withSimilar(matches: ProductMatch[], candidates: ProductCandidate[], slugs: readonly string[], limit = 5): ProductMatch[] {
  const have = new Set(matches.map((m) => m.slug));
  const extra = slugs.flatMap((slug) => {
    const c = !have.has(slug) && candidates.find((p) => p.slug === slug);
    if (!c) return [];
    have.add(slug);
    return [{ slug: c.slug, name: c.name, page: c.page, score: 0, reasons: [SIMILAR_REASON] }];
  });
  return [...matches, ...extra].slice(0, Math.max(limit, matches.length));
}
