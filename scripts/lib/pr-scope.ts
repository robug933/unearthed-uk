/**
 * What a pull request changes: evidence data (reports, listings, products, sellers, corrections)
 * or everything else (the site, the API Worker, tooling, and the hazard, marketplace and
 * regulation lists that the code depends on). A pull request may do one or the other, not both,
 * so data can be reviewed and merged on its own. Website submission branches may only change data.
 *
 * Plain TypeScript with no imports, so CI runs it with Node's built-in type stripping.
 */

const DATA_RECORD = /^data\/(?:reports|listings|products|sellers|responses)\/|^data\/corrections\.yaml$/;

export const isDataRecord = (path: string) => DATA_RECORD.test(path);

export interface Scope {
  kind: 'data' | 'code' | 'mixed' | 'empty';
  data: string[];
  code: string[];
  problems: string[];
}

export function prScope(files: string[], headRef: string): Scope {
  const data = files.filter(isDataRecord);
  const code = files.filter((f) => !isDataRecord(f));
  const kind = !files.length ? 'empty' : data.length && code.length ? 'mixed' : data.length ? 'data' : 'code';
  const list = (fs: string[]) => fs.slice(0, 8).map((f) => `\`${f}\``).join(', ') + (fs.length > 8 ? ` and ${fs.length - 8} more` : '');
  const problems: string[] = [];
  if (headRef.startsWith('submission/') && code.length) {
    problems.push(`Website submission branches may only change evidence data, but this one also changes ${list(code)}.`);
  } else if (kind === 'mixed') {
    problems.push(
      `This pull request changes both evidence data (${list(data)}) and the site, API or tooling (${list(code)}). ` +
        'Please split it into two pull requests, so the data can be reviewed and merged on its own.',
    );
  }
  return { kind, data, code, problems };
}
