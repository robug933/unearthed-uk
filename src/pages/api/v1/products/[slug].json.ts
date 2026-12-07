import type { APIRoute, GetStaticPaths } from 'astro';
import { buildApi } from '../../../../lib/api';
import { json, makeApiContext } from '../../../../lib/api-context';
import { getModel } from '../../../../lib/site-data';

export const getStaticPaths = (async () => {
  const model = await getModel();
  return model.products.filter((p) => p.public).map((p) => ({ params: { slug: p.id } }));
}) satisfies GetStaticPaths;

export const GET: APIRoute = async ({ params, site }) => {
  const model = await getModel();
  const product = model.byId.product.get(params.slug!)!;
  return json(buildApi(model, await makeApiContext(model, site)).product(product));
};
