import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { WikiMarkdown } from './WikiMarkdown';

describe('WikiMarkdown', () => {
  it('renders semantic headings with anchors and GFM tables', () => {
    const html = renderToStaticMarkup(
      createElement(WikiMarkdown, {
        markdown:
          '# Главная\n\n## Раздел\n\n| A | B |\n| :--- | ---: |\n| 1 | 2 |\n\n[Проекты](/projects) [Телефон](tel:+71234567890)',
        headings: [
          { id: 'главная', text: 'Главная', level: 1, line: 1 },
          { id: 'раздел', text: 'Раздел', level: 2, line: 3 },
        ],
      }),
    );
    expect(html).toContain('<h1 id="главная"');
    expect(html).toContain('<h2 id="раздел"');
    expect(html).toContain('<table');
    expect(html).toContain('text-align:right');
    expect(html).toContain('href="/projects"');
    expect(html).toContain('href="tel:+71234567890"');
  });

  it('preserves generated footnote heading IDs and classes', () => {
    const html = renderToStaticMarkup(
      createElement(WikiMarkdown, {
        markdown: '# Section 4\n\nText[^1]\n\n[^1]: Note\n    ## Inside footnote',
        headings: [
          { id: 'section-4', text: 'Section 4', level: 1, line: 1 },
          { id: 'inside-footnote', text: 'Inside footnote', level: 2, line: 6 },
        ],
      }),
    );
    expect(html).toContain('id="footnote-label"');
    expect(html).toContain('class="sr-only"');
    expect(html).toContain('id="inside-footnote"');
    expect(html).not.toContain('id="section-0"');
  });

  it('does not execute raw HTML or dangerous links', () => {
    const html = renderToStaticMarkup(
      createElement(WikiMarkdown, {
        markdown: '<script>alert(1)</script>\n\n[Плохо](javascript:alert(1))',
        headings: [],
      }),
    );
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('href="javascript:');
  });
});
