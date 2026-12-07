import rss from '@astrojs/rss';
import type { APIRoute } from 'astro';
import { getModel } from '../lib/site-data';
import { absoluteUrl } from '../lib/links';

export const GET: APIRoute = async ({ site }) => {
  const model = await getModel();
  const reports = model.reports.filter((r) => r.public && r.product.public).slice(0, 50);
  return rss({
    title: 'Unearthed: new reports',
    description: 'New evidence of dangerous electrical products sold online to UK buyers.',
    site: absoluteUrl('', site),
    trailingSlash: true,
    items: reports.map((r) => ({
      title: `${r.product.data.name} (${r.listing.marketplace.data.name})`,
      link: absoluteUrl(`products/${r.product.id}/#report-${r.id}`, site),
      pubDate: new Date(`${r.data.submitted}T00:00:00Z`),
      description: `${r.findings.map((f) => `${f.hazard.data.title}: ${f.description}`).join(' ')}`,
      categories: r.findings.map((f) => f.hazard.data.title),
    })),
    customData: '<language>en-gb</language>',
  });
};
