/**
 * Reads the raw files under the data directory. Node-only.
 *
 * This is the single code path that turns files into entries: the Astro content loader
 * (src/lib/astro-loader.ts), the validator and the scaffolder all use it, so an ID means the
 * same thing everywhere.
 */
import fs from 'node:fs';
import path from 'node:path';
import { parse as parseYaml, YAMLParseError } from 'yaml';
import { COLLECTIONS, LIST_COLLECTIONS, MARKDOWN_COLLECTIONS, type CollectionName } from './schema.ts';

export interface RawEntry {
  id: string;
  /** Absolute path of the file the entry came from. */
  filePath: string;
  data: Record<string, unknown>;
  body?: string;
}

export interface RawIssue {
  file: string;
  message: string;
}

/** Where the data lives. `DATA_DIR` lets tests and fixture builds point elsewhere. */
export function resolveDataDir(cwd = process.cwd()): string {
  return path.resolve(cwd, process.env.DATA_DIR || 'data');
}

function readYaml(file: string): unknown {
  // The core schema keeps dates as strings, which is what the schemas expect.
  return parseYaml(fs.readFileSync(file, 'utf8'), { schema: 'core', prettyErrors: true, uniqueKeys: true });
}

const FRONT_MATTER_RE = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/;

export function splitFrontMatter(source: string): { data: unknown; body: string } | undefined {
  const m = FRONT_MATTER_RE.exec(source);
  if (!m) return undefined;
  return { data: parseYaml(m[1]!, { schema: 'core', prettyErrors: true, uniqueKeys: true }), body: m[2]!.trim() };
}

function glob(dataDir: string, pattern: string): string[] {
  return fs
    .globSync(pattern, { cwd: dataDir })
    .map((p) => p.split(path.sep).join('/'))
    .sort();
}

function idFor(collection: CollectionName, rel: string): string {
  switch (collection) {
    case 'reports':
      // reports/2026/2026-11-20-ab12/report.md -> 2026-11-20-ab12
      return rel.split('/')[2]!;
    case 'sellers':
    case 'listings':
      // listings/amazon-uk/B0ABCDEFGH.yaml -> amazon-uk/B0ABCDEFGH
      return rel.split('/').slice(1).join('/').replace(/\.yaml$/, '');
    default:
      return path.posix.basename(rel).replace(/\.(yaml|md)$/, '');
  }
}

function describeYamlError(e: unknown): string {
  if (e instanceof YAMLParseError) return `YAML syntax error: ${e.message.split('\n')[0]}`;
  return `could not be read: ${(e as Error).message}`;
}

/** Load one collection's raw entries. Files that cannot be parsed are reported, not thrown. */
export function loadRawCollection(
  dataDir: string,
  collection: CollectionName,
): { entries: RawEntry[]; issues: RawIssue[] } {
  const entries: RawEntry[] = [];
  const issues: RawIssue[] = [];
  const { pattern } = COLLECTIONS[collection];

  for (const rel of glob(dataDir, pattern)) {
    const filePath = path.join(dataDir, rel);
    const file = displayPath(filePath);
    try {
      if (LIST_COLLECTIONS.has(collection)) {
        const list = readYaml(filePath);
        if (!Array.isArray(list)) {
          issues.push({ file, message: 'must be a YAML list of entries, each with an `id`' });
          continue;
        }
        list.forEach((item, i) => {
          const id = item && typeof item === 'object' && typeof item.id === 'string' ? item.id : `#${i + 1}`;
          entries.push({ id, filePath, data: item as Record<string, unknown> });
        });
      } else if (MARKDOWN_COLLECTIONS.has(collection)) {
        const parsed = splitFrontMatter(fs.readFileSync(filePath, 'utf8'));
        if (!parsed) {
          issues.push({ file, message: 'must start with YAML front matter between two "---" lines' });
          continue;
        }
        entries.push({
          id: idFor(collection, rel),
          filePath,
          data: (parsed.data ?? {}) as Record<string, unknown>,
          body: parsed.body,
        });
      } else {
        const data = readYaml(filePath);
        if (!data || typeof data !== 'object' || Array.isArray(data)) {
          issues.push({ file, message: 'must be a YAML mapping (key: value pairs)' });
          continue;
        }
        entries.push({ id: idFor(collection, rel), filePath, data: data as Record<string, unknown> });
      }
    } catch (e) {
      issues.push({ file, message: describeYamlError(e) });
    }
  }
  return { entries, issues };
}

export type RawData = Record<CollectionName, RawEntry[]>;

export function loadRawData(dataDir: string): { data: RawData; issues: RawIssue[] } {
  const issues: RawIssue[] = [];
  const data = {} as RawData;
  for (const name of Object.keys(COLLECTIONS) as CollectionName[]) {
    const r = loadRawCollection(dataDir, name);
    data[name] = r.entries;
    issues.push(...r.issues);
  }
  return { data, issues };
}

/** Photo files on disk for a report, given its report.md path. */
export function listReportPhotos(reportFilePath: string): string[] {
  const dir = path.join(path.dirname(reportFilePath), 'photos');
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => !f.startsWith('.'))
    .sort();
}

/** Relative path of a file for messages, e.g. "data/listings/amazon-uk/B0….yaml". */
export function displayPath(filePath: string, cwd = process.cwd()): string {
  return path.relative(cwd, filePath).split(path.sep).join('/');
}
