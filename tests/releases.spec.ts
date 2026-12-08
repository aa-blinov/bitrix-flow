import { test, expect } from './fixtures';
import { MongoClient } from 'mongodb';
import path from 'node:path';

const RELEASE_ID = '990101';
const TASK_ID = '990102';

const release = (
  id: string,
  name: string,
  status: 'planned' | 'active' | 'completed' = 'active',
) => ({
  id,
  name,
  goal: 'Цель релиза',
  status,
  dateStart: '2026-12-01T00:00:00+03:00',
  dateEnd: '2026-12-31T23:59:59+03:00',
  ownerId: '1',
  ownerName: 'Анна Кузнецова',
  stats: {
    tasks: 1,
    done: 0,
    open: 1,
    plannedHours: 6,
    doneHours: 0,
    unsized: 0,
    readiness: 0,
    clients: ['Клиент А'],
  },
  canManage: true,
});

test('создание релиза отправляет один запрос и открывает новый релиз', async ({ page }) => {
  let releases = [release('1', 'Релиз 1')];
  const posts: Array<Record<string, unknown>> = [];
  await page.route('**/api/releases*', async (route) => {
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON();
      posts.push(body);
      const created = release('2', body.name);
      releases = [...releases, created];
      await route.fulfill({ json: { releaseId: '2', name: body.name, status: 'planned' } });
      return;
    }
    await route.fulfill({ json: { releases, canManage: true } });
  });
  await page.route('**/api/tasks/all**', (route) =>
    route.fulfill({ json: { tasks: [], total: 0 } }),
  );

  await page.goto('/releases');
  await page.getByRole('button', { name: 'Новый релиз' }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Название').fill('Релиз 2');
  await dialog.getByLabel('Цель').fill('Новая цель');
  await dialog.getByRole('button', { name: 'Сохранить' }).click();

  await expect.poll(() => posts.length).toBe(1);
  expect(posts[0]).toMatchObject({ action: 'createRelease', name: 'Релиз 2', goal: 'Новая цель' });
  await expect(page.getByRole('heading', { name: 'Релиз 2' })).toBeVisible();
});

test('повтор создания после потерянного ответа использует тот же requestId', async ({ page }) => {
  let releases = [release('1', 'Релиз 1')];
  const posts: Array<Record<string, unknown>> = [];
  await page.route('**/api/releases*', async (route) => {
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON();
      posts.push(body);
      if (posts.length === 1) return route.abort('failed');
      releases = [...releases, release('2', body.name)];
      return route.fulfill({ json: { releaseId: '2', name: body.name, status: 'planned' } });
    }
    return route.fulfill({ json: { releases, canManage: true } });
  });
  await page.route('**/api/tasks/all**', (route) =>
    route.fulfill({ json: { tasks: [], total: 0 } }),
  );

  await page.goto('/releases');
  await page.getByRole('button', { name: 'Новый релиз' }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Название').fill('Релиз 2');
  await dialog.getByRole('button', { name: 'Сохранить' }).click();
  await expect(page.getByText('Не удалось сохранить релиз').first()).toBeVisible();
  await dialog.getByRole('button', { name: 'Сохранить' }).click();

  await expect.poll(() => posts.length).toBe(2);
  expect(posts[0].requestId).toBeTruthy();
  expect(posts[1].requestId).toBe(posts[0].requestId);
  await expect(page.getByRole('heading', { name: 'Релиз 2' })).toBeVisible();
});

test('релиз задачи меняется через отдельный API', async ({ page }) => {
  let current = '';
  const posts: Array<Record<string, unknown>> = [];
  await page.route('**/api/releases*', async (route) => {
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON();
      posts.push(body);
      current = body.to;
      await route.fulfill({ json: { taskId: '1001', releaseId: current, moved: true } });
      return;
    }
    await route.fulfill({
      json: { releases: [release('1', 'Релиз 1'), release('2', 'Релиз 2')], canManage: true },
    });
  });
  await page.route('**/api/bitrix/tasks.task.get**', async (route) => {
    const tagged = route.request().postData()?.includes('TAGS');
    await route.fulfill({
      json: {
        result: {
          task: tagged
            ? { id: '1001', tags: current ? [`release:${current}`, 'P1', 'M'] : ['P1', 'M'] }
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

  await page.goto('/all-tasks?task=1001');
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('combobox', { name: 'Релиз задачи' }).click();
  await page.getByRole('option', { name: 'Релиз 2', exact: true }).click();

  await expect.poll(() => posts.length).toBe(1);
  expect(posts[0]).toEqual({ action: 'moveTask', taskId: '1001', to: '2' });
});

test('@mobile экран релизов не обрезается по горизонтали', async ({ page }) => {
  await page.route('**/api/releases*', (route) =>
    route.fulfill({
      json: { releases: [release('1', 'Релиз с очень длинным названием')], canManage: true },
    }),
  );
  await page.route('**/api/tasks/all**', (route) =>
    route.fulfill({
      json: {
        tasks: [
          {
            id: '1001',
            title: 'Задача с длинным названием для проверки мобильной строки',
            description: '',
            status: '2',
            priority: '1',
            createdDate: '2026-12-01T10:00:00+03:00',
            changedDate: '2026-12-08T10:00:00+03:00',
            timeEstimate: 0,
            timeSpentInLogs: 0,
            groupId: '10',
            groupName: 'Разработка API v2',
            responsibleId: '1',
            responsibleName: 'Анна Кузнецова',
            stageId: '100',
            tags: ['release:1', 'P1', 'M'],
            releaseId: '1',
            releaseName: 'Релиз с очень длинным названием',
            releaseStatus: '3',
          },
        ],
        total: 1,
      },
    }),
  );
  await page.goto('/releases');
  await expect(
    page.getByRole('heading', { name: 'Релиз с очень длинным названием' }),
  ).toBeVisible();
  await expect(
    page.getByText('Задача с длинным названием для проверки мобильной строки'),
  ).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
});

const AXE_PATH = path.resolve(process.cwd(), 'node_modules/axe-core/axe.min.js');
for (const mode of ['light', 'dark'] as const) {
  test(`релизы доступны в теме ${mode}`, async ({ page }) => {
    await page.addInitScript(
      (value) => localStorage.setItem('bitrix-flow-theme', `gruvbox:${value}`),
      mode,
    );
    await page.route('**/api/releases*', (route) =>
      route.fulfill({ json: { releases: [release('1', 'Релиз 1')], canManage: true } }),
    );
    await page.route('**/api/tasks/all**', (route) =>
      route.fulfill({ json: { tasks: [], total: 0 } }),
    );
    await page.goto('/releases');
    await expect(page.getByRole('heading', { name: 'Релиз 1' })).toBeVisible();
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

test('реальный API показывает состав релиза и скрывает служебную задачу', async ({
  page,
  testDb,
}) => {
  const client = new MongoClient(process.env.TEST_MONGO_URL || 'mongodb://127.0.0.1:27018');
  const db = client.db(testDb);
  try {
    await db.collection('task_mirror').insertMany([
      {
        member_id: 'test-member',
        id: RELEASE_ID,
        data: {
          id: RELEASE_ID,
          title: 'Релиз из реального API',
          description: 'Цель релиза',
          status: '3',
          groupId: '20',
          responsibleId: '1',
          responsibleName: 'Анна Кузнецова',
          tags: ['bitrixflow:release'],
          startDatePlan: '2026-12-01T00:00:00+03:00',
          endDatePlan: '2026-12-31T23:59:59+03:00',
        },
        synced_at: new Date(),
      },
      {
        member_id: 'test-member',
        id: TASK_ID,
        data: {
          id: TASK_ID,
          title: 'Задача релиза из реального API',
          description: 'Требования описаны',
          status: '2',
          priority: '1',
          groupId: '10',
          groupName: 'Разработка API v2',
          responsibleId: '1',
          responsibleName: 'Анна Кузнецова',
          stageId: '100',
          tags: [`release:${RELEASE_ID}`, 'P1', 'M'],
          createdDate: '2026-12-01T10:00:00+03:00',
          changedDate: '2026-12-08T10:00:00+03:00',
        },
        synced_at: new Date(),
      },
    ]);

    await page.goto(`/releases?release=${RELEASE_ID}`);
    await expect(page.getByRole('heading', { name: 'Релизы', level: 1 })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Релиз из реального API' })).toBeVisible();
    await expect(page.getByText('Задача релиза из реального API')).toBeVisible();

    const api = await page.evaluate(async (releaseId) => {
      const release = await fetch(`/api/tasks/all?releaseId=${releaseId}`).then((response) =>
        response.json(),
      );
      const ordinary = await fetch('/api/tasks/all?limit=100').then((response) => response.json());
      return {
        releaseTask: release.tasks?.find((task: { id: string }) => task.id === '990102'),
        serviceVisible: ordinary.tasks?.some((task: { id: string }) => task.id === '990101'),
      };
    }, RELEASE_ID);
    expect(api.releaseTask).toMatchObject({
      releaseId: RELEASE_ID,
      releaseName: 'Релиз из реального API',
    });
    expect(api.serviceVisible).toBe(false);
  } finally {
    await db
      .collection('task_mirror')
      .deleteMany({ member_id: 'test-member', id: { $in: [RELEASE_ID, TASK_ID] } });
    await client.close();
  }
});
