/** npm run worker:data — regenerate worker/src/generated/data.json from data/. */
import fs from 'node:fs';
import { resolveDataDir } from '../src/lib/fs-data.ts';
import { workerDataJson } from './lib/worker-data.ts';

const target = new URL('../worker/src/generated/data.json', import.meta.url);
fs.writeFileSync(target, workerDataJson(resolveDataDir()));
console.log('Wrote worker/src/generated/data.json');
