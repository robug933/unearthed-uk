/** npm run serve [-- --port 4321]: serve dist/ under BASE_PATH, like GitHub Pages. */
import fs from 'node:fs';
import { parseArgs } from 'node:util';
import { createStaticServer, normaliseBase } from './lib/static-server.ts';

const { values } = parseArgs({ options: { port: { type: 'string', default: '4321' } } });
if (!fs.existsSync('dist')) {
  console.error('dist/ not found. Run npm run build first.');
  process.exit(2);
}
const base = normaliseBase();
createStaticServer('dist', base).listen(Number(values.port), () => {
  console.log(`Serving dist/ at http://localhost:${values.port}${base}`);
});
