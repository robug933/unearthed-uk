/**
 * Astro content loader for the data/ directory. It reads files with the same code as the
 * validator (fs-data.ts), then Astro checks each entry against the collection schema, so a
 * malformed file fails the build.
 */
import path from 'node:path';
import type { Loader } from 'astro/loaders';
import { displayPath, loadRawCollection, resolveDataDir } from './fs-data.ts';
import { MARKDOWN_COLLECTIONS, type CollectionName } from './schema.ts';

export function dataLoader(collection: CollectionName): Loader {
  return {
    name: `unearthed:${collection}`,
    load: async ({ store, parseData, renderMarkdown, generateDigest, watcher, logger }) => {
      const dataDir = resolveDataDir();

      const sync = async () => {
        const { entries, issues } = loadRawCollection(dataDir, collection);
        if (issues.length) {
          const msg = issues.map((i) => `${i.file}: ${i.message}`).join('\n');
          if (watcher) logger.error(msg);
          else throw new Error(`Data files could not be read:\n${msg}`);
        }
        store.clear();
        for (const e of entries) {
          const data = await parseData({ id: e.id, data: e.data, filePath: e.filePath });
          store.set({
            id: e.id,
            data,
            body: e.body,
            filePath: displayPath(e.filePath),
            digest: generateDigest({ data: e.data, body: e.body ?? '' }),
            rendered: MARKDOWN_COLLECTIONS.has(collection) && e.body ? await renderMarkdown(e.body) : undefined,
          });
        }
      };

      await sync();

      if (watcher) {
        watcher.add(dataDir);
        const onChange = async (file: string) => {
          if (!path.resolve(file).startsWith(dataDir + path.sep)) return;
          if (!/\.(ya?ml|md)$/.test(file)) return;
          logger.info(`Reloading ${collection} (${displayPath(file)} changed)`);
          await sync();
        };
        watcher.on('change', onChange);
        watcher.on('add', onChange);
        watcher.on('unlink', onChange);
      }
    },
  };
}
