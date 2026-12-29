import { test, expect } from './fixtures';

test(
  'мобильные проекты: переключатель вида остаётся доступным в списке',
  { tag: '@mobile' },
  async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    await page.goto('/projects/10?view=grid');
    const viewTabs = page.getByRole('tablist', { name: 'Вид проекта' });
    await expect(viewTabs).toBeVisible();
    const tabs = viewTabs.getByRole('tab');
    const count = await tabs.count();
    expect(count).toBeGreaterThanOrEqual(5);
    const tops = await tabs.evaluateAll((els) =>
      els.map((el) => Math.round(el.getBoundingClientRect().top)),
    );
    expect(Math.max(...tops) - Math.min(...tops)).toBeLessThanOrEqual(8);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
    ).toBe(true);
  },
);

test(
  'мобильные проекты: мета-кнопки в шапке не перекрывают друг друга',
  { tag: '@mobile' },
  async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    await page.goto('/projects/10');
    const h1 = page.getByRole('heading', { level: 1 });
    const members = page.getByRole('button', { name: /участник/ });
    await expect(h1).toBeVisible();
    await expect(members).toBeVisible();
    const [h1Box, membersBox] = await Promise.all([h1.boundingBox(), members.boundingBox()]);
    expect(membersBox!.y).toBeGreaterThanOrEqual(h1Box!.y + h1Box!.height - 1);
  },
);

test(
  'мобильные дашборды: вкладки идут одной лентой, кнопки не висят слева',
  { tag: '@mobile' },
  async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    const dashboards = Array.from({ length: 5 }, (_, index) => ({
      id: `d${index + 1}`,
      name: `Дашборд номер ${index + 1}`,
      description: 'Описание',
      version: 1,
      widgets: [],
    }));
    await page.route('**/api/dashboards', (route) => route.fulfill({ json: { dashboards } }));
    await page.route('**/api/dashboards/query', (route) =>
      route.fulfill({
        json: {
          results: {},
          coverage: { missingWeeks: [], partialWeeks: [], collectedAt: null },
          excludedUsers: 0,
          emptyMirror: false,
          closedNoDate: 0,
        },
      }),
    );
    await page.goto('/dashboards?d=d1');
    const tablist = page.getByRole('tablist', { name: 'Дашборды' });
    await expect(tablist).toBeVisible();
    const tops = await tablist
      .getByRole('tab')
      .evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().top)));
    expect(Math.max(...tops) - Math.min(...tops)).toBeLessThanOrEqual(8);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
    ).toBe(true);

    const addWidget = page.getByRole('button', { name: 'Виджет', exact: true }).first();
    await expect(addWidget).toBeVisible();
    const box = await addWidget.boundingBox();
    expect(box!.width).toBeGreaterThanOrEqual(360 - 64);
  },
);

test(
  'мобильные спринты: фильтры и кнопки недели не накладываются и не обрезаются',
  { tag: '@mobile' },
  async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    const task = {
      id: '901',
      title: 'Длинная задача спринта для проверки переноса заголовка на телефоне',
      description: '',
      status: '3',
      done: false,
      responsibleId: '1',
      responsibleName: 'Анна Кузнецова',
      deadline: '2026-12-28T15:00:00+03:00',
      estimateHours: 12,
      size: 'M',
      sizeHours: 12,
      prio: 'P1',
      kind: 'feature',
      sprintId: '501',
      stageId: '100',
      priority: '1',
      projectId: '10',
      projectName: 'Разработка API v2',
    };
    await page.route('**/api/sprints**', (route) =>
      route.fulfill({
        json: {
          scope: 'global',
          projectId: '',
          canCreateForOthers: true,
          sprints: [
            {
              id: '501',
              name: 'Неделя 21.12–27.12',
              goal: '',
              status: 'active',
              dateStart: '2026-12-21T00:00:00+03:00',
              dateEnd: '2026-12-27T23:59:59+03:00',
              ownerId: '1',
              ownerName: 'Анна Кузнецова',
              canManage: true,
              tasks: [task],
              stats: {
                tasks: 1,
                done: 0,
                plannedHours: 12,
                doneHours: 0,
                unsized: 0,
                people: [
                  {
                    id: '1',
                    name: 'Анна Кузнецова',
                    hours: 12,
                    capacity: 30,
                    tasks: 1,
                    done: 0,
                    doneHours: 0,
                  },
                ],
              },
            },
            {
              id: '502',
              name: 'Неделя 28.12–03.01',
              goal: '',
              status: 'planned',
              dateStart: '2026-12-28T00:00:00+03:00',
              dateEnd: '2027-01-03T23:59:59+03:00',
              ownerId: '1',
              ownerName: 'Анна Кузнецова',
              canManage: true,
              tasks: [],
              stats: { tasks: 0, done: 0, plannedHours: 0, doneHours: 0, unsized: 0, people: [] },
            },
          ],
          backlog: [],
          backlogStats: {
            tasks: 0,
            done: 0,
            plannedHours: 0,
            doneHours: 0,
            unsized: 0,
            people: [],
          },
        },
      }),
    );
    await page.goto('/sprints');
    const weekSwitch = page.getByRole('tablist', { name: 'Переключение недель' });
    await expect(weekSwitch).toBeVisible();
    const weekTops = await weekSwitch
      .getByRole('tab')
      .evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().top)));
    expect(Math.max(...weekTops) - Math.min(...weekTops)).toBeLessThanOrEqual(8);

    const filterBtn = page.getByRole('button', { name: 'Фильтр', exact: true });
    const unsizedPreset = page.getByRole('button', { name: 'Без размера', exact: true });
    const [fBox, pBox] = await Promise.all([filterBtn.boundingBox(), unsizedPreset.boundingBox()]);
    // На телефоне пресеты и кнопка «Фильтр» идут в одну компактную строку без наложений
    expect(Math.abs(fBox!.y - pBox!.y)).toBeLessThanOrEqual(4);
    expect(pBox!.x + pBox!.width).toBeLessThanOrEqual(fBox!.x - 2);
    expect(fBox!.x + fBox!.width).toBeGreaterThanOrEqual(360 - 20);

    const editBtn = page.getByRole('button', { name: 'Изменить', exact: true });
    await expect(editBtn).toBeVisible();
    const editBox = await editBtn.boundingBox();
    expect(editBox!.x + editBox!.width).toBeLessThanOrEqual(360);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
    ).toBe(true);
  },
);

test(
  'мобильные уведомления: переключатель источника занимает всю ширину',
  { tag: '@mobile' },
  async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    await page.route('**/api/portal-notifications**', (route) =>
      route.fulfill({ json: { items: [], unread: 0, hasMore: false } }),
    );
    await page.goto('/notifications');
    const switcher = page.getByRole('group', { name: 'Источник уведомлений' });
    await expect(switcher).toBeVisible();
    const box = await switcher.boundingBox();
    expect(box!.width).toBeGreaterThanOrEqual(360 - 40);
  },
);
