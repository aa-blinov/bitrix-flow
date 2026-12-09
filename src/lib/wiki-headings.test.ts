import { describe, expect, it } from 'vitest';
import { extractWikiHeadings } from './wiki-headings';

describe('extractWikiHeadings', () => {
  it('builds stable anchors and skips fenced code', () => {
    const headings = extractWikiHeadings(
      '# Главная\n\n## Раздел\n\n```md\n## Не заголовок\n```\n\n## Раздел\n\n### Подраздел',
    );
    expect(headings).toEqual([
      { id: 'главная', text: 'Главная', level: 1, line: 1 },
      { id: 'раздел', text: 'Раздел', level: 2, line: 3 },
      { id: 'раздел-2', text: 'Раздел', level: 2, line: 9 },
      { id: 'подраздел', text: 'Подраздел', level: 3, line: 11 },
    ]);
  });

  it('keeps link text but drops the URL from the anchor label', () => {
    expect(extractWikiHeadings('## [Проекты](/projects) и `API`')).toEqual([
      { id: 'проекты-и-api', text: 'Проекты и API', level: 2, line: 1 },
    ]);
  });

  it('uses GFM text and includes headings inside footnotes', () => {
    const markdown = [
      '# Foo ~~Bar~~ Baz',
      '',
      'Text[^1]',
      '',
      '[^1]: Note',
      '    ## Inside footnote',
    ].join('\n');
    expect(extractWikiHeadings(markdown).map(({ id, text }) => ({ id, text }))).toEqual([
      { id: 'foo-bar-baz', text: 'Foo Bar Baz' },
      { id: 'inside-footnote', text: 'Inside footnote' },
    ]);
  });

  it('does not reuse generated footnote IDs', () => {
    const markdown = '# Footnote label\n\nText[^1]\n\n[^1]: Note';
    expect(extractWikiHeadings(markdown)[0]?.id).toBe('footnote-label-document');
  });

  it('makes duplicate and colliding anchors unique', () => {
    expect(extractWikiHeadings('# Foo\n# Foo\n# Foo-2').map((heading) => heading.id)).toEqual([
      'foo',
      'foo-2',
      'foo-2-2',
    ]);
  });

  it('uses the Markdown parser for multiline Setext headings and quoted fences', () => {
    const markdown = [
      'Foo',
      'Bar',
      '---',
      '> Quoted',
      '> ---',
      '> ```',
      '> ## Phantom',
      '> ```',
      '- ```',
      '  ## Listed phantom',
      '  ```',
      '## Real',
    ].join('\n');
    expect(extractWikiHeadings(markdown).map(({ id, text }) => ({ id, text }))).toEqual([
      { id: 'foo-bar', text: 'Foo Bar' },
      { id: 'quoted', text: 'Quoted' },
      { id: 'real', text: 'Real' },
    ]);
  });

  it('recognizes indented, Setext, quoted and listed headings but skips raw HTML', () => {
    const markdown = [
      '  ## Indented',
      'Setext',
      '---',
      '> ## Quoted',
      '- ## Listed',
      '<div>',
      '## Phantom',
      '</div>',
      '',
      '```md`oops```',
      '## Real',
    ].join('\n');
    expect(extractWikiHeadings(markdown).map(({ id, text }) => ({ id, text }))).toEqual([
      { id: 'indented', text: 'Indented' },
      { id: 'setext', text: 'Setext' },
      { id: 'quoted', text: 'Quoted' },
      { id: 'listed', text: 'Listed' },
      { id: 'real', text: 'Real' },
    ]);
  });
});
