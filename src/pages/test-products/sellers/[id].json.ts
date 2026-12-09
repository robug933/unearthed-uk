/**
 * A test shop seller's business details (src/lib/test-shop.ts), as a marketplace's seller profile
 * would publish them. Read by scripts/lib/marketplaces/unearthed-test.ts.
 */
import type { APIRoute } from 'astro';
import { TEST_SELLERS } from '../../../lib/test-shop';

export const getStaticPaths = () => Object.keys(TEST_SELLERS).map((id) => ({ params: { id } }));

export const GET: APIRoute = ({ params }) =>
  new Response(JSON.stringify(TEST_SELLERS[params.id!], null, 2), { headers: { 'Content-Type': 'application/json; charset=utf-8' } });
