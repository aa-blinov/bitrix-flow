import { test, expect } from './fixtures';

test('вики показывает продуктовую и техническую документацию', async ({ page }) => {
  await page.route('**/api/wiki', (route) =>
    route.fulfill({
      json: {
        product: {
          id: 5,
          title: 'Продуктовая документация',
          markdown:
            '# Продукт\n\n## Разделы\n\n| Раздел | Путь |\n| --- | --- |\n| Проекты | /projects |\n\n[Проекты](/projects)',
          headings: [
            { id: 'продукт', text: 'Продукт', level: 1, line: 1 },
            { id: 'разделы', text: 'Разделы', level: 2, line: 3 },
          ],
          updatedAt: '2026-12-09T10:00:00+03:00',
          url: 'https://eora.bitrix24.ru/note/document/5/',
        },
        technical: {
          id: 7,
          title: 'Техническая документация',
          markdown: '# Техническая часть\n\n`Bitrix24` остаётся источником правды.',
          headings: [{ id: 'техническая-часть', text: 'Техническая часть', level: 1, line: 1 }],
          updatedAt: '2026-12-09T11:00:00+03:00',
          url: 'https://eora.bitrix24.ru/note/document/7/',
        },
      },
    }),
  );

  await page.goto('/wiki');
  await expect(page.getByRole('heading', { name: 'Документация', level: 1 })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Продукт', level: 1 })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Разделы', level: 2 })).toHaveAttribute(
    'id',
    'разделы',
  );
  await expect(page.getByRole('link', { name: 'Разделы', exact: true })).toHaveAttribute(
    'href',
    '#разделы',
  );
  await expect(page.getByRole('table')).toContainText('Проекты');
  await expect(page.getByRole('link', { name: 'Проекты', exact: true })).toHaveAttribute(
    'href',
    '/projects',
  );

  await page.getByRole('tab', { name: 'Техническая документация' }).click();
  await expect(page.getByRole('heading', { name: 'Техническая часть', level: 1 })).toBeVisible();
  await expect(page.getByText('Bitrix24', { exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Открыть в Bitrix24' })).toHaveAttribute(
    'href',
    'https://eora.bitrix24.ru/note/document/7/',
  );
});
