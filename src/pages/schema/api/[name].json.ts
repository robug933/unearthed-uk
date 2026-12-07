// JSON Schema for each API response.
import type { APIRoute } from 'astro';
import { z } from 'zod';
import { apiSchemas, type ApiName } from '../../../lib/api';
import { json } from '../../../lib/api-context';

export function getStaticPaths() {
  return (Object.keys(apiSchemas) as ApiName[]).map((name) => ({ params: { name } }));
}

export const GET: APIRoute = ({ params }) => {
  const name = params.name as ApiName;
  return json({ ...z.toJSONSchema(apiSchemas[name], { unrepresentable: 'any' }), title: `Unearthed API v1: ${name}` });
};
