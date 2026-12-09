/**
 * robots.txt: everything may be crawled but the test shop (src/lib/test-shop.ts); points at the sitemap. Cloudflare's managed robots.txt
 * (content signals) is added in front of this at the edge.
 */
import type { APIRoute } from 'astro';

export const GET: APIRoute = ({ site }) => {
  const sitemap = new URL(`${import.meta.env.BASE_URL.replace(/\/?$/, '/')}sitemap-index.xml`, site).href;
  const testShop = `${import.meta.env.BASE_URL.replace(/\/?$/, '/')}test-products/`;
  return new Response(`User-agent: *\nDisallow: ${testShop}\nAllow: /\n\nSitemap: ${sitemap}\n`, { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
};
