import type { Page } from '@playwright/test';
import { test, expect } from './fixtures';

const SPRINTS = [
  { id: '7', name: 'Неделя 50', status: 'active' },
  { id: '8', name: 'Неделя 51', status: 'planned' },
  { id: '6', name: 'Неделя 49', status: 'completed' },
];

async function mockTask(page: Page, tags: () => string[]) {
  await page.route('**/api/bitrix/tasks.task.get**', async (route) => {
    const tagged = route.request().postData()?.includes('TAGS');
    await route.fulfill({
      json: {
        result: {
          task: tagged
            ? { id: '1001', tags: tags() }
            : {
                id: '1001',
                title: 'Задача',
                description: 'Описание',
                status: '2',
                priority: '1',
                groupId: '10',
              },
        },
      },
    });
  });
}

test('спринт задачи меняется из окна задачи через API спринтов', async ({ page }) => {
  let current = '';
  const posts: Array<Record<string, unknown>> = [];
  await page.route('**/api/sprints*', async (route) => {
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON();
      posts.push(body);
      current = body.to === 'backlog' ? '' : body.to;
      await route.fulfill({ json: { taskId: '1001', sprintId: current || null, moved: true } });
      return;
    }
    if (route.request().url().includes('options=1')) {
      await route.fulfill({ json: { sprints: SPRINTS } });
      return;
    }
    await route.continue();
  });
  await mockTask(page, () => (current ? [`sprint:${current}`, 'P1', 'M'] : ['P1', 'M']));

  await page.goto('/all-tasks?task=1001');
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  const select = dialog.getByRole('combobox', { name: 'Спринт задачи' });
  await select.click();
  // Завершённая неделя не предлагается: в неё сервер всё равно не пустит.
  await expect(page.getByRole('option', { name: 'Неделя 49' })).toHaveCount(0);
  await page.getByRole('option', { name: 'Неделя 51', exact: true }).click();

  await expect.poll(() => posts.length).toBe(1);
  expect(posts[0]).toEqual({ action: 'moveTask', taskId: '1001', to: '8' });
  await expect(select).toContainText('Неделя 51');

  await select.click();
  await page.getByRole('option', { name: 'Бэклог (без спринта)' }).click();
  await expect.poll(() => posts.length).toBe(2);
  expect(posts[1]).toEqual({ action: 'moveTask', taskId: '1001', to: 'backlog' });
});

test('незакрытую задачу из завершённой недели можно унести в другую', async ({ page }) => {
  const posts: Array<Record<string, unknown>> = [];
  await page.route('**/api/sprints*', async (route) => {
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON();
      posts.push(body);
      await route.fulfill({ json: { taskId: '1001', sprintId: body.to || null, moved: true } });
      return;
    }
    if (route.request().url().includes('options=1')) {
      await route.fulfill({ json: { sprints: SPRINTS } });
      return;
    }
    await route.continue();
  });
  await mockTask(page, () => ['sprint:6', 'P1', 'M']);

  await page.goto('/all-tasks?task=1001');
  const dialog = page.getByRole('dialog');
  const select = dialog.getByRole('combobox', { name: 'Спринт задачи' });
  await expect(select).toBeEnabled();
  await select.click();
  await page.getByRole('option', { name: 'Неделя 51', exact: true }).click();
  await expect.poll(() => posts.length).toBe(1);
  expect(posts[0]).toEqual({ action: 'moveTask', taskId: '1001', to: '8' });
});

test('XL-задачу окно не даёт поставить в спринт и объясняет почему', async ({ page }) => {
  await page.route('**/api/sprints*', async (route) => {
    if (route.request().url().includes('options=1')) {
      await route.fulfill({ json: { sprints: SPRINTS } });
      return;
    }
    await route.continue();
  });
  await mockTask(page, () => ['P1', 'XL']);

  await page.goto('/all-tasks?task=1001');
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('combobox', { name: 'Спринт задачи' })).toBeDisabled();
  await expect(
    dialog
      .getByRole('region', { name: 'Спринт' })
      .getByText('XL в спринт не попадает: разбейте задачу или поставьте размер меньше.'),
  ).toBeVisible();
});
