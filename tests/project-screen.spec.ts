import { MongoClient } from 'mongodb';
import { test, expect, type Page } from './fixtures';

const title = (prefix: string) => `${prefix} ${Date.now()}`;

test.afterEach(async ({ testDb }) => {
  const client = new MongoClient(process.env.TEST_MONGO_URL || 'mongodb://127.0.0.1:27018');
  try {
    const db = client.db(testDb);
    await db.collection('task_mirror').deleteMany({ 'data.title': /^QA экран проекта/ });
    await db.collection('tasks').deleteMany({ title: /^QA экран проекта/ });
  } finally {
    await client.close();
  }
});

const VIEWS = ['Канбан', 'Список', 'Сроки', 'Календарь', 'Гант', 'Лента'];

function mockTask(id: string, titleText: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    title: titleText,
    description: 'Описание задачи',
    status: '2',
    priority: '1',
    groupId: '10',
    responsibleId: '1',
    responsibleName: 'Анна Кузнецова',
    changedDate: '2026-12-01T10:00:00.000Z',
    tags: ['P1', 'Фича', 'M'],
    deadline: null,
    ...extra,
  };
}

async function mockTasks(page: Page, tasks: Array<Record<string, unknown>>) {
  await page.route('**/api/tasks/all?**', (route) =>
    route.fulfill({ json: { tasks, total: tasks.length } }),
  );
  await page.route('**/api/projects/gantt?**', (route) => route.fulfill({ json: { links: [] } }));
}

test('вкладки вида держат фокус с клавиатуры и связаны с панелью', async ({ page }) => {
  await page.goto('/projects/10');
  const kanban = page.getByRole('tab', { name: 'Канбан', exact: true });
  await expect(kanban).toBeVisible();
  await kanban.focus();
  await page.keyboard.press('ArrowRight');
  const grid = page.getByRole('tab', { name: 'Список', exact: true });
  await expect(grid).toBeFocused();
  await expect(page).toHaveURL(/view=grid/);
  await page.keyboard.press('ArrowRight');
  const deadlines = page.getByRole('tab', { name: 'Сроки', exact: true });
  await expect(deadlines).toBeFocused();
  const panel = page.getByRole('tabpanel');
  await expect(panel).toBeVisible();
  expect(await panel.getAttribute('aria-labelledby')).toBe(await deadlines.getAttribute('id'));
});

test('на телефоне все вкладки проекта видны без скрытого края', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/projects/10');
  for (const name of VIEWS) {
    const box = await page.getByRole('tab', { name, exact: true }).boundingBox();
    expect(box, name).not.toBeNull();
    expect(box!.x, name).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width, name).toBeLessThanOrEqual(390);
  }
  const tablist = page.getByRole('tablist');
  const overflow = await tablist.evaluate((element) => element.scrollWidth - element.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});

test('счётчики шапки обновляются после создания задачи', async ({ page }) => {
  const name = title('QA экран проекта задача');
  await page.goto('/projects/10');
  const total = page
    .locator('span')
    .filter({ hasText: /^Задач: \d+$/ })
    .first();
  await expect(total).toBeVisible({ timeout: 8000 });
  const before = Number((await total.innerText()).replace(/\D/g, ''));
  await page.getByRole('button', { name: 'Добавить задачу', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Новая задача' });
  await dialog.getByLabel('Название').fill(name);
  await dialog.getByRole('button', { name: 'Создать' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText(`Задач: ${before + 1}`, { exact: true })).toBeVisible({
    timeout: 8000,
  });
});

test('повторный заход в вид не перечитывает задачи и ссылка вида чистая', async ({ page }) => {
  let count = 0;
  await page.route('**/api/tasks/all?**', (route) => {
    const params = new URL(route.request().url()).searchParams;
    if (params.get('groupBy') === 'none' && params.get('projectId') === '10') count += 1;
    return route.fulfill({ json: { tasks: [], total: 0 } });
  });
  await page.goto('/projects/10?view=deadlines');
  await expect(page.getByRole('tab', { name: 'Сроки', exact: true })).toBeVisible();
  await expect.poll(() => count).toBe(1);
  await page.getByRole('tab', { name: 'Список', exact: true }).click();
  await expect(page.getByRole('tab', { name: 'Список', exact: true })).toBeFocused();
  await page.getByRole('tab', { name: 'Сроки', exact: true }).click();
  await expect(page.getByRole('tab', { name: 'Сроки', exact: true })).toBeVisible();
  await page.waitForTimeout(300);
  expect(count).toBe(1);
  expect(new URL(page.url()).search).toBe('?view=deadlines');
});

test('ошибки загрузки видов дают повтор и календарь не рисует ложную пустоту', async ({ page }) => {
  let allow = false;
  let taskRequests = 0;
  let feedRequests = 0;
  const nowIso = new Date().toISOString();
  const calendarTask = mockTask('601', 'Задача календаря', { deadline: nowIso });
  await page.route('**/api/tasks/all?**', (route) => {
    taskRequests += 1;
    if (!allow) return route.fulfill({ status: 500, json: { error: 'boom' } });
    return route.fulfill({ json: { tasks: [calendarTask], total: 1 } });
  });
  await page.route('**/api/projects/calendar**', (route) =>
    route.fulfill({ json: { events: [] } }),
  );
  await page.route('**/api/projects/feed?**', (route) => {
    feedRequests += 1;
    return route.fulfill({ status: 500, json: { error: 'boom' } });
  });

  await page.goto('/projects/10?view=deadlines');
  await expect(page.getByRole('button', { name: 'Повторить' })).toBeVisible();
  const before = taskRequests;
  await page.getByRole('button', { name: 'Повторить' }).click();
  await expect.poll(() => taskRequests).toBeGreaterThan(before);

  await page.goto('/projects/10?view=calendar');
  await expect(page.getByRole('button', { name: 'Повторить' })).toBeVisible();
  await expect(page.getByText('В этом месяце сроков и встреч нет')).toHaveCount(0);
  allow = true;
  await page.getByRole('button', { name: 'Повторить' }).click();
  await expect(page.getByText('Задача календаря').first()).toBeVisible();

  allow = false;
  await page.goto('/projects/10?view=gantt');
  await expect(page.getByRole('button', { name: 'Повторить' })).toBeVisible();

  await page.goto('/projects/10?view=feed');
  await expect(page.getByRole('button', { name: 'Повторить' })).toBeVisible();
  const feedBefore = feedRequests;
  await page.getByRole('button', { name: 'Повторить' }).click();
  await expect.poll(() => feedRequests).toBeGreaterThan(feedBefore);
});

test('календарь открывается на месяце ближайшего срока, встреча по умолчанию на сегодня', async ({
  page,
}) => {
  await mockTasks(page, [
    mockTask('602', 'Срок в марте', {
      deadline: '2026-03-10T12:00:00+03:00',
      changedDate: '2026-03-01T10:00:00.000Z',
    }),
  ]);
  await page.route('**/api/projects/calendar**', (route) =>
    route.fulfill({ json: { events: [] } }),
  );
  await page.goto('/projects/10?view=calendar');
  await expect(page.getByRole('heading', { name: /март 2026/i })).toBeVisible();
  await page.getByRole('button', { name: 'Встреча', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Встреча в календаре проекта' });
  const expected = await page.evaluate(() => {
    const date = new Date();
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(
      date.getDate(),
    ).padStart(2, '0')}`;
  });
  await expect(dialog.getByLabel('Дата')).toHaveValue(expected);
});

test('на телефоне Гант и Сроки дают крупные тач-зоны и перенос без drag', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const ganttTask = mockTask('603', 'Задача Ганта', {
    startDatePlan: '2026-12-10T00:00:00+03:00',
    endDatePlan: '2026-12-18T00:00:00+03:00',
  });
  await mockTasks(page, [ganttTask]);
  await page.goto('/projects/10?view=gantt');
  const bar = page.getByRole('button', { name: 'Открыть задачу Задача Ганта' });
  await expect(bar).toBeVisible();
  expect((await bar.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  for (const label of ['Дни', 'Недели', 'Месяцы']) {
    expect(
      (await page.getByRole('button', { name: label, exact: true }).boundingBox())!.height,
    ).toBeGreaterThanOrEqual(44);
  }
  const linkDot = page.getByRole('button', { name: 'Связать: после «Задача Ганта»' });
  expect((await linkDot.boundingBox())!.width).toBeGreaterThanOrEqual(44);

  const deadlineTask = mockTask('604', 'Задача сроков', {
    deadline: '2026-12-16T12:00:00+03:00',
  });
  await page.unrouteAll();
  await mockTasks(page, [deadlineTask]);
  await page.goto('/projects/10?view=deadlines');
  const moveButton = page.getByRole('button', { name: 'Перенести срок' });
  await expect(moveButton).toBeVisible();
  const box = await moveButton.boundingBox();
  expect(box!.width).toBeGreaterThanOrEqual(44);
  expect(box!.height).toBeGreaterThanOrEqual(44);
  await moveButton.click();
  await expect(page.getByRole('menuitem', { name: 'Без срока', exact: true })).toBeVisible();
});

test('вкладки вида липкие на Ганте при прокрутке длинного списка', async ({ page }) => {
  const tasks = Array.from({ length: 60 }, (_, index) =>
    mockTask(`7${String(index).padStart(2, '0')}`, `Задача ${index + 1}`, {
      startDatePlan: '2026-12-10T00:00:00+03:00',
      endDatePlan: `2026-12-${String(10 + (index % 10)).padStart(2, '0')}T00:00:00+03:00`,
    }),
  );
  await mockTasks(page, tasks);
  await page.goto('/projects/10?view=gantt');
  const tab = page.getByRole('tab', { name: 'Гант', exact: true });
  await expect(tab).toBeVisible();
  const before = await tab.boundingBox();
  await page.evaluate(() => window.scrollTo(0, 600));
  await page.waitForTimeout(150);
  const after = await tab.boundingBox();
  expect(after).not.toBeNull();
  expect(after!.y).toBeGreaterThanOrEqual(0);
  expect(after!.y).toBeLessThan(before!.y);
  expect(after!.y).toBeLessThanOrEqual(40);
});

test('без проекта нет участников, невалидный вид нормализуется', async ({ page }) => {
  await page.goto('/projects/0');
  await expect(page.getByRole('button', { name: /участник/ })).toHaveCount(0);
  await page.goto('/projects/10?view=wat');
  await expect.poll(() => new URL(page.url()).search).toBe('');
  await expect(page.getByRole('tab', { name: 'Канбан', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
});

test('ошибка статистики шапки объявляется скринридеру и повторяет загрузку', async ({ page }) => {
  let failed = true;
  let requests = 0;
  await page.route('**/api/tasks/stats?**', (route) => {
    requests += 1;
    if (failed) return route.fulfill({ status: 500, json: { error: 'boom' } });
    return route.fulfill({
      json: {
        total: 3,
        done: 1,
        overdue: 0,
        unassigned: 0,
        estimateHours: 12,
        actualHours: 4,
      },
    });
  });
  await page.goto('/projects/10');
  await expect(page.getByRole('status', { name: 'Загрузка статистики' })).toBeVisible();
  const alert = page.getByRole('alert').filter({ hasText: 'Не удалось загрузить статистику.' });
  await expect(alert).toBeVisible({ timeout: 8000 });
  failed = false;
  await alert.getByRole('button', { name: 'Повторить' }).click();
  await expect(page.getByText('Задач: 3', { exact: true })).toBeVisible({ timeout: 8000 });
  expect(requests).toBeGreaterThanOrEqual(2);
});
