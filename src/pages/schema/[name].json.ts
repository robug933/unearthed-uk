// JSON Schema for each data file type (the data contract), generated from the Zod schemas.
import type { APIRoute } from 'astro';
import { z } from 'zod';
import { COLLECTIONS, type CollectionName } from '../../lib/schema';
import { json } from '../../lib/api-context';

export function getStaticPaths() {
  return (Object.keys(COLLECTIONS) as CollectionName[]).map((name) => ({ params: { name } }));
}

export const GET: APIRoute = ({ params }) => {
  const name = params.name as CollectionName;
  const schema = z.toJSONSchema(COLLECTIONS[name].schema, { io: 'input', unrepresentable: 'any' });
  return json({ ...schema, title: `Unearthed data file: ${name}`, description: `Files matching data/${COLLECTIONS[name].pattern}` });
};
