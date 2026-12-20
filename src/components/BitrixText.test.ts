import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import BitrixText, { MarkupPreview } from './BitrixText';

describe('BitrixText', () => {
  it('даёт инлайн-картинке доступное имя', () => {
    const html = renderToStaticMarkup(
      createElement(BitrixText, {
        text: '[IMG]https://example.com/image.png[/IMG]',
        markdown: true,
      }),
    );
    expect(html).toContain('alt="Изображение"');
  });
});

describe('MarkupPreview', () => {
  it('рендерит Markdown жирным текстом', () => {
    const html = renderToStaticMarkup(createElement(MarkupPreview, { text: 'Это **важно**' }));
    expect(html).toContain('<strong>важно</strong>');
  });

  it('рендерит теги Битрикса', () => {
    const html = renderToStaticMarkup(createElement(MarkupPreview, { text: 'Это [b]важно[/b]' }));
    expect(html).toContain('<strong>важно</strong>');
  });

  it('обычный текст без разметки не дублирует', () => {
    expect(renderToStaticMarkup(createElement(MarkupPreview, { text: 'просто текст' }))).toBe('');
    expect(renderToStaticMarkup(createElement(MarkupPreview, { text: '' }))).toBe('');
  });
});
