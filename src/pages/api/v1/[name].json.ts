import type { APIRoute } from 'astro';
import { buildApi, type ApiName } from '../../../lib/api';
import { json, makeApiContext } from '../../../lib/api-context';
import { getModel } from '../../../lib/site-data';

const NAMES = ['stats', 'products', 'listings', 'listing-index', 'marketplaces', 'sellers', 'hazards'] as const satisfies readonly ApiName[];

export function getStaticPaths() {
  return NAMES.map((name) => ({ params: { name } }));
}

export const GET: APIRoute = async ({ params, site }) => {
  const model = await getModel();
  const api = buildApi(model, await makeApiContext(model, site));
  const name = params.name as (typeof NAMES)[number];
  return json(api[name]());
};
