import { readFileSync } from 'node:fs';
import { test, expect, type Locator, type Page } from './fixtures';

async function choose(page: Page, field: Locator, value: string) {
  await field.click();
  await page.getByRole('listbox').locator(`[role="option"][data-value="${value}"]`).click();
}

const parentTask = {
  id: '201',
  title: 'Контекстный родитель',
  description: '',
  status: '1',
  priority: '1',
  groupId: '10',
  groupName: 'Разработка API v2',
  responsibleId: '1',
  responsibleName: 'Анна Кузнецова',
  creatorId: '1',
  creatorName: 'Анна Кузнецова',
  createdDate: '2026-03-01T09:00:00+03:00',
  changedDate: '2026-03-01T09:00:00+03:00',
  stageId: '100',
  commentsCount: '0',
};

const childTask = {
  ...parentTask,
  id: '202',
  title: 'Найденная подзадача',
  parentId: '201',
  stageId: '101',
};

test('список: массовая правка и CSV видят контекстного родителя', async ({ page }) => {
  await page.route('**/api/tasks/all?*', (route) =>
    route.fulfill({
      json: {
        tasks: [childTask],
        ancestors: [parentTask],
        total: 1,
        nextOffset: null,
        page: 1,
      },
    }),
  );

  await page.goto('/all-tasks?group=hierarchy');
  await expect(page.getByRole('button', { name: parentTask.title, exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: childTask.title, exact: true })).toBeVisible();

  await page.getByRole('checkbox', { name: `Выбрать задачу ${parentTask.title}` }).check();
  await page.getByRole('checkbox', { name: `Выбрать задачу ${childTask.title}` }).check();

  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Выгрузить CSV', exact: true }).click();
  const csv = readFileSync((await (await download).path())!, 'utf8');
  expect(csv).toContain(parentTask.title);
  expect(csv).toContain(childTask.title);

  const completed: string[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.pathname.endsWith('/api/bitrix/tasks.task.complete')) {
      completed.push(new URLSearchParams(request.postData() || '').get('taskId') || '');
    }
  });
  await choose(page, page.getByRole('combobox', { name: 'Сменить статус' }), 'done');
  await expect.poll(() => [...completed].sort()).toEqual(['201', '202']);
});

test('все задачи: ссылка unassigned становится общим фильтром none', async ({ page }) => {
  const requests: URL[] = [];
  await page.route('**/api/tasks/all?*', (route) => {
    requests.push(new URL(route.request().url()));
    return route.fulfill({
      json: { tasks: [], ancestors: [], total: 0, nextOffset: null, page: 1 },
    });
  });

  await page.goto('/all-tasks?assignee=unassigned');
  await expect.poll(() => requests.length).toBeGreaterThan(0);
  await expect.poll(() => new URL(page.url()).searchParams.get('filters')).toBe('assignee:none');

  expect(requests.every((url) => url.searchParams.get('assigneeId') === 'none')).toBe(true);
  expect(requests.some((url) => url.searchParams.has('unassigned'))).toBe(false);
  expect(new URL(page.url()).searchParams.has('assignee')).toBe(false);
  await expect(page.getByRole('button', { name: /Фильтры\s*1/ })).toBeVisible();
});

test('список: закрытие карточки не оставляет её в истории браузера', async ({ page }) => {
  await page.goto('/all-tasks');
  await page
    .getByRole('button', { name: 'Перевести справочники на GraphQL', exact: true })
    .first()
    .click();
  await expect(page).toHaveURL(/task=101/);

  await page.getByRole('dialog').getByRole('button', { name: 'Закрыть задачу' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.goBack();

  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(new URL(page.url()).searchParams.has('task')).toBe(false);
});

test('доска: закрытие карточки не оставляет её в истории браузера', async ({ page }) => {
  await page.goto('/projects/10');
  const title = 'Перевести справочники на GraphQL';
  await page.getByRole('button', { name: `Открыть задачу ${title}` }).click();
  await expect(page).toHaveURL(/task=101/);

  await page.getByRole('dialog').getByRole('button', { name: 'Закрыть задачу' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.goBack();

  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(new URL(page.url()).searchParams.has('task')).toBe(false);
});

test(
  'канбан: на телефоне ошибка заменяет пустое состояние и повторяет загрузку',
  { tag: '@mobile' },
  async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'mobile');
    let failBoard = true;
    await page.route('**/api/tasks/all?*', async (route) => {
      const url = new URL(route.request().url());
      if (failBoard && url.searchParams.get('board') === '1') {
        await route.fulfill({ status: 500, json: { error: 'fail' } });
        return;
      }
      await route.continue();
    });

    await page.goto('/projects/10');
    const alert = page.getByRole('alert').filter({ hasText: 'Не все колонки обновились' });
    await expect(alert).toBeVisible();
    await expect(page.getByText('Нет задач', { exact: true })).toHaveCount(0);

    failBoard = false;
    await alert.getByRole('button', { name: 'Повторить' }).click();
    await expect(alert).toHaveCount(0);
    await expect(page.getByText('Перевести справочники на GraphQL').first()).toBeVisible();
  },
);

test('карточка: двойной Enter создаёт подзадачу один раз', async ({ page }) => {
  let release = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let creates = 0;
  await page.route('**/api/bitrix/tasks.task.add**', async (route) => {
    creates += 1;
    await gate;
    await route.fulfill({ json: { result: { task: { id: '999' } } } });
  });

  await page.goto('/all-tasks');
  await page
    .getByRole('button', { name: 'Перевести справочники на GraphQL', exact: true })
    .first()
    .click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Создать новую' }).click();
  const input = dialog.getByRole('textbox', { name: 'Название подзадачи' });
  await input.fill('Новая подзадача');
  const add = dialog.getByRole('button', { name: 'Добавить подзадачу' });

  try {
    await input.press('Enter');
    await expect(add).toBeDisabled();
    await input.press('Enter');
    expect(creates).toBe(1);
  } finally {
    release();
  }

  await expect(input).toHaveCount(0);
  expect(creates).toBe(1);
});
