import type { APIRoute } from 'astro';
import { buildCsv } from '../../lib/api';
import { makeApiContext } from '../../lib/api-context';
import { getModel } from '../../lib/site-data';

export const GET: APIRoute = async ({ site }) => {
  const model = await getModel();
  return new Response(buildCsv(model, await makeApiContext(model, site)), {
    headers: { 'Content-Type': 'text/csv; charset=utf-8' },
  });
};
