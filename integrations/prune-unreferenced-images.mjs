// @ts-check
/**
 * Astro imports every evidence photo (src/lib/images.ts), and Vite copies each original into
 * dist/_astro/ even when only resized WebP versions are used, or when the photo belongs to an
 * unpublished draft. This removes any original image in dist/_astro/ that no built file refers
 * to, so unpublished evidence never ships.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ORIGINAL = /\.(jpe?g|png)$/i;
const TEXT = /\.(html|xml|json|csv|css|js|txt|webmanifest)$/i;

/** @returns {import('astro').AstroIntegration} */
export default function pruneUnreferencedImages() {
  return {
    name: 'unearthed:prune-unreferenced-images',
    hooks: {
      'astro:build:done': ({ dir, logger }) => {
        const root = fileURLToPath(dir);
        const assets = path.join(root, '_astro');
        if (!fs.existsSync(assets)) return;
        const candidates = fs.readdirSync(assets).filter((f) => ORIGINAL.test(f));
        if (candidates.length === 0) return;

        const referenced = new Set();
        /** @param {string} d */
        const walk = (d) => {
          for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
            const p = path.join(d, entry.name);
            if (entry.isDirectory()) walk(p);
            else if (TEXT.test(entry.name)) {
              const text = fs.readFileSync(p, 'utf8');
              for (const c of candidates) if (text.includes(c)) referenced.add(c);
            }
          }
        };
        walk(root);

        let removed = 0;
        for (const c of candidates) {
          if (!referenced.has(c)) {
            fs.rmSync(path.join(assets, c));
            removed++;
          }
        }
        logger.info(`Removed ${removed} unreferenced original image(s) from _astro/`);
      },
    },
  };
}
