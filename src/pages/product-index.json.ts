/**
 * Every public product with what identifies it, for "is it one of these?" suggestions: read by the
 * online submission form and by the submission Worker (src/lib/product-match.ts). Not part of the
 * public API (see /api/v1/ for that).
 */
import type { APIRoute } from 'astro';
import { json } from '../lib/api-context';
import { absoluteUrl } from '../lib/links';
import type { ProductCandidate } from '../lib/product-match';
import { getModel } from '../lib/site-data';

export const GET: APIRoute = async ({ site }) => {
  const model = await getModel();
  const products: ProductCandidate[] = model.products
    .filter((p) => p.public)
    .map((p) => ({
      slug: p.id,
      name: p.data.name,
      page: absoluteUrl(`products/${p.id}/`, site),
      category: p.data.category,
      modelCodes: p.data.identifiers.model_codes,
      brands: p.data.identifiers.brands,
      eans: p.data.identifiers.eans,
      titles: [...new Set(p.listings.map((l) => l.data.title_as_listed).filter((t): t is string => !!t))],
    }));
  return json({ products });
};
