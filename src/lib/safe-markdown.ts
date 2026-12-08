/**
 * Report and response bodies are written by contributors, including anyone who submits online, so
 * they're rendered as plain Markdown:
 *   - HTML in a body shows as text, never as markup;
 *   - links and images may only point to web pages (http, https), email addresses (mailto) or
 *     places on this site (relative URLs). Any other link keeps its text and loses the link.
 *
 * `safeMarkdownPlugin` does this in the site's Markdown pipeline (astro.config.mjs), so nothing
 * gets through whatever the data says. `markdownProblems` finds the same things for the validator
 * (scripts/lib/validate-data.ts), so they're fixed in the pull request instead of quietly changed.
 */

const SAFE_SCHEMES = new Set(['http', 'https', 'mailto']);

/** A link or image URL a body may use: http(s), mailto, or relative (no scheme). */
export function isSafeUrl(url: string): boolean {
  // Browsers ignore control characters and spaces in a scheme ("java\tscript:"), so drop them first.
  const scheme = url.replace(/[\u0000- \u007f-\u009f]/g, '').match(/^([a-z][a-z0-9+.-]*):/i)?.[1];
  return scheme === undefined || SAFE_SCHEMES.has(scheme.toLowerCase());
}

/** The parts of a Markdown node this plugin reads (Sätteri's mdast nodes, the same shapes as remark's). */
interface Node {
  type: string;
  value?: string;
  url?: string;
  alt?: string | null;
  children?: Node[];
}
interface Context {
  replaceNode(node: Node, replacement: Node | Node[]): void;
  removeNode(node: Node): void;
}

/** A Sätteri mdast plugin (markdown.processor in astro.config.mjs). */
export const safeMarkdownPlugin = {
  name: 'unearthed-safe-markdown',
  html(node: Node, ctx: Context) {
    ctx.replaceNode(node, { type: 'text', value: node.value ?? '' });
  },
  link(node: Node, ctx: Context) {
    if (!isSafeUrl(node.url ?? '')) ctx.replaceNode(node, node.children ?? []);
  },
  image(node: Node, ctx: Context) {
    if (!isSafeUrl(node.url ?? '')) ctx.replaceNode(node, { type: 'text', value: node.alt ?? '' });
  },
  // Reference-style links ([text][ref]) go through their definition; without it they stay text.
  definition(node: Node, ctx: Context) {
    if (!isSafeUrl(node.url ?? '')) ctx.removeNode(node);
  },
};

/**
 * What the validator reports: HTML, and link or image URLs that aren't allowed. It reads the text
 * rather than parsing it, so it can flag a little more than the plugin changes (HTML inside a code
 * span, say); the plugin is what keeps the site safe either way.
 */
export function markdownProblems(body: string): string[] {
  const problems: string[] = [];
  const quote = (s: string) => JSON.stringify(s.length > 40 ? `${s.slice(0, 40)}…` : s);

  // Tags (<b>, </b>, <br/>), comments, declarations and processing instructions, as CommonMark reads them.
  const html = body.match(/<(?:[a-z][a-z0-9-]*(?:\s[^<>]*)?\/?>|\/[a-z][a-z0-9-]*\s*>|!--|![a-z]|!\[CDATA\[|\?[^>]*\?>)/i);
  if (html) problems.push(`contains HTML (${quote(html[0])}). Write it as plain Markdown: HTML is shown as text, not used.`);

  // Undo the character references and backslash escapes Markdown would undo, so "javascript&#58;"
  // reads as it renders.
  const decode = (s: string) =>
    s
      .replace(/&#x([0-9a-f]+);?/gi, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))
      .replace(/&#(\d+);?/g, (_, d: string) => String.fromCodePoint(Number(d)))
      .replace(/&colon;/gi, ':')
      .replace(/&(?:tab|newline);/gi, '')
      .replace(/\\([!-/:-@[-`{-~])/g, '$1');
  const urls = [
    ...body.matchAll(/\]\(\s*<?([^)\s>]*)/g), // [text](url) and ![alt](url)
    ...body.matchAll(/<([a-z][a-z0-9+.-]{1,31}:[^\s<>]*)>/gi), // <scheme:...>
    ...body.matchAll(/^ {0,3}\[[^\]\n]+\]:\s*<?([^\s>]+)/gm), // [ref]: url
  ].map((m) => m[1]!);
  for (const url of urls) {
    if (!isSafeUrl(decode(url))) {
      problems.push(`has a link to ${quote(url)}. Links may only go to web pages (https://…), email addresses (mailto:…) or pages on this site.`);
    }
  }
  return problems;
}
