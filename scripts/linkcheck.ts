/**
 * npm run linkcheck
 *
 * Serves dist/ under BASE_PATH (as GitHub Pages would) and follows every internal link.
 * Catches links that forgot the base path. External links are not checked.
 * Build first with the same BASE_PATH.
 */
import fs from 'node:fs';
import path from 'node:path';
import { LinkChecker } from 'linkinator';
import { createStaticServer, normaliseBase } from './lib/static-server.ts';

const dist = path.resolve('dist');
const base = normaliseBase();

if (!fs.existsSync(dist)) {
  console.error('dist/ not found. Run npm run build first.');
  process.exit(2);
}

const server = createStaticServer(dist, base);
await new Promise<void>((r) => server.listen(0, r));
const port = (server.address() as { port: number }).port;
const origin = `http://localhost:${port}`;

const checker = new LinkChecker();
const broken: { url: string; parent?: string; status?: number }[] = [];
let checked = 0;
checker.on('link', (l) => {
  if (l.state === 'SKIPPED') return;
  checked++;
  if (l.state === 'BROKEN') broken.push({ url: l.url, parent: l.parent, status: l.status });
});
await checker.check({
  path: `${origin}${base}`,
  recurse: true,
  concurrency: 20,
  linksToSkip: [`^(?!${origin.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`],
});
server.close();

for (const b of broken) console.error(`✖ ${b.status ?? ''} ${b.url.replace(origin, '')}  (linked from ${b.parent?.replace(origin, '') ?? '?'})`);
console.log(`${checked} internal links checked under ${base}, ${broken.length} broken.`);
process.exit(broken.length ? 1 : 0);
