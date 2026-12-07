/**
 * npm run stop
 *
 * Stops every local server for this project: `astro dev`, `astro preview` (Astro 7 can leave
 * these running in the background) and `npm run serve`. Only touches processes started from
 * this folder.
 */
import { execFileSync } from 'node:child_process';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const astroBin = path.join(root, 'node_modules/astro/bin/astro.mjs');

// Ask Astro first, so it can tidy up its own lock files.
for (const cmd of ['dev', 'preview']) {
  try {
    execFileSync(process.execPath, [astroBin, cmd, 'stop'], { cwd: root, stdio: 'ignore' });
  } catch {
    // nothing running, or nothing to stop
  }
}

const ps = execFileSync('ps', ['-eo', 'pid=,args='], { encoding: 'utf8' });
const mine = ps
  .split('\n')
  .map((line) => line.trim().match(/^(\d+)\s+(.*)$/))
  .filter((m): m is RegExpMatchArray => !!m)
  .map(([, pid, args]) => ({ pid: Number(pid), args: args! }))
  .filter(({ pid, args }) => {
    if (pid === process.pid || pid === process.ppid) return false;
    const astroServer = args.includes(astroBin) && /\s(dev|preview)(\s|$)/.test(args) && !/\s(stop|status|logs)(\s|$)/.test(args);
    const staticServer = /scripts\/serve\.ts/.test(args) && (args.includes(root) || args.includes('tsx'));
    return astroServer || staticServer;
  });

for (const p of mine) {
  try {
    process.kill(p.pid, 'SIGTERM');
    console.log(`Stopped ${p.pid}: ${p.args.replace(root + '/', '')}`);
  } catch {
    // already gone
  }
}
console.log(mine.length ? `Stopped ${mine.length} process(es).` : 'No servers were running.');
