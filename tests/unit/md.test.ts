import { describe, expect, it } from 'vitest';
import { miniMarkdown } from '../../src/lib/md.ts';

describe('miniMarkdown', () => {
  it('renders paragraphs, lists, bold and links', () => {
    const html = miniMarkdown('Keep it **unplugged**.\n\n- one\n- two [law](https://www.legislation.gov.uk/)\n  continued');
    expect(html).toBe(
      '<p>Keep it <strong>unplugged</strong>.</p>\n<ul><li>one</li><li>two <a href="https://www.legislation.gov.uk/">law</a> continued</li></ul>',
    );
  });
  it('escapes HTML and ignores non-http links', () => {
    const html = miniMarkdown('<script>x</script> [a](javascript:alert(1))');
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('href="javascript');
  });
});
