/**
 * The site's /product-index.json (every public product and what identifies it), for the
 * "possibly the same product" hints in submission pull requests. Built from the data on every
 * deploy. Cached for 10 minutes; if it can't be read, there are simply no hints.
 */
import { findProductMatches, withSimilar, type ProductCandidate, type ProductMatch } from '../../src/lib/product-match.ts';
import { similarProducts } from './ai.ts';
import type { Env } from './env.ts';
import type { Submission } from './submission.ts';

/** `SUBMIT_PAGE` is `<site>/guides/submit/online/`. */
export const productIndexUrl = (env: Env) => new URL('../../../product-index.json', env.SUBMIT_PAGE).href;

export async function productCandidates(env: Env): Promise<ProductCandidate[]> {
  const url = productIndexUrl(env);
  const cache = (globalThis as unknown as { caches?: { default: Cache } }).caches?.default;
  try {
    let res = await cache?.match(url);
    if (!res) {
      res = await fetch(url, { headers: { Accept: 'application/json' } });
      if (!res.ok) return [];
      const text = await res.text();
      res = new Response(text, { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=600' } });
      await cache?.put(url, res.clone()).catch(() => undefined);
    }
    const body = (await res.json()) as { products?: unknown };
    if (!Array.isArray(body.products)) return [];
    const site = new URL(env.SUBMIT_PAGE).origin;
    // Only well-formed entries that link to our own site end up in a pull request.
    return (body.products as ProductCandidate[]).filter(
      (p) => p && typeof p.slug === 'string' && /^[a-z0-9-]+$/.test(p.slug) && typeof p.name === 'string' && typeof p.page === 'string' && p.page.startsWith(`${site}/`) &&
        [p.modelCodes, p.brands, p.eans, p.titles].every((a) => Array.isArray(a) && a.every((x) => typeof x === 'string')),
    );
  } catch {
    return [];
  }
}

/**
 * Existing products that may be the same as the one in this submission: by identifiers and title
 * words, then (if AI is available) by a similar description.
 */
export async function possibleMatches(env: Env, input: Submission): Promise<ProductMatch[]> {
  if (!input.listing) return []; // a report on a listing we already have
  const candidates = await productCandidates(env);
  if (!candidates.length) return [];
  const matches = findProductMatches(
    {
      titles: [input.listing.title, input.product?.name ?? ''].filter(Boolean),
      modelCodes: input.product?.modelCodes ?? [],
      brands: input.product?.brands ?? [],
      eans: input.product?.eans ?? [],
    },
    candidates,
  );
  const similar = await similarProducts(env, input.listing.title, candidates).catch(() => []);
  return withSimilar(matches, candidates, similar.map((m) => m.slug));
}
