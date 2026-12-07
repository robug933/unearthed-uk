// @ts-check
import path from 'node:path';
import { defineConfig } from 'astro/config';
import tailwindcss from '@tailwindcss/vite';
import sitemap from '@astrojs/sitemap';
import pruneUnreferencedImages from './integrations/prune-unreferenced-images.mjs';

/**
 * Environment:
 *   BASE_PATH    where the site is served, e.g. "/unearthed" for org.github.io/unearthed (default "/")
 *   SITE_URL     the public origin, e.g. "https://org.github.io" (used for canonical links, RSS, sitemap)
 *   DATA_DIR     data directory (default "data"; tests build from tests/fixtures/valid)
 *   SHOW_DRAFTS  "1" to publish drafts and unreviewed reports (always on in `astro dev`)
 */
const base = process.env.BASE_PATH || '/';
const site = process.env.SITE_URL || 'https://unearthed.example';
const dataDir = path.resolve(process.env.DATA_DIR || 'data');

export default defineConfig({
  site,
  base,
  trailingSlash: 'ignore',
  build: { format: 'directory' },
  // Listen on IPv4 localhost: the dev container's port forwarding connects to 127.0.0.1, and
  // Node otherwise may bind only to IPv6 ::1, which shows up as ERR_EMPTY_RESPONSE in the browser.
  server: { host: '127.0.0.1', port: 4321 },
  integrations: [sitemap(), pruneUnreferencedImages()],
  vite: {
    plugins: [tailwindcss()],
    resolve: { alias: { '@data': dataDir } },
    server: { fs: { allow: ['.', dataDir] } },
  },
});
