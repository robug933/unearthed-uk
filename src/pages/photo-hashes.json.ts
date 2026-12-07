/**
 * The SHA-256 of every photo in the data (published or not), for the submission Worker: it deletes
 * a closed submission's photos from R2 only if nothing here uses them (worker/src/cleanup.ts).
 * Not part of the public API.
 */
import type { APIRoute } from 'astro';
import { json } from '../lib/api-context';
import { getModel } from '../lib/site-data';

export const GET: APIRoute = async () => {
  const model = await getModel();
  const sha256 = [...new Set(model.reports.flatMap((r) => r.photos.flatMap((p) => (p.sha256 ? [p.sha256] : []))))].sort();
  return json({ sha256 });
};
