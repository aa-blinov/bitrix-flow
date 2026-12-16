import { test, expect, type Page } from './fixtures';

function task(id: string, title: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    title,
    description: 'Описание',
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
}

test('поиск: клик по результату открывает карточку и прямой ?task= работает', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/search?q=graphql');
  const result = page.getByRole('heading', { level: 2 }).first();
  await expect(result).toContainText('GraphQL');
  await result.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Что-то пошло не так' })).toHaveCount(0);
  const taskId = new URL(page.url()).searchParams.get('task');
  expect(taskId).toBeTruthy();
  expect(errors).toEqual([]);

  await page.route('**/api/bitrix/tasks.task.get**', (route) =>
    route.fulfill({
      json: {
        result: {
          task: {
            id: taskId,
            title: 'Перевести справочники на GraphQL',
            description: 'Описание',
            status: '2',
            priority: '1',
            groupId: '10',
            responsibleId: '1',
            responsible: { id: '1', name: 'Анна Кузнецова' },
            tags: { 0: { id: '0', title: 'P1' } },
          },
        },
      },
    }),
  );
  await page.goto(`/search?task=${taskId}`);
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Что-то пошло не так' })).toHaveCount(0);
});

test('нагрузка: на телефоне карточки без срока и просрочки ведут в списки', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route('**/api/workload/summary**', (route) =>
    route.fulfill({
      json: {
        days: [],
        noDeadline: [{ userId: '1', count: 1, hours: 6 }],
        overdue: [{ userId: '1', count: 2, hours: 12 }],
      },
    }),
  );
  await page.route('**/api/workload/time**', (route) =>
    route.fulfill({
      json: { data: { rows: [], details: [], updatedAt: null }, titles: {}, refreshing: false },
    }),
  );
  await page.goto('/team-workload');
  const noDeadline = page.getByRole('button', { name: /без срока/ });
  await expect(noDeadline).toBeVisible();
  await expect(page.getByRole('button', { name: '—', exact: true })).toHaveCount(0);
  await noDeadline.click();
  await expect(page).toHaveURL(/workload=no_deadline/);
  await expect.poll(() => new URL(page.url()).searchParams.get('filters')).toBe('deadline:none');

  await page.goBack();
  await expect(page.getByRole('button', { name: /просроченные задачи/ })).toBeVisible();
  await page.getByRole('button', { name: /просроченные задачи/ }).click();
  await expect(page).toHaveURL(/workload=overdue/);
  await expect.poll(() => new URL(page.url()).searchParams.get('filters')).toBe('deadline:overdue');
  await page.waitForLoadState('networkidle');
  await expect(page.getByText('Разобрать входящие обращения')).toHaveCount(0);
});

test('календарь: мобильная строка задачи не ниже 44px', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const now = new Date().toISOString();
  await mockTasks(page, [task('651', 'Задача календаря', { deadline: now })]);
  await page.route('**/api/projects/calendar**', (route) =>
    route.fulfill({ json: { events: [] } }),
  );
  await page.goto('/projects/10?view=calendar');
  const row = page.getByRole('button', { name: /Задача календаря/ }).first();
  await expect(row).toBeVisible();
  expect((await row.boundingBox())!.height).toBeGreaterThanOrEqual(44);
});

test('сводка проектов: пустой поиск понятен на обеих вёрстках, перевёрнутые даты дают ошибку', async ({
  page,
}) => {
  await page.route('**/api/projects/summary**', (route) =>
    route.fulfill({
      json: {
        calculatedAt: '2026-12-15T10:00:00.000Z',
        refreshing: false,
        projects: [
          {
            id: '10',
            name: 'Проект QA',
            membersCount: 2,
            taskCount: 3,
            parentTaskCount: 0,
            leafTaskCount: 3,
            completed: 1,
            inProgress: 1,
            overdue: 0,
            noDeadline: 0,
            comments: 0,
            plannedHours: 12,
            actualHours: 4,
            progress: 33,
            changedAt: '2026-12-15T10:00:00.000Z',
          },
        ],
      },
    }),
  );
  await page.goto('/projects-summary');
  await expect(page.getByText('Проект QA')).toBeVisible();
  const search = page.getByLabel('Найти проект', { exact: true });
  await search.fill('zzzz');
  await expect(page.getByText('Проекты не найдены')).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  await search.fill('');
  await search.fill('zzzz');
  await expect(page.getByText('Проекты не найдены')).toBeVisible();

  await page.getByLabel('Начальная дата периода').fill('31.12.2026');
  await page.getByLabel('Конечная дата периода').fill('01.01.2026');
  await page.getByRole('button', { name: 'Применить' }).click();
  await expect(page.getByText('Дата начала позже даты окончания.')).toBeVisible();
});

const DASH_WIDGET = {
  id: 'w1',
  title: '',
  metric: 'closed',
  by: 'none',
  view: 'number',
  projectId: '',
  userId: '',
  wide: false,
};

async function mockDashboards(page: Page) {
  let failPreview = false;
  let invalidPeriod = false;
  await page.route('**/api/dashboards', (route) => {
    if (route.request().method() === 'GET')
      return route.fulfill({
        json: {
          dashboards: [
            { id: 'd1', name: 'Дашборд 1', description: '', version: 1, widgets: [DASH_WIDGET] },
            { id: 'd2', name: 'Дашборд 2', description: '', version: 1, widgets: [] },
          ],
        },
      });
    return route.fulfill({ json: { dashboard: { id: 'd1', version: 2 } } });
  });
  await page.route('**/api/dashboards/query', (route) => {
    const body = route.request().postDataJSON() as {
      from: string;
      to: string;
      widgets: Array<{ id: string }>;
    };
    if (body.from > body.to || invalidPeriod)
      return route.fulfill({ status: 400, json: { error: 'INVALID_PERIOD' } });
    if (failPreview && body.widgets[0]?.id !== 'w1')
      return route.fulfill({ status: 500, json: { error: 'QUERY_FAILED' } });
    return route.fulfill({
      json: {
        results: Object.fromEntries(
          body.widgets.map((widget) => [widget.id, { total: 3, count: 0, points: [] }]),
        ),
        coverage: {
          missingWeeks: ['2026-01-05'],
          partialWeeks: [],
          collectedAt: '2026-03-09T00:00:00.000Z',
        },
        excludedUsers: 0,
        emptyMirror: false,
        closedNoDate: 0,
      },
    });
  });
  return {
    failPreview: () => {
      failPreview = true;
    },
    invalidPeriod: () => {
      invalidPeriod = true;
    },
  };
}

test('дашборды: ошибка периода понятна, предупреждения сбрасываются на пустом экране', async ({
  page,
}) => {
  await mockDashboards(page);
  await page.goto('/dashboards?d=d1&from=2026-12-31&to=2026-01-01');
  await expect(page.getByText('Дата начала позже даты окончания.')).toBeVisible();
  await expect(page.getByText('Период слишком длинный')).toHaveCount(0);
  await page.goto('/dashboards?d=d1');
  await expect(page.getByText(/Списания за недели/)).toBeVisible();
  await page.getByRole('tab', { name: 'Дашборд 2', exact: true }).click();
  await expect(page.getByText(/Списания за недели/)).toHaveCount(0);
  await expect(page.getByText('Виджетов пока нет')).toBeVisible();
});

test('дашборды: ошибка превью виджета показывает текст и повтор', async ({ page }) => {
  const control = await mockDashboards(page);
  await page.goto('/dashboards?d=d1');
  await expect(page.getByText('3', { exact: true }).first()).toBeVisible();
  control.failPreview();
  await page.getByRole('button', { name: 'Виджет', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('alert')).toContainText('Не удалось посчитать виджеты.');
  await expect(dialog.getByRole('button', { name: 'Повторить' })).toBeVisible();
  await expect(dialog.locator('.animate-pulse')).toHaveCount(0);
});

test('уведомления: ошибка фильтра не оставляет старые карточки, очистка доступна при пустом фильтре', async ({
  page,
}) => {
  await page.route('**/api/portal-notifications**', (route) =>
    route.fulfill({ json: { unread: 0 } }),
  );
  await page.route('**/api/notifications**', (route) => {
    if (route.request().method() === 'DELETE') return route.fulfill({ json: { ok: true } });
    const params = new URL(route.request().url()).searchParams;
    if (params.get('type') === 'comment_added')
      return route.fulfill({ status: 500, json: { error: 'boom' } });
    if (params.get('type') === 'sprint_overload' || params.get('limit') === '1')
      return route.fulfill({ json: { notifications: [], total: params.get('limit') ? 2 : 0 } });
    return route.fulfill({
      json: {
        total: 2,
        unread: 2,
        notifications: [
          {
            id: '1',
            type: 'task_added',
            taskId: '1',
            title: 'Новая задача',
            message: 'Текст',
            createdAt: '2026-12-07T10:00:00.000Z',
          },
          {
            id: '2',
            type: 'task_updated',
            taskId: '2',
            title: 'Изменение задачи',
            message: 'Текст',
            createdAt: '2026-12-07T10:01:00.000Z',
          },
        ],
      },
    });
  });
  await page.goto('/notifications');
  await expect(page.getByText('Новая задача')).toBeVisible();
  await page.getByRole('combobox', { name: 'Тип события' }).click();
  await page.getByRole('option', { name: 'Комментарии', exact: true }).click();
  await expect(
    page.getByRole('alert').filter({ hasText: 'Не удалось загрузить уведомления' }),
  ).toBeVisible();
  await expect(page.getByText('Новая задача')).toHaveCount(0);
  await expect(page.getByText('Изменение задачи')).toHaveCount(0);

  await page.getByRole('combobox', { name: 'Тип события' }).click();
  await page.getByRole('option', { name: 'Перегрузка спринта', exact: true }).click();
  await expect(page.getByText('Пока нет уведомлений')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Очистить', exact: true })).toBeEnabled();
});

test('аналитика: перевёрнутый период объясняет ошибку и не оставляет старые цифры', async ({
  page,
}) => {
  const rows = Array.from({ length: 2 }, (_, index) => ({
    month: '2026-03',
    projectId: '10',
    userId: '1',
    taskId: String(1000 + index),
    task: `Задача аналитики ${index + 1}`,
    hourClass: 'commercial',
    conflict: false,
    source: 'task',
    hours: 1,
  }));
  await page.route('**/api/analytics/hours?**', (route) =>
    route.fulfill({
      json: {
        rows,
        missingWeeks: [],
        oldestCollectedAt: null,
        partialWeeks: [],
        projectPlans: { '10': 2 },
        collectedAt: '2026-03-09T00:00:00.000Z',
        taskTags: {},
        projectClasses: {},
        projectClassSince: {},
      },
    }),
  );
  await page.goto('/analytics?from=2026-03-01&to=2026-03-31');
  await expect(page.getByText(/Данные на/).first()).toBeVisible();
  await page.getByLabel('Начальная дата периода').fill('31.12.2026');
  await page.getByLabel('Конечная дата периода').fill('01.01.2026');
  await expect(
    page.getByRole('alert').filter({ hasText: 'Дата начала позже даты окончания.' }),
  ).toBeVisible();
  await expect(page.getByText(/Данные на/)).toHaveCount(0);
});

test(
  'мобильные списки и Гант: у обрезанных названий есть подсказка',
  { tag: '@mobile' },
  async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const taskWithLongTitle = task('671', 'Очень длинное название задачи для проверки подсказки', {
      startDatePlan: '2026-12-10T00:00:00+03:00',
      endDatePlan: '2026-12-18T00:00:00+03:00',
    });
    await mockTasks(page, [taskWithLongTitle]);
    await page.route('**/api/projects/gantt?**', (route) => route.fulfill({ json: { links: [] } }));
    await page.goto('/all-tasks');
    const gridTitle = page.getByText(taskWithLongTitle.title).first();
    await expect(gridTitle).toBeVisible();
    await expect(gridTitle).toHaveAttribute('title', taskWithLongTitle.title);
    await page.goto('/projects/10?view=gantt');
    const ganttName = page.getByRole('button', { name: taskWithLongTitle.title, exact: true });
    await expect(ganttName).toHaveAttribute('title', taskWithLongTitle.title);
  },
);

test('сайдбар: пустой поиск проектов говорит «Проекты не найдены»', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Поиск по проектам').fill('zzzz');
  await expect(page.getByText('Проекты не найдены')).toBeVisible();
});

test('заголовки вкладок и h1 страницы подключения', async ({ page }) => {
  const titles: Array<[string, string]> = [
    ['/messenger', 'Сообщения'],
    ['/releases', 'Релизы'],
    ['/delivery', 'Delivery Board'],
    ['/rnd', 'R&D'],
    ['/roadmap', 'Roadmap'],
    ['/discovery', 'Discovery Board'],
    ['/sprints', 'Спринты'],
    ['/my-plan', 'Мой план'],
    ['/templates', 'Шаблоны'],
    ['/wiki', 'Документация'],
    ['/project-status', 'Статусы проектов'],
  ];
  for (const [path, title] of titles) {
    await page.goto(path);
    await expect(page).toHaveTitle(new RegExp(title));
  }
  await page.route('**/api/oauth/check**', (route) =>
    route.fulfill({ json: { connected: false, session: true } }),
  );
  await page.goto('/connection-help');
  await expect(
    page.getByRole('heading', { name: 'Нужно подключить Битрикс24', level: 1 }),
  ).toBeVisible();
});
