import rss from '@astrojs/rss';
import type { APIRoute } from 'astro';
import { getModel } from '../lib/site-data';
import { absoluteUrl } from '../lib/links';
import { checkTitle, reportedTitle } from '../lib/model';

export const GET: APIRoute = async ({ site }) => {
  const model = await getModel();
  // Products only ever checked stay out of a feed of dangerous products. A later "no problems found"
  // check on a reported product is news to its followers, so it stays in, labelled.
  const reports = model.reports.filter((r) => r.public && r.product.public && r.product.kind === 'problems').slice(0, 50);
  return rss({
    title: 'Unearthed: new reports',
    description: 'New buyer reports, with photo evidence, of electrical products sold online to UK buyers.',
    site: absoluteUrl('', site),
    trailingSlash: true,
    items: reports.map((r) => ({
      title: `${r.noProblems ? 'Checked, no problems found: ' : ''}${r.product.data.name} (${r.listing.marketplace.data.name})`,
      link: absoluteUrl(`products/${r.product.id}/#report-${r.id}`, site),
      pubDate: new Date(`${r.data.submitted}T00:00:00Z`),
      description: r.noProblems
        ? `Checked: no problems found. ${r.passed.map((f) => `${checkTitle(f.hazard)}: ${f.description}`).join(' ')} This is not a safety certificate.`
        : r.findings.map((f) => `${reportedTitle(f.hazard)}. ${f.description}`).join(' '),
      categories: r.noProblems ? ['Checked: no problems found'] : r.findings.map((f) => f.hazard.data.title),
    })),
    customData: '<language>en-gb</language>',
  });
};
