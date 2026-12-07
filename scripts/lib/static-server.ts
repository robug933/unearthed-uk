/**
 * Serves dist/ the way GitHub Pages does: mounted under BASE_PATH, directories → index.html,
 * anything else → 404.html with status 404. Used by the link checker and the Playwright tests.
 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.pf_meta': 'application/octet-stream',
};

export function normaliseBase(base = process.env.BASE_PATH || '/'): string {
  return `/${base.replace(/^\/+|\/+$/g, '')}/`.replace(/^\/\/$/, '/');
}

export function createStaticServer(dist: string, base: string): http.Server {
  const root = path.resolve(dist);
  const notFound = path.join(root, '404.html');
  return http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    let p = decodeURIComponent(url.pathname);
    let file: string | undefined;
    if (p === base.slice(0, -1)) p = base; // "/unearthed" -> "/unearthed/"
    if (p.startsWith(base)) {
      file = path.join(root, p.slice(base.length));
      if (!file.startsWith(root)) file = undefined;
      else if (fs.existsSync(file) && fs.statSync(file).isDirectory()) {
        if (!p.endsWith('/')) {
          res.writeHead(301, { Location: `${p}/${url.search}` });
          res.end();
          return;
        }
        file = path.join(file, 'index.html');
      }
    }
    if (file && fs.existsSync(file) && fs.statSync(file).isFile()) {
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream' });
      fs.createReadStream(file).pipe(res);
      return;
    }
    res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
    if (fs.existsSync(notFound)) fs.createReadStream(notFound).pipe(res);
    else res.end('Not found');
  });
}
