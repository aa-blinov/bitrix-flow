import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import BitrixText from './BitrixText';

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
