import { test, expect, type Page } from './fixtures';
import path from 'node:path';
import { MongoClient } from 'mongodb';

const TASK_ID = '1001';
const TASK_TITLE = 'Исследовать новый сценарий';

const task = (status: string | null, transitioned = false) => ({
  id: TASK_ID,
  title: TASK_TITLE,
  description: 'Требования описаны',
  status: '2',
  subStatus: '-1',
  priority: '1',
  createdDate: '2026-12-01T10:00:00+03:00',
  changedDate: '2026-12-08T10:00:00+03:00',
  timeEstimate: 0,
  timeSpentInLogs: 0,
  groupId: '10',
  groupName: 'Разработка API v2',
  responsibleId: '1',
  responsibleName: 'Анна Кузнецова',
  creatorId: '1',
  creatorName: 'Анна Кузнецова',
  commentsCount: 0,
  stageId: '100',
  tags: [
    ...(status ? [`discovery:${status}`] : []),
    'P1',
    'Фича',
    'M',
    'dor:acceptance',
    'dor:dependencies',
    'dor:blockers',
  ],
  transitioned,
});

const STAGES = ['initiative', 'rnd', 'requirements', 'uiux', 'ready'] as const;

async function mockDiscovery(page: Page, initial: string | null = 'initiative') {
  let currentStatus = initial;
  const posts: Array<Record<string, unknown>> = [];
  await page.route('**/api/tasks/all**', async (route) => {
    const url = new URL(route.request().url());
    if (url.searchParams.get('discovery') !== '1') return route.fallback();
    const visible = currentStatus ? task(currentStatus) : null;
    await route.fulfill({
      json: {
        columns: STAGES.map((stage) => ({
          id: stage,
          tasks: stage === currentStatus && visible ? [visible] : [],
          total: stage === currentStatus && visible ? 1 : 0,
          nextOffset: null,
        })),
      },
    });
  });
  await page.route('**/api/discovery', async (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>;
    posts.push(body);
    const nextStatus = typeof body.status === 'string' ? body.status : currentStatus;
    const transitioned = nextStatus === 'ready';
    currentStatus = transitioned ? null : nextStatus;
    await route.fulfill({
      json: {
        taskId: TASK_ID,
        tags: task(currentStatus, transitioned).tags,
        discoveryStatus: currentStatus,
        discoveryChecks: { acceptance: true, dependencies: true, blockers: true },
        transitioned,
      },
    });
  });
  await page.route('**/api/bitrix/tasks.task.get**', async (route) => {
    await route.fulfill({ json: { result: { task: task(currentStatus) } } });
  });
  return { posts, status: () => currentStatus };
}

test('реальный API отдаёт задачи Discovery в колонки', async ({ page, testDb }) => {
  const client = new MongoClient(process.env.TEST_MONGO_URL || 'mongodb://127.0.0.1:27018');
  const id = '990001';
  try {
    await client
      .db(testDb)
      .collection('task_mirror')
      .insertOne({
        member_id: 'test-member',
        id,
        data: {
          id,
          title: 'Задача из реального API',
          description: 'Требования описаны',
          status: '2',
          priority: '1',
          groupId: '10',
          groupName: 'Разработка API v2',
          responsibleId: '1',
          responsibleName: 'Анна Кузнецова',
          stageId: '100',
          tags: ['discovery:initiative', 'P1', 'M'],
          createdDate: '2026-12-01T10:00:00+03:00',
          changedDate: '2026-12-08T10:00:00+03:00',
        },
        synced_at: new Date(),
      });
    await page.goto('/discovery');
    await expect(
      page.getByRole('region', { name: 'Инициатива' }).getByText('Задача из реального API'),
    ).toBeVisible();
  } finally {
    await client.db(testDb).collection('task_mirror').deleteOne({ member_id: 'test-member', id });
    await client.close();
  }
});

test('Discovery Board показывает статусы, ссылку на R&D и DoR в карточке', async ({ page }) => {
  await mockDiscovery(page);
  await page.goto('/discovery');
  await expect(page.getByRole('heading', { name: 'Discovery Board', level: 1 })).toBeVisible();
  for (const name of ['Инициатива', 'Requirements', 'UI/UX', 'Готово в разработку'])
    await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
  // Ссылка R&D есть и в сайдбаре (#nav-planning), и в шапке доски: берём ту, что в контенте.
  await expect(
    page.getByRole('main').getByRole('link', { name: 'R&D', exact: true }),
  ).toBeVisible();

  await page.getByRole('button', { name: `Открыть задачу ${TASK_TITLE}` }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('region', { name: 'Discovery' })).toBeVisible();
  await expect(dialog.getByText('Definition of Ready')).toBeVisible();
  await expect(dialog.getByRole('combobox', { name: 'Статус Discovery' })).toHaveText('Инициатива');
});

test('перенос карточки меняет статус Discovery через сервер', async ({ page }) => {
  const mock = await mockDiscovery(page);
  await page.goto('/discovery');
  await page.getByRole('button', { name: `Переместить задачу ${TASK_TITLE}` }).click();
  await page.getByRole('menuitem', { name: 'Requirements', exact: true }).click();

  await expect.poll(() => mock.posts.length).toBe(1);
  expect(mock.posts[0]).toMatchObject({ taskId: TASK_ID, status: 'requirements' });
  await expect(
    page.getByRole('region', { name: 'Requirements' }).getByText(TASK_TITLE),
  ).toBeVisible();
});

test('при ошибке переноса задача остаётся в исходной колонке даже если доска недоступна', async ({
  page,
}) => {
  let failBoard = false;
  await page.route('**/api/tasks/all**', async (route) => {
    if (failBoard) return route.fulfill({ status: 500, json: { error: 'BOARD_FAILED' } });
    const visible = task('initiative');
    await route.fulfill({
      json: {
        columns: STAGES.map((stage) => ({
          id: stage,
          tasks: stage === 'initiative' ? [visible] : [],
          total: stage === 'initiative' ? 1 : 0,
          nextOffset: null,
        })),
      },
    });
  });
  await page.route('**/api/discovery', async (route) => {
    failBoard = true;
    await route.fulfill({ status: 500, json: { error: 'WRITE_FAILED' } });
  });
  await page.goto('/discovery');
  await page.getByRole('button', { name: `Переместить задачу ${TASK_TITLE}` }).click();
  await page.getByRole('menuitem', { name: 'Requirements', exact: true }).click();

  await expect(
    page.getByRole('region', { name: 'Инициатива' }).getByText(TASK_TITLE),
  ).toBeVisible();
  await expect(
    page.getByRole('region', { name: 'Инициатива' }).getByText('BOARD_FAILED'),
  ).toBeVisible();
});

test('перетаскивание переносит задачу между колонками', async ({ page }) => {
  const mock = await mockDiscovery(page);
  await page.goto('/discovery');
  const card = page.locator('[data-discovery-stage="initiative"] [data-task-id="1001"]');
  const target = page.locator('[data-discovery-stage="requirements"]');
  await card.dragTo(target);
  await expect.poll(() => mock.posts.length).toBe(1);
  expect(mock.posts[0]).toMatchObject({ taskId: TASK_ID, status: 'requirements' });
});

test('готовый DoR автоматически уводит задачу из Discovery', async ({ page }) => {
  const mock = await mockDiscovery(page);
  await page.goto('/discovery');
  await page.getByRole('button', { name: `Переместить задачу ${TASK_TITLE}` }).click();
  await page.getByRole('menuitem', { name: 'Готово в разработку', exact: true }).click();

  await expect.poll(() => mock.status()).toBeNull();
  await expect(page.getByText(TASK_TITLE)).toHaveCount(0);
  await expect(page.getByText('Задача передана в Delivery Backlog')).toBeVisible();
});

test('@mobile Discovery не обрезается по горизонтали', async ({ page }) => {
  await mockDiscovery(page);
  await page.goto('/discovery');
  for (const name of ['Инициатива', 'Requirements', 'UI/UX', 'Готово в разработку'])
    await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
  // Ссылка R&D есть и в сайдбаре (#nav-planning), и в шапке доски: берём ту, что в контенте.
  await expect(
    page.getByRole('main').getByRole('link', { name: 'R&D', exact: true }),
  ).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
});

const AXE_PATH = path.resolve(process.cwd(), 'node_modules/axe-core/axe.min.js');

for (const mode of ['light', 'dark'] as const) {
  test(`Discovery доступен в теме ${mode}`, async ({ page }) => {
    await page.addInitScript((value) => {
      localStorage.setItem('bitrix-flow-theme', `gruvbox:${value}`);
    }, mode);
    await mockDiscovery(page);
    await page.goto('/discovery');
    await expect(page.getByText(TASK_TITLE)).toBeVisible();
    await page.addScriptTag({ path: AXE_PATH });
    const violations = await page.evaluate(async () => {
      const axe = (
        window as unknown as { axe: { run: (doc: Document) => Promise<{ violations: unknown[] }> } }
      ).axe;
      return (await axe.run(document)).violations;
    });
    expect(violations).toEqual([]);
  });
}
