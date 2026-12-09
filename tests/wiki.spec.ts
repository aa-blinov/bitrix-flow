import { test, expect } from './fixtures';

test('вики показывает продуктовую и техническую документацию', async ({ page }) => {
  await page.route('**/api/wiki', (route) =>
    route.fulfill({
      json: {
        product: {
          id: 5,
          title: 'Продуктовая документация',
          markdown:
            '# Продукт\n\n**Как работать с проектами**\n\n- **Раздел:** Проекты; **Путь:** /projects\n\n[Проекты](/projects)',
          updatedAt: '2026-12-09T10:00:00+03:00',
          url: 'https://eora.bitrix24.ru/note/document/5/',
        },
        technical: {
          id: 7,
          title: 'Техническая документация',
          markdown: '# Техническая часть\n\n`Bitrix24` остаётся источником правды.',
          updatedAt: '2026-12-09T11:00:00+03:00',
          url: 'https://eora.bitrix24.ru/note/document/7/',
        },
      },
    }),
  );

  await page.goto('/wiki');
  await expect(page.getByRole('heading', { name: 'Документация', level: 1 })).toBeVisible();
  await expect(page.getByText('Продукт', { exact: true })).toBeVisible();
  await expect(page.getByText(/Раздел:/).first()).toBeVisible();
  await expect(page.getByText(/Проекты/).first()).toBeVisible();
  await expect(page.getByRole('link', { name: 'Проекты', exact: true })).toHaveAttribute(
    'href',
    '/projects',
  );

  await page.getByRole('tab', { name: 'Техническая документация' }).click();
  await expect(page.getByText('Техническая часть', { exact: true })).toBeVisible();
  await expect(page.getByText('Bitrix24', { exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Открыть в Bitrix24' })).toHaveAttribute(
    'href',
    'https://eora.bitrix24.ru/note/document/7/',
  );
});
