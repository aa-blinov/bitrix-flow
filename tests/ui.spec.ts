import { test, animationsDone, expect, settle, type Page } from './fixtures';
import path from 'node:path';
import { SIZE_HOURS, hoursOfSize, sprintStats, type SprintTask } from '../src/lib/sprint-shared';

// Обход всех экранов: смоук (заголовок, ключевые элементы, отсутствие ошибок
// в консоли) плюс снимок для сравнения с эталоном.

const SCREENS = [
  { path: '/', name: 'home', heading: 'Главная' },
  { path: '/projects-summary', name: 'summary', heading: 'Сводка по проектам' },
  { path: '/all-tasks', name: 'all-tasks', heading: 'Все задачи' },
  { path: '/my-tasks', name: 'my-tasks', heading: 'Мои задачи' },
  { path: '/team-workload', name: 'workload', heading: 'Нагрузка команды' },
  { path: '/notifications', name: 'notifications', heading: 'Уведомления' },
  { path: '/messenger', name: 'messenger', heading: 'Сообщения' },
  { path: '/search', name: 'search', heading: 'Поиск' },
  { path: '/projects/10', name: 'project-board', heading: 'Разработка API v2' },
  { path: '/projects/10?view=grid', name: 'project-grid', heading: 'Разработка API v2' },
  { path: '/releases', name: 'releases', heading: 'Релизы' },
  { path: '/delivery', name: 'delivery', heading: 'Delivery Board' },
  { path: '/rnd', name: 'rnd', heading: 'R&D' },
  { path: '/roadmap', name: 'roadmap', heading: 'Roadmap' },
];

function trackConsole(page: Page) {
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    // Падения загрузки картинок из мока нас не интересуют.
    if (/favicon|\.png|\.jpg/i.test(message.text())) return;
    problems.push(`console: ${message.text()}`);
  });
  return problems;
}

for (const screen of SCREENS) {
  test(
    `${screen.name}: без ошибок и совпадает с эталоном`,
    { tag: '@mobile' },
    async ({ page }) => {
      const problems = trackConsole(page);
      // Раскладка таблицы хранится на сервере по пользователю: чужие тесты того же
      // потока, меняющие колонки, иначе попадают в эталон. Пинним дефолтную раскладку.
      await page.route('**/api/task-grid-preferences**', (route) =>
        route.fulfill({ json: { preference: null } }),
      );
      // Дата в браузере — московская (timezoneId в конфиге), и эталон workload
      // привязан к сегодняшнему столбцу календаря: снимок, сделанный в субботу,
      // в воскресенье уже не совпадает. Пинним часы на день генерации эталонов;
      // resume оставляет таймеры живыми (иначе загрузки с дебаунсом встанут),
      // фиксируя только дату.
      await page.clock.install({ time: new Date('2026-12-19T12:00:00+03:00') });
      await page.clock.resume();
      await page.goto(screen.path);
      await settle(page, { snapshot: true });
      await expect(page.getByRole('heading', { name: screen.heading, level: 1 })).toBeVisible();
      await expect(page).toHaveScreenshot(`${screen.name}.png`, {
        fullPage: false,
        // Время «обновлено N минут назад» и подобное меняется само по себе.
        mask: [page.locator('time')],
      });
      expect(problems, problems.join('\n')).toHaveLength(0);
    },
  );
}

test('задачи из зеркала действительно отрисованы', async ({ page }) => {
  await page.goto('/all-tasks');
  await settle(page);
  await expect(page.getByText('Перевести справочники на GraphQL')).toBeVisible();
  await expect(page.getByText('Свести бюджет кампании')).toBeVisible();
});

// Доступность проверяется на каждом экране в обеих темах: палитра меняет
// контраст, а тёмный режим — главный источник «серых на сером».
const AXE_PATH = path.resolve(process.cwd(), 'node_modules/axe-core/axe.min.js');

type AxeViolation = { id: string; impact: string | null; nodes: string[] };

async function audit(page: Page, contrastOnly = false): Promise<AxeViolation[]> {
  // Окно проявляется анимацией: посреди неё axe видел полупрозрачный текст и считал контраст
  // смешанных цветов (4.37 вместо 4.5 у инициалов в настройках чата). Ждём конечные анимации,
  // бесконечные (крутилки) не в счёт.
  await animationsDone(page);
  if (!(await page.evaluate(() => 'axe' in window))) await page.addScriptTag({ path: AXE_PATH });
  return page.evaluate(async (onlyContrast) => {
    const axe = (
      window as unknown as {
        axe: { run: (context: Document, options: unknown) => Promise<{ violations: unknown[] }> };
      }
    ).axe;
    const result = await axe.run(document, {
      runOnly: onlyContrast
        ? { type: 'rule', values: ['color-contrast'] }
        : {
            type: 'tag',
            values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'best-practice'],
          },
    });
    return result.violations as AxeViolation[];
  }, contrastOnly);
}

const PALETTES = ['gruvbox', 'github', 'dracula', 'nord', 'solarized', 'catppuccin'] as const;

const MODES = ['light', 'dark'] as const;

for (const mode of MODES) {
  test(`gruvbox/${mode}: спринты и создание спринта доступны`, async ({ page }) => {
    await page.addInitScript((value) => {
      localStorage.setItem('bitrix-flow-theme', `gruvbox:${value}`);
    }, mode);
    await page.route('**/api/sprints**', (route) =>
      route.fulfill({
        json: {
          scope: 'global',
          projectId: '',
          canCreateForOthers: true,
          sprints: [],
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
    const problems = trackConsole(page);
    await page.goto('/sprints');
    await settle(page);
    await expect(page.getByRole('heading', { name: 'Спринты', level: 1 })).toBeVisible();
    await expect(page.getByText('Общий план команды на неделю')).toBeVisible();
    await page.getByRole('tab', { name: 'Бэклог', exact: true }).click();
    await expect(page.getByRole('region', { name: 'Бэклог' })).toBeVisible();
    expect(await audit(page)).toEqual([]);
    await page.getByRole('tab', { name: 'Неделя', exact: true }).click();
    await page.getByRole('button', { name: 'Новая неделя' }).click();
    await expect(page.getByRole('dialog', { name: 'Новая неделя' })).toBeVisible();
    expect(await audit(page)).toEqual([]);
    expect(problems, problems.join('\n')).toHaveLength(0);
  });

  test(`gruvbox/${mode}: контроль 70/30 доступен`, async ({ page }) => {
    await page.addInitScript((value) => {
      localStorage.setItem('bitrix-flow-theme', `gruvbox:${value}`);
    }, mode);
    const task = (id: string, kind: SprintTask['kind'], size: SprintTask['size']): SprintTask => ({
      id,
      title: `Задача ${id}`,
      description: '',
      status: '1',
      done: false,
      responsibleId: '1',
      responsibleName: 'Анна Кузнецова',
      deadline: null,
      estimateHours: 0,
      size,
      sizeHours: hoursOfSize(size),
      prio: null,
      kind,
      sprintId: '201',
      stageId: '100',
      priority: '1',
      projectId: '10',
      projectName: 'Разработка API v2',
    });
    const tasks = [
      task('301', 'feature', 'M'),
      task('302', 'feature', 'XS'),
      task('303', 'bug', 'XS'),
      task('304', 'debt', 'S'),
    ];
    await page.route('**/api/sprints**', (route) =>
      route.fulfill({
        json: {
          scope: 'global',
          projectId: '',
          canCreateForOthers: true,
          sprints: [
            {
              id: '201',
              name: 'Текущая неделя',
              goal: '',
              status: 'active',
              dateStart: '2026-12-07T00:00:00+03:00',
              dateEnd: '2026-12-13T23:59:59+03:00',
              ownerId: '1',
              ownerName: 'Анна Кузнецова',
              canManage: true,
              tasks,
              stats: sprintStats(tasks),
            },
          ],
          backlog: [],
          backlogStats: sprintStats([]),
          sizeHours: SIZE_HOURS,
        },
      }),
    );
    const problems = trackConsole(page);
    await page.goto('/sprints');
    await settle(page);
    await expect(page.getByRole('region', { name: 'Распределение ёмкости 70/30' })).toBeVisible();
    expect(await audit(page)).toEqual([]);
    expect(problems, problems.join('\n')).toHaveLength(0);
  });
}

// Полный набор экранов проверяется в палитре по умолчанию, остальные палитры на трёх самых
// разных: список, таблица и доска. Экран грузится один раз, а палитра меняется атрибутами
// на <html>, как в приложении: загрузка стоила секунд, а сама проверка долей секунды.
const QUICK_SCREENS = ['home', 'all-tasks', 'project-board'];

for (const screen of SCREENS) {
  test(`${screen.name}: доступен во всех палитрах`, async ({ page }) => {
    await page.goto(screen.path);
    await settle(page);
    await expect(page.getByRole('heading', { name: screen.heading, level: 1 })).toBeVisible();
    const violations: unknown[] = [];
    let checked = false;
    for (const palette of QUICK_SCREENS.includes(screen.name) ? PALETTES : ['gruvbox']) {
      for (const mode of MODES) {
        await page.evaluate(
          ([theme, value]) => {
            document.documentElement.setAttribute('data-theme', theme);
            document.documentElement.setAttribute('data-mode', value);
          },
          [palette, mode] as const,
        );
        // Разметка от палитры не зависит: полный набор правил один раз, дальше только контраст.
        const found = await audit(page, checked);
        checked = true;
        violations.push(...found.map((violation) => ({ palette, mode, ...violation })));
      }
    }
    expect(
      violations,
      violations.map((violation) => JSON.stringify(violation)).join('\n'),
    ).toHaveLength(0);
  });
}

// Мессенджер богаче остальных экранов: панель действий, просмотрщик, окна. Доступность
// проверяем и на открытом диалоге, и на каждом окне, в обеих темах.
for (const mode of MODES) {
  test(
    `gruvbox/${mode}: диалог, просмотрщик и настройки чата доступны`,
    { tag: '@mobile' },
    async ({ page }) => {
      await page.addInitScript((value) => {
        localStorage.setItem('bitrix-flow-theme', `gruvbox:${value}`);
      }, mode);
      await page.goto('/messenger');
      await settle(page);
      const list = page.getByRole('region', { name: 'Диалоги' });
      const chat = page.getByRole('region', { name: 'Переписка' });
      const found: unknown[] = [];
      const check = async (name: string) => {
        const violations = await audit(page);
        found.push(...violations.map((violation) => ({ screen: name, ...violation })));
      };

      await list.getByRole('button', { name: /Дмитрий Соколов/ }).click();
      await expect(chat).toContainText('Посмотришь ревью?');
      await settle(page);
      await check('диалог');

      await chat.getByRole('img', { name: 'фото.jpg' }).click();
      await expect(page.getByRole('dialog', { name: 'Просмотр: фото.jpg' })).toBeVisible();
      await check('просмотрщик');
      await page.keyboard.press('Escape');

      const back = page.getByRole('button', { name: 'К списку диалогов' });
      if (await back.isVisible()) await back.click();
      await list.getByRole('button', { name: /Архивный чат/ }).click();
      await chat.getByRole('button', { name: 'Настройки чата' }).click();
      await expect(page.getByRole('dialog', { name: 'Настройки чата' })).toBeVisible();
      await check('настройки чата');

      expect(found, JSON.stringify(found, null, 2)).toHaveLength(0);
    },
  );
}

test('статусы проектов: таблица, правка, фильтры и удаление', async ({ page }) => {
  await page.goto('/project-status');
  await settle(page);
  // Две сеянные записи должны быть отрисованы с проектами из того же сида. Таблица, а не
  // страница: в разметке есть и скрытая на десктопе карточная версия для телефона.
  const table = page.getByRole('table');
  await expect(table.getByText('БСПБ', { exact: true })).toBeVisible();
  await expect(table.getByText('Разработка API v2').first()).toBeVisible();
  await expect(table.getByText('Додо Пицца', { exact: true })).toBeVisible();

  // Правка: меняем статус проекта 10 и сохраняем — запись сразу в таблице.
  const row = page.locator('tr', { hasText: 'БСПБ' });
  await row.getByRole('button', { name: 'Правка' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await dialog.getByLabel('Вики').fill('https://example.com/wiki');
  await dialog.getByLabel('Папка проекта').fill('https://example.com/folder');
  await dialog.getByLabel('Чат / каналы').fill('https://example.com/chat');
  await dialog.getByLabel('Борда проекта').fill('https://example.com/board');
  await dialog.getByRole('button', { name: 'Сохранить' }).click();
  await expect(dialog).toBeHidden();
  await expect(row.getByRole('link', { name: 'Вики' })).toHaveAttribute(
    'href',
    'https://example.com/wiki',
  );
  await expect(row.getByRole('link', { name: 'Борда проекта' })).toHaveAttribute(
    'href',
    'https://example.com/board',
  );

  // Фильтр по клиенту прячет чужие строки и попадает в адрес; сброс возвращает всё.
  const other = page.locator('tr', { hasText: 'Додо Пицца' });
  await page.getByRole('combobox', { name: 'Клиент' }).click();
  await page.getByRole('option', { name: 'БСПБ' }).click();
  await expect(other).toHaveCount(0);
  await expect(row).toBeVisible();
  await expect(page).toHaveURL(/client=/);
  await page.getByRole('button', { name: 'Сбросить' }).click();
  await expect(other).toBeVisible();
  await expect(page).not.toHaveURL(/client=/);

  // Фильтр по проекту читается из адреса: ссылка с одним проектом открывает одну строку.
  await page.goto('/project-status?project=11');
  await settle(page);
  await expect(other).toBeVisible();
  await expect(row).toHaveCount(0);
  await page.getByRole('button', { name: 'Сбросить' }).click();

  // Ссылка на клиента, которого уже нет, не оставляет пустую таблицу.
  await page.goto('/project-status?client=nope');
  await settle(page);
  await expect(row).toBeVisible();
  await expect(page).not.toHaveURL(/client=/);

  // Удаление спрашивает: отмена запись оставляет, подтверждение сносит и переживает перезагрузку.
  await other.getByRole('button', { name: 'Удалить' }).click();
  const ask = page.getByRole('alertdialog');
  await expect(ask).toContainText('Удалить статус проекта');
  await ask.getByRole('button', { name: 'Отмена' }).click();
  await expect(other).toBeVisible();
  await other.getByRole('button', { name: 'Удалить' }).click();
  await ask.getByRole('button', { name: 'Удалить' }).click();
  await expect(other).toHaveCount(0);
  await page.reload();
  await settle(page);
  await expect(row).toBeVisible();
  await expect(other).toHaveCount(0);
});
