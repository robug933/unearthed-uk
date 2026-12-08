import { createSatteriMarkdownProcessor } from '@astrojs/markdown-satteri';
import { describe, expect, it } from 'vitest';
import { isSafeUrl, markdownProblems, safeMarkdownPlugin } from '../../src/lib/safe-markdown.ts';

/** The site's own Markdown pipeline, with the plugin as astro.config.mjs adds it. */
async function render(md: string): Promise<string> {
  const processor = await createSatteriMarkdownProcessor({ mdastPlugins: [safeMarkdownPlugin] });
  return (await processor.render(md)).code;
}

describe('isSafeUrl', () => {
  it.each(['https://example.com', 'http://example.com', 'mailto:a@example.com', '/products/x/', '#top', '../a', 'photos/a.jpg', '//example.com'])(
    'allows %s',
    (url) => expect(isSafeUrl(url)).toBe(true),
  );
  it.each(['javascript:alert(1)', 'JavaScript:alert(1)', ' javascript:x', 'java\tscript:x', 'data:text/html,x', 'vbscript:x', 'file:///etc/passwd'])(
    'refuses %s',
    (url) => expect(isSafeUrl(url)).toBe(false),
  );
});

describe('rendering bodies', () => {
  it('shows HTML as text', async () => {
    const html = await render('Hi <img src=x onerror=alert(1)> there\n\n<div>block</div>\n\n<!-- note -->\n');
    expect(html).not.toMatch(/<img|<div|<!--/);
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(html).toContain('&lt;div&gt;block&lt;/div&gt;');
  });

  it('keeps the text of links it can’t allow, and the safe links', async () => {
    const html = await render(
      '[a **b**](javascript&#58;alert(1)) <javascript:alert(2)> [ok](https://example.com) [m](mailto:a@example.com) [r](../x)\n\n' +
        '![pic](data:image/svg+xml,x) ![fine](/x.png)\n\n[ref][d] and [ok ref][e]\n\n[d]: javascript:alert(3)\n[e]: https://example.org\n',
    );
    expect(html).not.toMatch(/(?:href|src)="(?:javascript|data):/i);
    expect(html).toContain('a <strong>b</strong>');
    expect(html).toContain('<a href="https://example.com">ok</a>');
    expect(html).toContain('<a href="mailto:a@example.com">m</a>');
    expect(html).toContain('<a href="../x">r</a>');
    expect(html).toContain('<a href="https://example.org">ok ref</a>');
    expect(html).toContain('src="/x.png"');
    expect(html).not.toContain('src="data:');
  });

  it('leaves ordinary Markdown alone', async () => {
    expect(await render('**Bold**, *italic*, a list:\n\n- one\n- two\n\nVoltage < 5V and 3 > 2.\n')).toBe(
      await (await createSatteriMarkdownProcessor()).render('**Bold**, *italic*, a list:\n\n- one\n- two\n\nVoltage < 5V and 3 > 2.\n').then((r) => r.code),
    );
  });
});

describe('markdownProblems', () => {
  it('finds nothing in plain Markdown', () => {
    expect(markdownProblems('I paid £5 < £10. See [the listing](https://example.com/x) or [this page](/guides/).\n\n[ref]: https://example.org\n')).toEqual([]);
  });

  it.each([
    ['<b>bold</b>', 'contains HTML'],
    ['a <img src=x onerror=alert(1)> b', 'contains HTML'],
    ['<!-- hidden -->', 'contains HTML'],
    ['[x](javascript:alert(1))', 'has a link to "javascript:alert(1'],
    ['[x](javascript&#58;alert(1))', 'has a link'],
    ['[x](javascript\\:alert(1))', 'has a link'],
    ['<javascript:alert(1)>', 'has a link'],
    ['![x](data:image/svg+xml,y)', 'has a link'],
    ['[r]\n\n[r]: vbscript:x', 'has a link'],
  ])('flags %j', (body, expected) => {
    expect(markdownProblems(body).join('\n')).toContain(expected);
  });
});
