import { test, expect, type Page } from './fixtures';

async function mockWiki(page: Page) {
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
        // Страница читает деревья из ответа: без них load() падает в ошибку уведомления.
        trees: {
          product: [
            {
              id: 5,
              title: 'Продуктовая документация',
              parentId: null,
              collectionId: null,
              position: 0,
              updatedAt: '2026-12-09T10:00:00+03:00',
              url: 'https://eora.bitrix24.ru/note/document/5/',
              children: [],
            },
          ],
          technical: [
            {
              id: 7,
              title: 'Техническая документация',
              parentId: null,
              collectionId: null,
              position: 0,
              updatedAt: '2026-12-09T11:00:00+03:00',
              url: 'https://eora.bitrix24.ru/note/document/7/',
              children: [],
            },
          ],
        },
      },
    }),
  );
}

test('вики показывает продуктовую и техническую документацию', async ({ page }) => {
  await mockWiki(page);

  await page.goto('/wiki');
  await expect(page.getByRole('heading', { name: 'Документация', level: 1 })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Продукт', level: 1 })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Разделы', level: 2 })).toHaveAttribute(
    'id',
    'разделы',
  );
  // Оглавление рендерится дважды: мобильным блоком над статьёй и десктопным aside.
  await expect(
    page.locator('#wiki-toc').getByRole('link', { name: 'Разделы', exact: true }),
  ).toHaveAttribute('href', '#разделы');
  await expect(page.getByRole('table')).toContainText('Проекты');
  await expect(page.getByRole('link', { name: 'Проекты', exact: true })).toHaveAttribute(
    'href',
    '/projects',
  );

  // Переход между разделами теперь через дерево статей, а не вкладки. Деревьев в разметке
  // два (мобильное details и десктопный aside), кликаем видимое.
  await page
    .locator('nav[aria-label="Иерархия статей"]')
    .filter({ visible: true })
    .getByRole('link', { name: 'Техническая документация' })
    .click();
  await expect(page.getByRole('heading', { name: 'Техническая часть', level: 1 })).toBeVisible();
  await expect(page.locator('article').getByText('Bitrix24', { exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Bitrix24', exact: true })).toHaveAttribute(
    'href',
    'https://eora.bitrix24.ru/note/document/7/',
  );
});

test('вики: сырой код ошибки портала не показывается человеку', async ({ page }) => {
  await page.route('**/api/wiki', (route) =>
    route.fulfill({
      status: 403,
      json: { error: 'WIKI_FAILED', message: 'BITRIX24_INVALID_RESPONSE (403)' },
    }),
  );

  await page.goto('/wiki');
  await expect(page.getByText('Не удалось загрузить документацию')).toBeVisible();
  await expect(page.getByText(/BITRIX24_INVALID_RESPONSE/)).toHaveCount(0);
});

test('вики: заголовок на телефоне не сжимается кнопками шапки', async ({ page }) => {
  await mockWiki(page);
  await page.setViewportSize({ width: 412, height: 915 });

  await page.goto('/wiki');
  const heading = page.getByRole('heading', { name: 'Документация', level: 1 });
  await expect(heading).toBeVisible();
  // Обрезанный заголовок («Документац..») шире своего бокса: текст не влезает целиком.
  const [clientWidth, scrollWidth] = await heading.evaluate((el) => [
    el.clientWidth,
    el.scrollWidth,
  ]);
  expect(scrollWidth).toBeLessThanOrEqual(clientWidth + 1);
  // Обновление осталось доступным по имени, хотя текст кнопки на телефоне свёрнут в иконку.
  await expect(page.getByRole('button', { name: 'Обновить' })).toBeVisible();
});
