/**
 * Make submitted text safe to put in a GitHub issue or pull request body written by the App.
 *
 * Escaping markdown isn't enough: GitHub turns `@name`, `#123`, `owner/repo#123` and bare URLs
 * into mentions, references and links after rendering, so a backslash doesn't stop them. A
 * zero-width space (as an HTML entity) after `@` and `#`, and inside `://` and `www.`, does, and
 * reads the same. Line breaks become spaces, so text can't start a heading, list or checklist.
 */
const ZWSP = '&#8203;';

export function mdText(text: string): string {
  return text
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[\\`*_[\]()<>|~!&]/g, (c) => `\\${c}`)
    .replace(/[@#]/g, (c) => `${c}${ZWSP}`)
    .replace(/:\/\//g, `:${ZWSP}//`)
    .replace(/\bwww\./gi, (w) => `${w.slice(0, 3)}${ZWSP}.`);
}
