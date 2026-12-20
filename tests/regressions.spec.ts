import { MongoClient } from 'mongodb';
import { test, expect, type Page } from './fixtures';

async function openTask(page: Page) {
  await page.goto('/projects/10');
  await page
    .getByRole('button', { name: 'Открыть задачу Перевести справочники на GraphQL' })
    .click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  return dialog;
}

test('install экранирует DOMAIN и имеет main', async ({ page }) => {
  await page.goto('/install?DOMAIN=%3Cimg%20id%3Daudit-marker%20src%3Dx%3E');
  await expect(page.locator('main')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'BitrixFlow' })).toBeVisible();
  await expect(page.locator('#audit-marker')).toHaveCount(0);
  await expect(page.locator('.domain')).toContainText('<img id=audit-marker src=x>');
});

test('connect передаёт исходный путь в OAuth', async ({ page }) => {
  // Под нагрузкой CI страница с проверкой подключения открывается дольше общего лимита.
  test.setTimeout(120_000);
  await page.route('**/api/oauth?next=*', (route) => route.fulfill({ body: 'ok' }));
  await page.goto('/connect?next=%2Fanalytics%3Ffrom%3D2026-11-01');
  await page.getByRole('button', { name: 'Подключить Битрикс24' }).click();
  await expect(page).toHaveURL(/\/api\/oauth\?next=%2Fanalytics%3Ffrom%3D2026-11-01/);
});

test('логотип BitrixFlow ведёт на главную', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop');
  await page.goto('/all-tasks');
  await page.getByRole('link', { name: 'BitrixFlow' }).click();
  await expect(page).toHaveURL(/\/$/);
});

test(
  'телефон: плашка обновления целиком на экране и над навигацией',
  { tag: '@mobile' },
  async ({ page }) => {
    await page.setViewportSize({ width: 412, height: 915 });
    let version = 'build-1';
    await page.route('**/api/version', (route) => route.fulfill({ json: { version } }));
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Главная', level: 1 })).toBeVisible();
    await page.waitForTimeout(800);
    // Первый ответ запоминает базовую версию; смена видна по возврату на вкладку.
    // Слушатель события вешается эффектом после гидратации, поэтому шлём
    // событие повторно, пока плашка не появится, а не один раз вслепую.
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await page.waitForTimeout(400);
    version = 'build-2';
    const notice = page.getByRole('status').filter({ hasText: 'Вышла новая версия приложения' });
    await expect
      .poll(
        async () => {
          await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
          return notice.isVisible().catch(() => false);
        },
        { timeout: 10_000 },
      )
      .toBe(true);
    const box = await notice.boundingBox();
    expect(box).toBeTruthy();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(412);
    const navBox = await page.getByRole('navigation', { name: 'Основная навигация' }).boundingBox();
    expect(navBox).toBeTruthy();
    expect(box!.y + box!.height).toBeLessThanOrEqual(navBox!.y + 1);
  },
);

test('connection-help открывается без подключения', async ({ page }) => {
  await page.route('**/api/oauth/check', (route) =>
    route.fulfill({ json: { connected: false, session: true } }),
  );
  await page.goto('/connection-help');
  await expect(page.getByText('Нужно подключить Битрикс24')).toBeVisible();
});

test('мобильный поиск проектов не теряет фокус', { tag: '@mobile' }, async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'mobile');
  await page.goto('/');
  await page.getByRole('button', { name: 'Открыть меню' }).click();
  const search = page.locator('input[aria-label="Поиск по проектам"]:visible');
  await search.fill('а');
  await expect(search).toBeFocused();
});

test('SelectField забирает фокус и Tab возвращает его в диалог', async ({ page }) => {
  const dialog = await openTask(page);
  const combo = dialog.getByRole('combobox', { name: 'Фаза задачи' });
  await expect(combo).toBeVisible();
  await combo.press('ArrowDown');
  await expect(page.getByRole('option').first()).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(combo).toBeFocused();
  await expect(dialog).toBeVisible();
});

test('Escape в переименовании отменяет правку и возвращает фокус', async ({ page }) => {
  const dialog = await openTask(page);
  const trigger = dialog.getByRole('button', { name: 'Изменить название' });
  await trigger.click();
  const input = dialog.getByRole('textbox', { name: 'Название задачи' });
  await input.press('Escape');
  await expect(dialog).toBeVisible();
  await expect(input).toHaveCount(0);
  await expect(trigger).toBeFocused();
});

test('сохранение названия не сбрасывает фокус на панель', async ({ page }) => {
  let release = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/api/bitrix/tasks.task.update', async (route) => {
    await gate;
    await route.continue();
  });
  const dialog = await openTask(page);
  await dialog.getByRole('button', { name: 'Изменить название' }).click();
  const input = dialog.getByRole('textbox', { name: 'Название задачи' });
  await input.focus();
  const request = page.waitForRequest('**/api/bitrix/tasks.task.update');
  await input.press('Enter');
  await request;
  try {
    await expect(input).toBeFocused();
  } finally {
    release();
  }
});

test('смена периода во время обновления не оставляет аналитику в busy', async ({ page }) => {
  let release = () => {};
  let holdRefresh = false;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/api/analytics/hours', async (route) => {
    if (route.request().method() !== 'POST' || !holdRefresh) return route.continue();
    await gate;
    await route.continue();
  });
  await page.goto('/analytics');
  const refresh = page.getByRole('button', { name: 'Обновить' });
  await expect(refresh).toBeVisible();
  // Первая загрузка аналитики в CI бывает дольше стандартных 5 с (фолбэк
  // списаний времени), кнопка в это время честно в busy: ждём её конца, а не
  // падаем на медленной машине. Сам сценарий по-прежнему проверяется ниже.
  await expect(refresh).toBeEnabled({ timeout: 30_000 });
  holdRefresh = true;
  const request = page.waitForRequest(
    (item) => item.url().endsWith('/api/analytics/hours') && item.method() === 'POST',
  );
  await refresh.click();
  await request;
  await page.getByRole('button', { name: 'Прошлый месяц' }).click();
  release();
  await expect(refresh).not.toHaveAttribute('aria-busy', 'true');
  await expect(page.getByText('Не удалось обновить')).toHaveCount(0);
  await expect(page.getByText('Обновление запущено')).toHaveCount(0);
});

test('мобильная аналитика называет кнопку CSV', { tag: '@mobile' }, async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'mobile');
  await page.goto('/analytics');
  await expect(page.getByRole('button', { name: 'Скачать CSV' })).toBeVisible();
});

test('фоновое обновление проектов не сдвигает список главной', async ({ page }) => {
  const project = {
    id: '10',
    name: 'Разработка API v2',
    description: '',
    membersCount: 1,
    isArchived: false,
  };
  await page.addInitScript((value) => {
    localStorage.setItem(
      'bitrix-kanban-cache',
      JSON.stringify({
        projects: [value],
        users: [],
        hiddenUsers: [],
        currentUser: { id: '1', name: 'Тест' },
      }),
    );
  }, project);
  let release = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/api/dashboard', async (route) => {
    await gate;
    await route.fulfill({
      json: {
        projects: [project],
        projectDates: true,
        users: [],
        hiddenUsers: [],
        currentUser: { id: '1', name: 'Тест' },
      },
    });
  });
  await page.goto('/');
  const intro = page.getByRole('status').filter({ hasText: 'Новое: дашборды' });
  await expect(intro).toBeVisible();
  await intro.getByRole('button', { name: 'Закрыть' }).click();
  const row = page.locator('main').getByRole('link', { name: /Разработка API v2/ });
  await expect(row).toBeVisible();
  const before = await row.boundingBox();
  release();
  await expect(page.getByText('Загрузка…')).toHaveCount(0);
  const after = await row.boundingBox();
  expect(after?.y).toBeCloseTo(before?.y || 0, 0);
});

test('пустой список проектов не вешает загрузку и открывает «Без проекта»', async ({ page }) => {
  await page.route('**/api/dashboard', (route) =>
    route.fulfill({
      json: {
        projects: [],
        projectDates: true,
        users: [],
        hiddenUsers: [],
        currentUser: { id: '1', name: 'Тест' },
      },
    }),
  );
  await page.goto('/');
  await expect(page.getByText('Проектов пока нет')).toBeVisible();
  await expect(page.getByRole('link', { name: /Без проекта/ }).first()).toBeVisible();
  await page.goto('/projects/0');
  await expect(page.getByText('Загрузка…')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Без проекта' })).toBeVisible();
});

test(
  'мобильный общий список не позволяет менять фазу',
  { tag: '@mobile' },
  async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'mobile');
    await page.goto('/all-tasks');
    const card = page.locator('article').filter({ hasText: 'Разобрать входящие обращения' });
    await card.getByRole('button', { name: /Изменить поля задачи/ }).click();
    await expect(card.getByText('Фаза', { exact: true })).toBeVisible();
    await expect(card.getByRole('combobox', { name: 'Фаза' })).toHaveCount(0);
  },
);

test('старые строки идут с полосой загрузки и уходят при ошибке нового фильтра', async ({
  page,
}) => {
  let fail = false;
  await page.route('**/api/tasks/all?*', async (route) => {
    if (!fail) return route.continue();
    await new Promise((resolve) => setTimeout(resolve, 800));
    await route.fulfill({ status: 500, json: { error: 'fail' } });
  });
  await page.goto('/all-tasks');
  await expect(page.getByText('Перевести справочники на GraphQL')).toBeVisible();
  fail = true;
  const search = page.getByLabel('Поиск задач');
  await search.fill('zzz');
  await search.press('Enter');
  await expect(page.locator('div[aria-busy="true"]')).toBeVisible();
  await expect(page.locator('header [role="progressbar"][aria-label="Загрузка…"]')).toBeVisible();
  await expect(page.getByText('Не удалось загрузить страницу. Повторите попытку.')).toBeVisible();
  await expect(page.getByText('Перевести справочники на GraphQL')).toHaveCount(0);
});

test('явный пустой набор фильтров перекрывает «Мои задачи»', async ({ page }) => {
  await page.goto('/my-tasks?filters=all');
  await expect(page.getByRole('heading', { name: 'Мои задачи' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Убрать фильтр «Исполнитель»/ })).toHaveCount(0);
  await expect(page).toHaveURL(/filters=all/);
});

test('«Без группировки» не отскакивает к начальной фазе', async ({ page }) => {
  await page.goto('/projects/10?view=grid');
  const group = page.getByRole('combobox', { name: 'Группировка' });
  await expect(group).toBeVisible();
  await group.click();
  await page.getByRole('option', { name: 'По исполнителю' }).click();
  await group.click();
  await page.getByRole('option', { name: 'Без группировки' }).click();
  await expect(group).toHaveAttribute('data-value', 'none');
  await expect(page).not.toHaveURL(/group=stage/);
});

test('обновление канбана перечитывает колонки', async ({ page }) => {
  await page.goto('/projects/10');
  await expect(page.getByText('Перевести справочники на GraphQL')).toBeVisible();
  const boardRequests: string[] = [];
  page.on('request', (request) => {
    if (request.url().includes('/api/tasks/all') && request.url().includes('board=1'))
      boardRequests.push(request.url());
  });
  await page.getByRole('button', { name: 'Обновить список' }).click();
  await expect.poll(() => boardRequests.length).toBeGreaterThan(0);
});

test('ручное обновление доски не использует старый поиск', async ({ page }) => {
  await page.goto('/projects/10');
  await expect(page.getByText('Перевести справочники на GraphQL')).toBeVisible();
  const boardUrls: string[] = [];
  let release = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let hold = true;
  await page.route('**/api/tasks/all?*', async (route) => {
    const url = route.request().url();
    if (!url.includes('board=1')) return route.continue();
    boardUrls.push(url);
    if (hold) {
      hold = false;
      await gate;
    }
    await route.continue();
  });
  await page.getByRole('button', { name: 'Обновить список' }).click();
  await expect.poll(() => boardUrls.length).toBe(1);
  await page.getByLabel('Поиск задач на доске').fill('GraphQL');
  await expect.poll(() => boardUrls.some((url) => url.includes('query=GraphQL'))).toBe(true);
  release();
  await page.waitForTimeout(300);
  expect(boardUrls.at(-1)).toContain('query=GraphQL');
});

test('отказ колонок канбана не выглядит как успешное обновление', async ({ page }) => {
  await page.goto('/projects/10');
  await expect(page.getByText('Перевести справочники на GraphQL')).toBeVisible();
  let fail = false;
  await page.route('**/api/tasks/all?*', async (route) => {
    if (!fail || !route.request().url().includes('board=1')) return route.continue();
    await route.fulfill({ status: 500, json: { error: 'fail' } });
  });
  fail = true;
  await page.getByRole('button', { name: 'Обновить список' }).click();
  await expect(page.getByText('Не все колонки обновились')).toBeVisible();
  await expect(page.getByText('Не удалось обновить')).toBeVisible();
  await expect(page.getByText('Список обновлён')).toHaveCount(0);
});

test(
  '«Мой план» переносит задачу через select на телефоне',
  { tag: '@mobile' },
  async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'mobile');
    await page.goto('/my-plan');
    const combo = page.getByRole('combobox', { name: /Переместить задачу/ }).first();
    await expect(combo).toBeVisible();
    const request = page.waitForRequest(
      (item) => item.url().endsWith('/api/my-plan') && item.method() === 'POST',
    );
    await combo.click();
    const options = page.getByRole('option');
    const count = await options.count();
    expect(count).toBeGreaterThan(1);
    await options.nth(count - 1).click();
    await request;
  },
);

test('фильтры уведомлений прижаты вправо и совпадают по высоте', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop');
  await page.goto('/notifications');
  const source = page.getByRole('group', { name: 'Источник уведомлений' });
  const project = page.getByRole('combobox', { name: 'Проект' });
  const type = page.getByRole('combobox', { name: 'Тип события' });
  const row = source.locator('..');
  const [sourceBox, projectBox, typeBox, rowBox] = await Promise.all([
    source.boundingBox(),
    project.boundingBox(),
    type.boundingBox(),
    row.boundingBox(),
  ]);
  expect(sourceBox).not.toBeNull();
  expect(projectBox).not.toBeNull();
  expect(typeBox).not.toBeNull();
  expect(rowBox).not.toBeNull();
  expect(projectBox?.x || 0).toBeGreaterThan((sourceBox?.x || 0) + (sourceBox?.width || 0) + 8);
  expect((typeBox?.x || 0) + (typeBox?.width || 0)).toBeCloseTo(
    (rowBox?.x || 0) + (rowBox?.width || 0),
    0,
  );
  expect(sourceBox?.height).toBe(projectBox?.height);
  expect(sourceBox?.height).toBe(typeBox?.height);
});

test(
  'фильтры уведомлений стоят в одной строке и страница не скроллится вбок',
  { tag: '@mobile' },
  async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'mobile');
    await page.goto('/notifications');
    const source = page.getByRole('group', { name: 'Источник уведомлений' });
    const project = page.getByRole('combobox', { name: 'Проект' });
    const type = page.getByRole('combobox', { name: 'Тип события' });
    const [sourceBox, projectBox, typeBox] = await Promise.all([
      source.boundingBox(),
      project.boundingBox(),
      type.boundingBox(),
    ]);
    expect(sourceBox).not.toBeNull();
    expect(projectBox).not.toBeNull();
    expect(typeBox).not.toBeNull();
    // Три контрола в одну линию не помещались и катались вбок: переключатель сверху, два фильтра
    // в своей строке под ним.
    expect(Math.abs((projectBox?.y || 0) - (typeBox?.y || 0))).toBeLessThanOrEqual(1);
    expect(sourceBox?.height).toBe(projectBox?.height);
    expect(sourceBox?.height).toBe(typeBox?.height);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
    const rowScroll = await source.evaluate((el) => {
      const row = el.parentElement!;
      return row.scrollWidth - row.clientWidth;
    });
    expect(rowScroll).toBeLessThanOrEqual(0);
  },
);

test(
  'мобильные шаблоны не расползаются по ширине',
  { tag: '@mobile' },
  async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'mobile');
    await page.setViewportSize({ width: 320, height: 740 });
    await page.goto('/templates');
    const list = page.getByRole('list', { name: 'Шаблоны задач' });
    const row = list.getByRole('listitem').filter({ hasText: 'Еженедельный отчёт заказчику' });
    await expect(row).toBeVisible();
    for (const name of ['Создать задачу', 'Изменить', 'Удалить']) {
      const control = row.getByRole('button', { name, exact: true });
      await expect(control).toBeVisible();
      const box = await control.boundingBox();
      expect((box?.x || 0) + (box?.width || 0)).toBeLessThanOrEqual(320);
    }
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  },
);

test('главная не сдвигает список при появлении плашки', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.removeItem('bitrix-flow-dashboards-intro');
    const scope = window as unknown as { __layoutShifts: number[] };
    scope.__layoutShifts = [];
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries())
        if (!(entry as PerformanceEntry & { hadRecentInput: boolean }).hadRecentInput)
          scope.__layoutShifts.push((entry as PerformanceEntry & { value: number }).value);
    }).observe({ type: 'layout-shift', buffered: true });
  });
  const statsResponse = page.waitForResponse((response) =>
    response.url().includes('/api/tasks/stats?byProject=true'),
  );
  await page.goto('/');
  await statsResponse;
  await expect(page.getByText('Новое: дашборды')).toBeVisible();
  await page.waitForTimeout(300);
  const cls = await page.evaluate(() =>
    (window as unknown as { __layoutShifts: number[] }).__layoutShifts.reduce(
      (total, value) => total + value,
      0,
    ),
  );
  expect(cls).toBeLessThan(0.01);

  await page.getByRole('button', { name: 'Закрыть' }).click();
  await page.locator('a[href^="/all-tasks"]').first().click();
  await expect(page).toHaveURL(/\/all-tasks/);
  await page.locator('a[href="/"]').first().click();
  await expect(page.getByText('Новое: дашборды')).toBeHidden();
});

test('доска отдаёт стадии и колонки одним запросом', async ({ page }) => {
  const response = await page.request.get(
    '/api/tasks/all?board=1&bootstrap=1&projectId=10&limit=50&sortKey=deadline&sortDirection=asc',
  );
  expect(response.ok()).toBe(true);
  const data = await response.json();
  expect(Array.isArray(data.stages)).toBe(true);
  expect(data.stages.length).toBeGreaterThan(0);
  expect(Array.isArray(data.columns)).toBe(true);
  expect(data.columns.length).toBeGreaterThan(0);
});

test('доска не ждёт отдельный запрос стадий', async ({ page }) => {
  const stageRequests: string[] = [];
  page.on('request', (request) => {
    if (request.url().includes('/api/bitrix/task.stages.get')) stageRequests.push(request.url());
  });
  const bootstrap = page.waitForResponse((response) => {
    const url = response.url();
    return url.includes('/api/tasks/all?') && url.includes('bootstrap=1');
  });
  await page.goto('/projects/10');
  await bootstrap;
  await page.waitForTimeout(300);
  expect(stageRequests).toEqual([]);
});

test('доска не ждёт зависший bootstrap дольше таймаута', async ({ page }) => {
  await page.route(/\/api\/tasks\/all\?.*bootstrap=1/, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 4000));
    await route.abort().catch(() => {});
  });
  const fallback = page.waitForResponse(
    (response) => {
      const url = response.url();
      return url.includes('/api/tasks/all?') && url.includes('board=1') && url.includes('columns=');
    },
    { timeout: 6000 },
  );
  await page.goto('/projects/10');
  await fallback;
});

test('поздний bootstrap восстанавливает стадии после таймаута', async ({ page }) => {
  await page.route('**/api/bitrix/task.stages.get*', (route) => route.abort());
  await page.route(/\/api\/tasks\/all\?.*bootstrap=1/, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 3500));
    await route.continue();
  });
  await page.goto('/projects/10');
  await expect(page.getByText('Бэклог', { exact: true })).toBeVisible({ timeout: 6000 });
});

test('ручное обновление открывает доску при зависшем bootstrap', async ({ page }) => {
  await page.route(/\/api\/tasks\/all\?.*bootstrap=1/, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 5000));
    await route.abort().catch(() => {});
  });
  await page.goto('/projects/10');
  await page.getByRole('button', { name: 'Обновить список' }).click();
  await expect(page.getByText('Перевести справочники на GraphQL')).toBeVisible({ timeout: 4000 });
});

test('настройки ждут все разделы одним загрузчиком', async ({ page }) => {
  for (const [url, delay] of [
    ['**/api/admin/hours-settings', 250],
    ['**/api/admin/digest', 500],
    ['**/api/mcp-tokens', 750],
  ] as const) {
    await page.route(url, async (route) => {
      await new Promise((resolve) => setTimeout(resolve, delay));
      await route.continue();
    });
  }
  await page.goto('/settings');
  await expect(page.getByRole('status').filter({ hasText: 'Загрузка…' })).toHaveCount(1);
  await expect(page.getByRole('heading', { name: 'Учёт часов' })).toBeHidden();
  await expect(page.getByRole('heading', { name: 'Недельная сводка' })).toBeHidden();
  await expect(page.getByRole('heading', { name: 'Токены MCP' })).toBeHidden();

  await expect(page.getByRole('heading', { name: 'Учёт часов' })).toBeVisible({ timeout: 5000 });
  await expect(page.getByRole('heading', { name: 'Недельная сводка' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Токены MCP' })).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'Загрузка…' })).toHaveCount(0);
});

test('очистка уведомлений подтверждает всю историю, а не фильтр', async ({ page, testDb }) => {
  const client = new MongoClient(process.env.TEST_MONGO_URL || 'mongodb://127.0.0.1:27018');
  const docs = Array.from({ length: 55 }, (_, index) => ({
    member_id: 'test-member',
    id: `clear-count-${index}`,
    type: 'task_updated',
    title: `Событие ${index}`,
    message: 'Проверка очистки',
    projectId: index % 2 ? '11' : '10',
    userIds: ['1'],
    created_at: new Date(`2099-04-01T00:00:${String(index).padStart(2, '0')}.000Z`),
  }));
  try {
    await client.db(testDb).collection('notifications').insertMany(docs);
    await page.goto('/notifications');
    await page.getByRole('combobox', { name: 'Проект' }).click();
    await page.getByRole('option', { name: 'Разработка API v2' }).click();
    await page.getByRole('button', { name: 'Очистить', exact: true }).click();
    await expect(page.getByText('Очистить все уведомления (57)?')).toBeVisible();
  } finally {
    await client
      .db(testDb)
      .collection('notifications')
      .deleteMany({ id: /^clear-count-/ });
    await client.close();
  }
});

test('лента уведомлений личная, весь портал по переключателю', async ({ page, testDb }) => {
  const client = new MongoClient(process.env.TEST_MONGO_URL || 'mongodb://127.0.0.1:27018');
  const doc = (id: string, title: string, userIds: string[]) => ({
    member_id: 'test-member',
    id,
    type: 'task_updated',
    title,
    message: 'Проверка адресата',
    userIds,
    created_at: new Date('2099-04-02T00:00:00.000Z'),
  });
  try {
    await client
      .db(testDb)
      .collection('notifications')
      .insertMany([
        doc('scope-mine', 'Моя задача изменилась', ['1']),
        doc('scope-foreign', 'Чужая задача изменилась', ['2']),
      ]);
    await page.goto('/notifications');
    await expect(page.getByText('Моя задача изменилась')).toBeVisible();
    await expect(page.getByText('Чужая задача изменилась')).toHaveCount(0);
    await page.getByRole('checkbox', { name: 'Весь портал' }).check();
    await expect(page.getByText('Чужая задача изменилась')).toBeVisible();
  } finally {
    await client
      .db(testDb)
      .collection('notifications')
      .deleteMany({ id: /^scope-/ });
    await client.close();
  }
});

test('PWA: манифест, воркер и заглушка открываются без входа', async ({ playwright, baseURL }) => {
  const anon = await playwright.request.newContext({ baseURL });
  const manifest = await anon.get('/manifest.webmanifest');
  expect(manifest.ok()).toBe(true);
  const json = await manifest.json();
  expect(json.display).toBe('standalone');
  expect(json.icons.some((icon: { purpose?: string }) => icon.purpose === 'maskable')).toBe(true);
  for (const path of ['/sw.js', '/offline', '/icon-192.png', '/icon-512.png']) {
    expect((await anon.get(path)).ok(), path).toBe(true);
  }
  await anon.dispose();
});
