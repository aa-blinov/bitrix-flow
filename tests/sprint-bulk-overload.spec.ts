import { test, expect, type Locator, type Page } from './fixtures';
import {
  hoursOfSize,
  SIZE_HOURS,
  sprintStats,
  type Sprint,
  type SprintBoard,
  type SprintTask,
  type TaskSize,
} from '../src/lib/sprint-shared';

const PEOPLE: Record<string, string> = {
  '1': 'Анна Кузнецова',
  '2': 'Дмитрий Соколов',
  '3': 'Мария Орлова',
};

function task(id: string, title: string, overrides: Partial<SprintTask> = {}): SprintTask {
  const value: SprintTask = {
    id,
    title,
    description: '',
    status: 'new',
    done: false,
    responsibleId: '',
    responsibleName: '',
    deadline: null,
    estimateHours: 0,
    size: null,
    sizeHours: 0,
    prio: null,
    kind: null,
    sprintId: null,
    stageId: '100',
    priority: '1',
    projectId: '10',
    projectName: 'Разработка API v2',
    ...overrides,
  };
  value.sizeHours = overrides.sizeHours ?? hoursOfSize(value.size);
  value.responsibleName = overrides.responsibleName ?? PEOPLE[value.responsibleId] ?? '';
  return value;
}

function sprint(
  id: string,
  name: string,
  status: Sprint['status'],
  tasks: SprintTask[] = [],
): Sprint {
  return {
    id,
    name,
    goal: '',
    status,
    dateStart: '2026-12-07T00:00:00+03:00',
    dateEnd: '2026-12-13T23:59:59+03:00',
    ownerId: '1',
    ownerName: PEOPLE['1'],
    canManage: true,
    tasks,
    stats: sprintStats(tasks),
  };
}

function board(sprints: Sprint[], backlog: SprintTask[]): SprintBoard {
  for (const item of sprints) item.stats = sprintStats(item.tasks);
  return {
    scope: 'global',
    projectId: '',
    sprints,
    backlog,
    backlogStats: sprintStats(backlog),
    sizeHours: SIZE_HOURS,
    canCreateForOthers: true,
  };
}

type SprintPost = {
  action: string;
  taskId: string;
  size?: string;
  responsibleId?: string;
};

async function mockSprintBoard(page: Page, initial: SprintBoard) {
  const state = structuredClone(initial);
  const posts: SprintPost[] = [];
  const copiesOf = (id: string) => [
    ...state.backlog.filter((item) => item.id === id),
    ...state.sprints.flatMap((item) => item.tasks).filter((item) => item.id === id),
  ];
  const recalc = () => {
    for (const item of state.sprints) item.stats = sprintStats(item.tasks);
    state.backlogStats = sprintStats(state.backlog);
  };

  await page.route('**/api/scrum', (route) => route.fulfill({ json: { scrum: false } }));
  await page.route('**/api/sprints', async (route) => {
    if (route.request().method() === 'GET') {
      await route.fulfill({ json: state });
      return;
    }
    const body = route.request().postDataJSON() as SprintPost;
    posts.push(body);
    for (const item of copiesOf(body.taskId)) {
      if (body.action === 'setSize') {
        item.size = (body.size || null) as TaskSize | null;
        item.sizeHours = hoursOfSize(item.size);
      } else if (body.action === 'setAssignee') {
        item.responsibleId = body.responsibleId || '';
        item.responsibleName = PEOPLE[item.responsibleId] || '';
      }
    }
    recalc();
    await route.fulfill({ json: { ok: true } });
  });
  return { posts, state };
}

async function choose(page: Page, field: Locator, value: string) {
  await field.click();
  await page.getByRole('listbox').locator(`[role="option"][data-value="${value}"]`).click();
}

async function openBacklog(page: Page) {
  await page.goto('/sprints');
  await page.getByRole('tab', { name: 'Бэклог', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Бэклог' })).toBeVisible();
}

async function selectTasks(page: Page, titles: string[]) {
  for (const title of titles)
    await page.getByRole('checkbox', { name: `Выбрать задачу ${title}` }).check();
}

// Выбор в интерфейсе живёт в бэклоге. Чтобы проверить пачечный расчёт по sprintId,
// выбранные задачи дублируются в бэклог, а их недельные копии остаются в статистике спринта.
function boardWithSelected(sprints: Sprint[], selected: SprintTask[]) {
  return board(
    sprints,
    selected.map((item) => ({ ...item })),
  );
}

test('спринты: пачка размера суммирует проекцию, отмена и подтверждение', async ({ page }) => {
  const selected = [
    task('301', 'Первая XS', { size: 'XS', sprintId: '201', responsibleId: '2' }),
    task('302', 'Вторая XS', { size: 'XS', sprintId: '201', responsibleId: '2' }),
  ];
  const active = sprint('201', 'Текущая неделя', 'active', [
    task('101', 'Базовая M', { size: 'M', sprintId: '201', responsibleId: '2' }),
    task('102', 'Базовая S', { size: 'S', sprintId: '201', responsibleId: '2' }),
    ...selected.map((item) => ({ ...item })),
  ]);
  const api = await mockSprintBoard(page, boardWithSelected([active], selected));
  await openBacklog(page);
  await selectTasks(page, ['Первая XS', 'Вторая XS']);

  const size = page.getByRole('combobox', { name: 'Размер выбранных' });
  await choose(page, size, 'M');
  const ask = page.getByRole('alertdialog');
  // 24 ч базы плюс две старые XS, затем минус старые и плюс новые M: 30 - 6 + 36 = 60.
  await expect(ask).toContainText('Текущая неделя: Дмитрий Соколов (60 ч)');
  await ask.getByRole('button', { name: 'Отмена' }).click();
  await expect(ask).toHaveCount(0);
  expect(api.posts).toEqual([]);
  await expect(page.getByText('Выбрано: 2')).toBeVisible();

  await choose(page, size, 'M');
  await ask.getByRole('button', { name: 'Всё равно сохранить' }).click();
  await expect.poll(() => api.posts.length).toBe(2);
  expect(api.posts).toEqual([
    { action: 'setSize', taskId: '301', size: 'M' },
    { action: 'setSize', taskId: '302', size: 'M' },
  ]);
});

test('спринты: пачка назначает суммарную нагрузку, отмена и подтверждение', async ({ page }) => {
  const selected = [
    task('311', 'Первая без исполнителя', { size: 'S', sprintId: '201' }),
    task('312', 'Вторая без исполнителя', { size: 'S', sprintId: '201' }),
  ];
  const active = sprint('201', 'Текущая неделя', 'active', [
    task('111', 'Базовая M', { size: 'M', sprintId: '201', responsibleId: '2' }),
    task('112', 'Базовая S', { size: 'S', sprintId: '201', responsibleId: '2' }),
    ...selected.map((item) => ({ ...item })),
  ]);
  const api = await mockSprintBoard(page, boardWithSelected([active], selected));
  await openBacklog(page);
  await selectTasks(page, ['Первая без исполнителя', 'Вторая без исполнителя']);

  const assignee = page.getByRole('combobox', { name: 'Исполнитель выбранных' });
  await choose(page, assignee, '2');
  const ask = page.getByRole('alertdialog');
  // 24 ч базы плюс две задачи по 6 ч. По отдельности каждая даёт ровно 30 ч.
  await expect(ask).toContainText('Текущая неделя: Дмитрий Соколов (36 ч)');
  await ask.getByRole('button', { name: 'Отмена' }).click();
  await expect(ask).toHaveCount(0);
  expect(api.posts).toEqual([]);
  await expect(page.getByText('Выбрано: 2')).toBeVisible();

  await choose(page, assignee, '2');
  await ask.getByRole('button', { name: 'Всё равно назначить' }).click();
  await expect.poll(() => api.posts.length).toBe(2);
  expect(api.posts).toEqual([
    { action: 'setAssignee', taskId: '311', responsibleId: '2' },
    { action: 'setAssignee', taskId: '312', responsibleId: '2' },
  ]);
});

test('спринты: размер пачки не суммирует разных людей и разные недели', async ({ page }) => {
  const selected = [
    task('321', 'Дмитрий в первой', { size: 'XXS', sprintId: '201', responsibleId: '2' }),
    task('322', 'Мария в первой', { size: 'XXS', sprintId: '201', responsibleId: '3' }),
    task('323', 'Дмитрий во второй', { size: 'XXS', sprintId: '202', responsibleId: '2' }),
    task('324', 'Мария во второй', { size: 'XXS', sprintId: '202', responsibleId: '3' }),
  ];
  const sprints = [
    sprint('201', 'Текущая неделя', 'active', [
      task('211', 'Основа Дмитрия в первой', {
        size: 'M',
        sprintId: '201',
        responsibleId: '2',
      }),
      task('212', 'Основа Марии в первой', { size: 'M', sprintId: '201', responsibleId: '3' }),
      ...selected.slice(0, 2).map((item) => ({ ...item })),
    ]),
    sprint('202', 'Следующая неделя', 'planned', [
      task('221', 'Основа Дмитрия во второй', {
        size: 'M',
        sprintId: '202',
        responsibleId: '2',
      }),
      task('222', 'Основа Марии во второй', { size: 'M', sprintId: '202', responsibleId: '3' }),
      ...selected.slice(2).map((item) => ({ ...item })),
    ]),
  ];
  const api = await mockSprintBoard(page, boardWithSelected(sprints, selected));
  await openBacklog(page);
  await selectTasks(
    page,
    selected.map((item) => item.title),
  );

  // У каждой пары «неделя + человек» 18 - 1 + 6 = 23 ч. Общая сумма по доске больше лимита,
  // но ёмкость считается отдельно, поэтому подтверждение здесь не нужно.
  await choose(page, page.getByRole('combobox', { name: 'Размер выбранных' }), 'S');
  await expect.poll(() => api.posts.length).toBe(4);
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  expect(api.posts).toEqual(
    selected.map((item) => ({ action: 'setSize', taskId: item.id, size: 'S' })),
  );
});

test('спринты: назначение пачкой не суммирует одну человека между неделями', async ({ page }) => {
  const selected = [
    task('331', 'Задача первой недели', { size: 'S', sprintId: '201' }),
    task('332', 'Задача второй недели', { size: 'S', sprintId: '202' }),
  ];
  const sprints = [
    sprint('201', 'Текущая неделя', 'active', [
      task('231', 'Основа в первой', { size: 'M', sprintId: '201', responsibleId: '2' }),
      { ...selected[0] },
    ]),
    sprint('202', 'Следующая неделя', 'planned', [
      task('241', 'Основа во второй', { size: 'M', sprintId: '202', responsibleId: '2' }),
      { ...selected[1] },
    ]),
  ];
  const api = await mockSprintBoard(page, boardWithSelected(sprints, selected));
  await openBacklog(page);
  await selectTasks(
    page,
    selected.map((item) => item.title),
  );

  // В каждой неделе по 18 + 6 = 24 ч. Если сложить недели вместе, получится ложный перегруз.
  await choose(page, page.getByRole('combobox', { name: 'Исполнитель выбранных' }), '2');
  await expect.poll(() => api.posts.length).toBe(2);
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  expect(api.posts).toEqual([
    { action: 'setAssignee', taskId: '331', responsibleId: '2' },
    { action: 'setAssignee', taskId: '332', responsibleId: '2' },
  ]);
});

test('спринты: пачка не ставит XL задачам из недели', async ({ page }) => {
  const selected = [
    task('341', 'Задача из недели', { size: 'XS', sprintId: '201', responsibleId: '2' }),
    task('342', 'Задача из бэклога', { size: 'XS' }),
  ];
  const active = sprint('201', 'Текущая неделя', 'active', [{ ...selected[0] }]);
  const api = await mockSprintBoard(page, boardWithSelected([active], selected));
  await openBacklog(page);
  await selectTasks(
    page,
    selected.map((item) => item.title),
  );

  await choose(page, page.getByRole('combobox', { name: 'Размер выбранных' }), 'XL');
  await expect(
    page.getByText('XL нельзя поставить задаче из недели: верните её в бэклог и разбейте.'),
  ).toBeVisible();
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  expect(api.posts).toEqual([]);
  await expect(page.getByText('Выбрано: 2')).toBeVisible();
});
