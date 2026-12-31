import { readFileSync } from 'node:fs';
import { MongoClient } from 'mongodb';
import type { Locator } from '@playwright/test';
import { test, animationsDone, expect, settle, type Page } from './fixtures';
import {
  hoursOfSize,
  SIZE_HOURS,
  sprintStats,
  type Sprint,
  type SprintBoard,
  type SprintSize,
  type SprintTask,
} from '../src/lib/sprint-shared';

// Состояния, которые не видно на голом экране: панель задачи, фильтры, диалоги,
// тосты, тёмная тема. Для каждого — снимок и проверка поведения.

// Выпадашка рисует список сама (не нативный select): открыть и нажать пункт по значению.
// Фильтр реестра: поле -> галка значения, панель закрываем Escape.
async function pickFilter(page: Page, field: string, option: string) {
  await page.getByRole('button', { name: 'Фильтр', exact: true }).click();
  await page.getByRole('button', { name: field, exact: true }).click();
  await page.getByRole('checkbox', { name: option, exact: true }).check();
  await page.keyboard.press('Escape');
}

async function choose(page: Page, field: Locator, value: string) {
  await field.click();
  await page.getByRole('listbox').locator(`[role="option"][data-value="${value}"]`).click();
}

test('карточка задачи открывается по названию', { tag: '@mobile' }, async ({ page }, testInfo) => {
  // Селект фазы рисуется, только когда у клиента есть стадии проекта; здесь их нет ни из
  // кэша (см. auth.setup.ts), ни от портала, поэтому снимок один и тот же.
  await page.route('**/api/bitrix/task.stages.get**', (route) =>
    route.fulfill({ json: { result: [] } }),
  );
  await page.goto('/all-tasks');
  await settle(page, { snapshot: true });
  await page.getByRole('button', { name: 'Перевести справочники на GraphQL' }).first().click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveAttribute('aria-modal', 'false');
  await expect(dialog).toHaveClass(/animate-slide-in-right/);
  await expect(dialog).toContainText('Перевести справочники на GraphQL');
  const close = dialog.getByRole('button', { name: 'Закрыть задачу' });
  const editTitle = dialog.getByRole('button', { name: 'Изменить название' });
  await expect(close).toBeVisible();
  await expect(close).toHaveClass(/border-line-control/);
  await animationsDone(page);
  const [dialogBox, closeBox, editBox] = await Promise.all([
    dialog.boundingBox(),
    close.boundingBox(),
    editTitle.boundingBox(),
  ]);
  expect(dialogBox).toBeTruthy();
  expect(closeBox).toBeTruthy();
  expect(editBox).toBeTruthy();
  // На телефоне панель задачи — страница: закрытие стрелкой назад слева,
  // на компьютере крестик остаётся справа в углу панели.
  if (testInfo.project.name === 'mobile') {
    expect(closeBox!.x).toBeLessThan(dialogBox!.x + 64);
    expect(closeBox!.x).toBeLessThan(editBox!.x);
  } else {
    expect(closeBox!.x + closeBox!.width).toBeGreaterThan(dialogBox!.x + dialogBox!.width - 64);
    expect(closeBox!.x).toBeGreaterThan(editBox!.x);
  }
  expect(closeBox!.y).toBeLessThan(dialogBox!.y + 48);
  expect(closeBox!.y).toBeLessThan(editBox!.y);
  await dialog.evaluate((element) => {
    element.scrollTop = element.scrollHeight;
  });
  await expect(close).toBeInViewport();
  const scrolledCloseBox = await close.boundingBox();
  expect(scrolledCloseBox).toBeTruthy();
  expect(scrolledCloseBox!.x + scrolledCloseBox!.width).toBeCloseTo(
    closeBox!.x + closeBox!.width,
    0,
  );
  expect(scrolledCloseBox!.y).toBeLessThan(dialogBox!.y + 48);
  await dialog.evaluate((element) => {
    element.scrollTop = 0;
  });
  // Подзадачи догружаются отдельно: ждём их, иначе снимок зависит от скорости сети.
  await expect(dialog.getByText('Спроектировать схему GraphQL')).toBeVisible();
  await expect(dialog.getByRole('combobox', { name: 'Приоритет' })).toBeVisible();
  await expect(dialog.getByRole('combobox', { name: 'Тип' })).toBeVisible();
  await expect(page).toHaveScreenshot('task-modal.png', { mask: [page.locator('time')] });
  // Строчные поля показывают фокус линией снизу, без прямоугольного outline.
  const parentField = dialog.getByRole('textbox', { name: 'Найти задачу по названию или ID' });
  await parentField.click();
  const fieldStyle = await parentField.evaluate((element) => {
    const style = getComputedStyle(element);
    return { outline: style.outlineStyle, bottom: style.borderBottomWidth };
  });
  expect(fieldStyle.outline).toBe('none');
  expect(fieldStyle.bottom).toBe('1px');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('тег добавляется и убирается в карточке', async ({ page }) => {
  await page.goto('/all-tasks');
  await settle(page);
  await page.getByRole('button', { name: 'Перевести справочники на GraphQL' }).first().click();
  const dialog = page.getByRole('dialog');
  const input = dialog.getByLabel('Добавить тег');
  await input.fill('регрессия');
  await input.press('Enter');
  await expect(dialog.getByRole('button', { name: 'Убрать тег регрессия' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Убрать тег регрессия' }).click();
  await expect(dialog.getByRole('button', { name: 'Убрать тег регрессия' })).toHaveCount(0);
});

test('карточка: checklist не ждёт медленные комментарии', async ({ page }) => {
  let releaseComments = () => {};
  const comments = new Promise<void>((resolve) => {
    releaseComments = resolve;
  });
  let checklistRequested = false;
  await page.route('**/api/bitrix/task.commentitem.getlist**', async (route) => {
    await comments;
    await route.fulfill({ json: { result: [] } });
  });
  await page.route('**/api/bitrix/task.checklistitem.getlist**', async (route) => {
    checklistRequested = true;
    await route.fulfill({ json: { result: [] } });
  });

  await page.goto('/all-tasks');
  await settle(page);
  await page.getByRole('button', { name: 'Перевести справочники на GraphQL' }).first().click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect.poll(() => checklistRequested).toBe(true);
  releaseComments();
});

test('карточка: участники проекта грузятся только при открытии выбора', async ({ page }) => {
  let memberRequests = 0;
  page.on('request', (request) => {
    if (request.url().includes('/api/bitrix/sonet_group.user.get')) memberRequests += 1;
  });
  await page.goto('/all-tasks');
  await settle(page);
  await page.getByRole('button', { name: 'Перевести справочники на GraphQL' }).first().click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await page.waitForTimeout(300);
  expect(memberRequests).toBe(0);

  await dialog.getByRole('button', { name: 'Выбрать соисполнителей…' }).click();
  await expect.poll(() => memberRequests).toBe(1);
  await expect(dialog.getByRole('checkbox', { name: /Дмитрий Соколов/ })).toBeVisible();
});

test('постановщик виден в карточке и меняется', async ({ page }) => {
  await page.goto('/all-tasks');
  await settle(page);
  await page.getByRole('button', { name: 'Перевести справочники на GraphQL' }).first().click();
  const dialog = page.getByRole('dialog');
  const creator = dialog.getByRole('button', { name: 'Анна Кузнецова', exact: true });
  await expect(creator).toBeVisible();
  await creator.click();
  const update = page.waitForRequest(
    (request) =>
      request.url().includes('/api/bitrix/tasks.task.update') &&
      decodeURIComponent(request.postData() || '').includes('"CREATED_BY":"3"'),
  );
  await dialog.getByRole('combobox', { name: 'Постановщик' }).click();
  await page.getByRole('option', { name: /Мария Орлова/ }).click();
  await update;
  await expect(dialog.getByRole('button', { name: 'Мария Орлова', exact: true })).toBeVisible();
});

test('приоритет P в списке правится на месте и уходит тегом в Битрикс', async ({ page }) => {
  await page.route('**/api/bitrix/tasks.task.update**', (route) =>
    route.fulfill({ json: { result: { task: { id: '101' } } } }),
  );
  await page.goto('/projects/10?view=grid');
  await settle(page);
  const row = page.getByRole('row').filter({ hasText: 'Перевести справочники на GraphQL' }).first();
  const update = page.waitForRequest((request) =>
    request.url().includes('/api/bitrix/tasks.task.update'),
  );
  await choose(page, row.getByRole('combobox', { name: 'Приоритет: P1' }), 'P2');
  const request = await update;
  const fields = JSON.parse(new URLSearchParams(request.postData() || '').get('fields') || '{}');
  expect(fields.TAGS).toEqual(expect.arrayContaining(['P2']));
  expect(fields.TAGS).not.toContain('P1');
  await expect(row.getByRole('combobox', { name: 'Приоритет: P2' })).toBeVisible();
});

test('упомянутый не из задачи сначала становится наблюдателем, потом уходит комментарий', async ({
  page,
}) => {
  // Свежая задача из портала: наблюдатель Дмитрий уже есть и не должен потеряться.
  await page.route('**/api/bitrix/tasks.task.get**', (route) =>
    route.fulfill({
      json: {
        result: {
          task: {
            id: '101',
            title: 'Перевести справочники на GraphQL',
            status: '2',
            groupId: '10',
            responsibleId: '1',
            createdBy: '1',
            accomplices: [],
            auditors: ['2'],
          },
        },
      },
    }),
  );
  await page.goto('/all-tasks');
  await settle(page);
  await page.getByRole('button', { name: 'Перевести справочники на GraphQL' }).first().click();
  const dialog = page.getByRole('dialog');
  const order: string[] = [];
  page.on('request', (request) => {
    const url = request.url();
    const body = decodeURIComponent(request.postData() || '');
    if (url.includes('/api/bitrix/tasks.task.update') && body.includes('AUDITORS'))
      order.push(`auditors ${body.match(/"AUDITORS":\[[^\]]*\]/)?.[0]}`);
    if (url.includes('/api/bitrix/tasks.task.chat.message.send')) order.push('comment');
  });
  const input = dialog.getByRole('textbox', { name: 'Комментарий' });
  await input.fill('глянь @Мар');
  await dialog.getByRole('button', { name: 'Мария Орлова' }).click();
  await input.press('Shift+Enter');
  await expect.poll(() => order).toEqual(['auditors "AUDITORS":["2","3"]', 'comment']);
});

test('кнопки статуса задачи пропускает прокси', async ({ page }) => {
  // Прокси пускает только методы из белого списка; «Начать», «Отложить» и
  // остальные кнопки статуса туда не попали и отвечали METHOD_NOT_ALLOWED.
  await page.goto('/all-tasks');
  for (const action of ['start', 'pause', 'defer', 'complete', 'renew']) {
    const response = await page.request.post(`/api/bitrix/tasks.task.${action}`, {
      form: { taskId: '101' },
    });
    expect(response.status(), `tasks.task.${action}`).toBe(200);
  }
});

test('новую задачу можно завершить, не начиная', async ({ page }) => {
  // Битрикс сам решает, что доступно: у «Новой» он отдаёт complete, и кнопка должна быть.
  await page.route('**/api/bitrix/tasks.task.get**', (route) =>
    route.fulfill({
      json: {
        result: {
          task: {
            id: '107',
            title: 'Обновить зависимости',
            status: '2',
            action: { start: true, complete: true, defer: true },
          },
        },
      },
    }),
  );
  await page.goto('/all-tasks');
  await settle(page);
  await page.getByRole('button', { name: 'Обновить зависимости' }).first().click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('button', { name: 'Начать' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Завершить', exact: true })).toBeVisible();
});

test('задачу «Ждёт контроля» принимают через approve, а не complete', async ({ page }) => {
  await page.route('**/api/bitrix/tasks.task.get**', (route) =>
    route.fulfill({
      json: {
        result: {
          task: {
            id: '107',
            title: 'Обновить зависимости',
            status: '4',
            action: { approve: true, disapprove: true, complete: true },
          },
        },
      },
    }),
  );
  // Статус приходит из списка, а не из карточки: подменяем его там.
  await page.route('**/api/tasks/all**', async (route) => {
    // Фоновая перезагрузка списка после approve может прийти уже на закрытии
    // страницы: её ответ никто не ждёт, и «disposed» там — не отказ приложения.
    try {
      const response = await route.fetch();
      const body = await response.json();
      for (const task of body.tasks ?? [])
        if (String(task.id ?? task.ID) === '107') task.status = '4';
      await route.fulfill({ json: body });
    } catch {
      await route.fallback().catch(() => {});
    }
  });
  const called: string[] = [];
  page.on('request', (request) => {
    const match = /tasks\.task\.(approve|disapprove|complete)/.exec(request.url());
    if (match) called.push(match[1]);
  });
  await page.goto('/all-tasks');
  await settle(page);
  await page.getByRole('button', { name: 'Обновить зависимости' }).first().click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('button', { name: 'Вернуть на доработку' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Принять' }).click();
  await expect.poll(() => called).toEqual(['approve']);
});

test('сводка прячет проекты без задач, а даты вводятся как ДД.ММ.ГГГГ', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'таблица сводки рисуется на десктопе');
  await page.goto('/projects-summary');
  await settle(page);
  const table = page.getByRole('table');
  await expect(table.getByRole('link', { name: 'Разработка API v2' })).toBeVisible();
  await expect(table.getByRole('link', { name: 'Аналитика' })).toHaveCount(0);
  await page.getByRole('button', { name: /Показать проекты без задач/ }).click();
  await expect(table.getByRole('link', { name: 'Аналитика' })).toBeVisible();

  const from = page.getByLabel('Начальная дата периода');
  await from.fill('15032026');
  await expect(from).toHaveValue('15.03.2026');
  await from.fill('31022026');
  await from.blur();
  // Несуществующая дата не принимается: поле возвращается к последней верной.
  await expect(from).toHaveValue('15.03.2026');
});

test('задачу можно удалить из карточки после подтверждения', async ({ page }) => {
  await page.route('**/api/bitrix/tasks.task.get**', (route) =>
    route.fulfill({
      json: {
        result: {
          task: {
            id: '107',
            title: 'Обновить зависимости',
            status: '2',
            action: { remove: true },
          },
        },
      },
    }),
  );
  const deleted: string[] = [];
  await page.route('**/api/bitrix/tasks.task.delete**', (route) => {
    deleted.push(route.request().postData() ?? '');
    return route.fulfill({ json: { result: true } });
  });
  await page.goto('/all-tasks');
  await settle(page);
  await page.getByRole('button', { name: 'Обновить зависимости' }).first().click();
  const dialog = page.getByRole('dialog', { name: /Обновить зависимости/ });
  await dialog.getByRole('button', { name: 'Действия с задачей' }).click();
  await page.getByRole('menuitem', { name: 'Удалить задачу' }).click();
  // Отмена ничего не удаляет.
  await page.getByRole('alertdialog').getByRole('button', { name: 'Отмена' }).click();
  expect(deleted).toEqual([]);
  await dialog.getByRole('button', { name: 'Действия с задачей' }).click();
  await page.getByRole('menuitem', { name: 'Удалить задачу' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Удалить' }).click();
  await expect.poll(() => deleted.length).toBe(1);
  expect(deleted[0]).toContain('taskId=107');
  await expect(page.getByRole('dialog', { name: /Обновить зависимости/ })).toHaveCount(0);
});

test('перенос в другой проект не закрывает карточку', async ({ page }) => {
  await page.goto('/all-tasks');
  await settle(page);
  await page.getByRole('button', { name: 'Перевести справочники на GraphQL' }).first().click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  // Поле искать внутри карточки: в строках таблицы тоже есть свои выпадающие списки
  // проекта. Открытый список один на странице, его пункт уже однозначен.
  await dialog.getByRole('combobox', { name: 'Проект', exact: true }).click();
  await page
    .getByRole('listbox')
    .getByRole('option', { name: 'Маркетинг Q4', exact: true })
    .click();
  // Раньше тут карточка закрывалась и открывалась доска нового проекта.
  await expect(page.getByText('Задача перенесена в «Маркетинг Q4»')).toBeVisible();
  await expect(dialog).toContainText('Перевести справочники на GraphQL');
  await expect(page).toHaveURL(/\/all-tasks/);
});

test(
  'фильтр по исполнителю сузает список и ставит чип',
  { tag: '@mobile' },
  async ({ page }, testInfo) => {
    // Иначе в снимок попадает раскладка, сохранённая чужими тестами этого же потока.
    await page.route('**/api/task-grid-preferences**', (route) =>
      route.fulfill({ json: { preference: null } }),
    );
    await page.goto('/all-tasks');
    await settle(page);
    // Панель фильтров: кнопка «Фильтры» открывает её, дальше — «Фильтр» со
    // списком полей и значения с галочками. В наборе @monos/ui меню состоит
    // из данных, поэтому полей и значений два шага, а не вложенное подменю.
    await page
      .getByRole('button', { name: /Фильтры/ })
      .first()
      .click();
    await settle(page);
    // Задачам исполнителя теперь дефолтом скрывают закрытые: снимаем чип
    // «Скрыть закрытые» прямо в панели, иначе список у Марии пустой.
    await page.getByRole('button', { name: /Убрать фильтр «Скрыть закрытые»/ }).click();
    await settle(page);
    const filterPanel = page.getByRole('dialog');
    if (testInfo.project.name === 'mobile') {
      // В шторке поля списком, выбор значений — второй уровень той же шторки.
      await filterPanel.getByRole('button', { name: /^Исполнитель/ }).click();
      await filterPanel.getByRole('checkbox', { name: 'Мария Орлова' }).check();
      await filterPanel.getByRole('button', { name: 'Готово' }).click();
    } else {
      await page.getByRole('button', { name: 'Фильтр', exact: true }).click();
      // Поля фильтра живут в поповере: без области поиска под кнопку «Исполнитель»
      // попадает ещё и заголовок таблицы с сортировкой.
      await filterPanel.getByRole('button', { name: 'Исполнитель', exact: true }).click();
      await filterPanel.getByRole('checkbox', { name: 'Мария Орлова' }).check();
      await page.keyboard.press('Escape');
    }
    await settle(page);
    // Чип рисуется и в панели над списком, и в ящике фильтров на телефоне, поэтому
    // берём видимый, а не первый подходящий.
    await expect(
      page.getByText('Исполнитель: Мария Орлова').filter({ visible: true }),
    ).toBeVisible();
    await expect(page.getByText('Согласовать лимиты запросов')).toBeVisible();
    await expect(page.getByText('Перевести справочники на GraphQL')).toHaveCount(0);
    // Снимок — сам список с чипом: открытая шторка в кадре плавала от позиции
    // её внутренней прокрутки между локальным и CI-прогонами. На мобильном
    // шторка ещё открыта после «Готово», закрываем её перед снимком.
    await page.keyboard.press('Escape');
    await settle(page, { snapshot: true });
    await expect(page).toHaveScreenshot('filtered-list.png', { mask: [page.locator('time')] });
  },
);

test(
  'задача выпадает из списка после смены исполнителя',
  { tag: '@mobile' },
  async ({ page }, testInfo) => {
    let changed = false;
    await page.route('**/api/tasks/all?*', async (route) => {
      const url = new URL(route.request().url());
      if (changed && url.searchParams.get('assigneeId') === '1') {
        await route.fulfill({ json: { tasks: [], total: 0, nextOffset: null, page: 1 } });
        return;
      }
      await route.continue();
    });
    await page.goto('/all-tasks');
    await settle(page);
    await page
      .getByRole('button', { name: /Фильтры/ })
      .first()
      .click();
    const filterPanel = page.getByRole('dialog');
    if (testInfo.project.name === 'mobile') {
      await filterPanel.getByRole('button', { name: /^Исполнитель/ }).click();
      await filterPanel.getByRole('checkbox', { name: 'Анна Кузнецова' }).check();
      await filterPanel.getByRole('button', { name: 'Готово' }).click();
      await page.keyboard.press('Escape');
    } else {
      await page.getByRole('button', { name: 'Фильтр', exact: true }).click();
      await filterPanel.getByRole('button', { name: 'Исполнитель', exact: true }).click();
      await filterPanel.getByRole('checkbox', { name: 'Анна Кузнецова' }).check();
      await page.keyboard.press('Escape');
      await page.keyboard.press('Escape');
    }
    await settle(page);

    const taskButton = page
      .getByRole('button', { name: 'Перевести справочники на GraphQL' })
      .first();
    await expect(taskButton).toBeVisible();
    await taskButton.click();
    const dialog = page.getByRole('dialog', { name: /Перевести справочники на GraphQL/ });
    await dialog.getByRole('button', { name: 'Изменить: Исполнитель' }).click();
    await dialog.getByRole('combobox', { name: 'Исполнитель', exact: true }).click();
    await page
      .getByRole('listbox')
      .getByRole('option', { name: 'Мария Орлова', exact: true })
      .click();
    changed = true;

    await expect(taskButton).toHaveCount(0);
    await expect(dialog).toBeVisible();
  },
);

test('пустой результат предлагает сбросить фильтры', { tag: '@mobile' }, async ({ page }) => {
  await page.goto('/all-tasks');
  await settle(page);
  // На телефоне поле прячется за лупой.
  const lens = page.getByRole('button', { name: 'Поиск', exact: true });
  if (await lens.isVisible()) await lens.click();
  await page.getByPlaceholder('Поиск задач…').fill('такого-текста-нет-нигде');
  await settle(page, { snapshot: true });
  await expect(page.getByRole('heading', { name: 'Нет задач' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Сбросить фильтры/ })).toBeVisible();
  await expect(page).toHaveScreenshot('empty-state.png');
});

test('диалог создания задачи заполнен и готов к отправке', { tag: '@mobile' }, async ({ page }) => {
  await page.goto('/my-tasks');
  await settle(page, { snapshot: true });
  await page.getByRole('button', { name: 'Новая задача' }).first().click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await dialog.getByLabel('Название', { exact: true }).fill('Черновик из теста');
  await expect(page).toHaveScreenshot('create-dialog.png');
  await page.keyboard.press('Escape');
});

test('тёмная тема рисует список целиком', { tag: '@mobile' }, async ({ page }) => {
  await page.goto('/all-tasks');
  await settle(page, { snapshot: true });
  // Палитра и режим в наборе @monos/ui живут атрибутами на <html>:
  // data-theme — палитра, data-mode — светлое или тёмное.
  await page.evaluate(() => {
    localStorage.setItem('bitrix-flow-theme', 'gruvbox:dark');
    document.documentElement.setAttribute('data-theme', 'gruvbox');
    document.documentElement.setAttribute('data-mode', 'dark');
  });
  await page.waitForTimeout(400);
  await expect(page).toHaveScreenshot('all-tasks-dark.png', { mask: [page.locator('time')] });
});

test('доска проекта раскладывает задачи по колонкам', { tag: '@mobile' }, async ({ page }) => {
  await page.goto('/projects/10');
  await settle(page, { snapshot: true });
  await expect(page.getByRole('heading', { name: 'Разработка API v2', level: 1 })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Бэклог', level: 2 })).toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'Перевести справочники на GraphQL', level: 3 }),
  ).toBeVisible();
  // Планируем размером: старая оценка «План 8 ч» на карточке больше не показывается.
  await expect(page.getByText(/^План \d/)).toHaveCount(0);
  await expect(page).toHaveScreenshot('board.png', { mask: [page.locator('time')] });
});

test(
  'телефон: колонки доски проекта едут вбок свайпом',
  { tag: '@mobile' },
  async ({ page }, testInfo) => {
    test.skip(
      testInfo.project.name !== 'mobile',
      'на десктопе доска едет колесом, это проверяет отдельный тест',
    );
    await page.goto('/projects/10');
    await settle(page);
    await expect(page.getByRole('heading', { name: 'Бэклог', level: 2 })).toBeVisible();
    const board = page
      .locator('[data-stage]')
      .first()
      .locator('xpath=ancestor::*[contains(@class,"overflow-x-auto")][1]');
    expect(await board.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
    expect(await board.evaluate((el) => el.scrollLeft)).toBe(0);

    // Свайп начинаем на карточке: именно с неё рука трогает доску на телефоне.
    const card = page.locator('[data-task-id]').first();
    const cardBox = await card.boundingBox();
    expect(cardBox).toBeTruthy();
    const startX = cardBox!.x + cardBox!.width - 40;
    const startY = cardBox!.y + cardBox!.height / 2;
    const session = await page.context().newCDPSession(page);
    await session.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x: startX, y: startY, id: 1 }],
    });
    for (let i = 1; i <= 12; i++) {
      await session.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x: startX - (240 * i) / 12, y: startY, id: 1 }],
      });
      await page.waitForTimeout(25);
    }
    await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await session.detach().catch(() => {});
    await page.waitForTimeout(600);
    expect(await board.evaluate((el) => el.scrollLeft)).toBeGreaterThan(50);
    await expect(page.getByRole('heading', { name: 'В работе', level: 2 })).toBeVisible();
  },
);

test('доска: карточка открывается панелью и листается j/k', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop');
  await page.goto('/projects/10');
  await settle(page);
  const cards = page.locator('[data-task-id]');
  await expect(cards.first()).toBeVisible();
  const firstId = await cards.nth(0).getAttribute('data-task-id');
  const secondId = await cards.nth(1).getAttribute('data-task-id');
  const firstTitle = await cards.nth(0).locator('h3').innerText();
  await cards
    .nth(0)
    .getByRole('button', { name: `Открыть задачу ${firstTitle}` })
    .click();
  const panel = page.getByRole('dialog', { name: firstTitle });
  await expect(panel).toHaveAttribute('aria-modal', 'false');
  await expect(page).toHaveURL(new RegExp(`task=${firstId}`));
  await page.keyboard.press('j');
  await expect(page).toHaveURL(new RegExp(`task=${secondId}`));
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: firstTitle })).toHaveCount(0);
});

test('доска: быстрое редактирование сохраняет название без открытия карточки', async ({ page }) => {
  const updates: Array<Record<string, unknown>> = [];
  await page.route('**/api/bitrix/tasks.task.update**', async (route) => {
    const fields = new URLSearchParams(route.request().postData() || '').get('fields');
    if (fields) updates.push(JSON.parse(fields));
    await route.fulfill({ json: { result: { task: { id: '101' } } } });
  });
  await page.goto('/projects/10');
  await settle(page);
  const card = page.locator('[data-task-id]').first();
  const taskId = await card.getAttribute('data-task-id');
  const title = await card.locator('h3').innerText();
  await card.getByRole('button', { name: `Быстро изменить задачу ${title}` }).click();
  await card.getByRole('button', { name: 'Название', exact: true }).click();
  const input = card.getByRole('textbox', { name: `Название задачи ${taskId}` });
  await input.fill('Новое название задачи');
  await input.press('Enter');
  await expect.poll(() => updates.length).toBe(1);
  expect(updates[0].TITLE).toBe('Новое название задачи');
  await expect(page).not.toHaveURL(/task=/);
});

test('фаза, сменённая в карточке, сразу переносит задачу на доске', async ({ page }) => {
  await page.route('**/api/bitrix/tasks.task.get**', (route) =>
    route.fulfill({
      json: {
        result: {
          task: {
            id: '101',
            title: 'Перевести справочники на GraphQL',
            status: '2',
            groupId: '10',
            stageId: '100',
            action: { start: true, complete: true },
          },
        },
      },
    }),
  );
  await page.goto('/projects/10');
  await settle(page);
  const title = 'Перевести справочники на GraphQL';
  // Клик по карточке это кнопка-оверлей «Открыть задачу»: заголовок h3 лежит
  // под ней, и клик по «heading» перехватывается кнопкой.
  await page
    .getByRole('button', { name: `Открыть задачу ${title}` })
    .or(page.getByRole('heading', { name: title, level: 3 }))
    .first()
    .click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await choose(page, dialog.getByRole('combobox', { name: 'Фаза задачи' }), '102');
  const target = 'На ревью';
  await page.keyboard.press('Escape');
  // Колонка по data-stage: хрупкий предок [.//h3] вылезал из опустевшей
  // колонки (закрытые скрыты) на уровень всей доски.
  const columnFor = (name: string, level?: 2 | 3) =>
    page.locator('[data-stage]').filter({ has: page.getByRole('heading', { name, level }) });
  const column = columnFor(target, 2);
  await expect(column.getByRole('heading', { name: title, level: 3 })).toBeVisible();
  // Только колонка, а не вся доска: у опустевшего «Бэклога» (закрытые
  // скрыты) предок по h3 вылезал на уровень контейнера.
  const backlog = page
    .locator('[data-stage]')
    .filter({ has: page.getByRole('heading', { name: 'Бэклог', level: 2 }) });
  await expect(backlog.getByRole('heading', { name: title, level: 3 })).toHaveCount(0);
});

test('перетаскивание на доске переносит задачу в другую колонку', async ({ page }) => {
  await page.route('**/api/bitrix/tasks.task.get**', (route) =>
    route.fulfill({
      json: {
        result: {
          task: {
            id: '101',
            title: 'Перевести справочники на GraphQL',
            status: '2',
            groupId: '10',
            stageId: '100',
            action: { start: true, complete: true },
          },
        },
      },
    }),
  );
  await page.goto('/projects/10');
  await settle(page);
  const title = 'Перевести справочники на GraphQL';
  const card = page
    .getByRole('heading', { name: title, level: 3 })
    .locator('xpath=ancestor::*[@draggable="true"][1]');
  const target = 'На ревью';
  // Колонка по data-stage: хрупкий предок [.//h3] вылезал из опустевшей
  // колонки (закрытые скрыты) на уровень всей доски, и бросок попадал в центр
  // доски, то есть в ту колонку, что оказалась посередине.
  const columnFor = (name: string, level?: 2 | 3) =>
    page.locator('[data-stage]').filter({ has: page.getByRole('heading', { name, level }) });
  const column = columnFor(target, 2);
  await card.dragTo(column);
  await expect(column.getByRole('heading', { name: title, level: 3 })).toBeVisible();
  // Только колонка, а не вся доска: у опустевшего «Бэклога» (закрытые
  // скрыты) предок по h3 вылезал на уровень контейнера.
  const backlog = page
    .locator('[data-stage]')
    .filter({ has: page.getByRole('heading', { name: 'Бэклог', level: 2 }) });
  await expect(backlog.getByRole('heading', { name: title, level: 3 })).toHaveCount(0);
});

test('кнопка переноса на карточке доски переносит задачу в другую колонку', async ({ page }) => {
  await page.route('**/api/bitrix/tasks.task.get**', (route) =>
    route.fulfill({
      json: {
        result: {
          task: {
            id: '101',
            title: 'Перевести справочники на GraphQL',
            status: '2',
            groupId: '10',
            stageId: '100',
            action: { start: true, complete: true },
          },
        },
      },
    }),
  );
  await page.goto('/projects/10');
  await settle(page);
  const title = 'Перевести справочники на GraphQL';
  const target = 'На ревью';
  await page.getByRole('button', { name: `Переместить задачу ${title}` }).click();
  await page.getByRole('menuitem', { name: target }).click();
  // Колонка по data-stage: хрупкий предок [.//h3] вылезал из опустевшей
  // колонки (закрытые скрыты) на уровень всей доски.
  const columnFor = (name: string, level?: 2 | 3) =>
    page.locator('[data-stage]').filter({ has: page.getByRole('heading', { name, level }) });
  const column = columnFor(target, 2);
  await expect(column.getByRole('heading', { name: title, level: 3 })).toBeVisible();
  // Только колонка, а не вся доска: у опустевшего «Бэклога» (закрытые
  // скрыты) предок по h3 вылезал на уровень контейнера.
  const backlog = page
    .locator('[data-stage]')
    .filter({ has: page.getByRole('heading', { name: 'Бэклог', level: 2 }) });
  await expect(backlog.getByRole('heading', { name: title, level: 3 })).toHaveCount(0);
});

test(
  'мессенджер: диалоги делятся по вкладкам, сообщение уходит',
  { tag: '@mobile' },
  async ({ page }) => {
    await page.goto('/messenger');
    const list = page.getByRole('region', { name: 'Диалоги' });
    await expect(list.getByRole('button', { name: /Дмитрий Соколов/ })).toBeVisible();
    await expect(list.getByRole('button', { name: /Разработка API v2/ })).toBeVisible();

    // Вторая страница списка подгружается сама, когда конец списка в окне.
    await expect(list.getByRole('button', { name: /Архивный чат/ })).toBeVisible();

    await list.getByRole('button', { name: 'Группы' }).click();
    await expect(list.getByRole('button', { name: /Дмитрий Соколов/ })).toHaveCount(0);
    await expect(list.getByRole('button', { name: /Разработка API v2/ })).toBeVisible();

    await list.getByRole('button', { name: 'Личные' }).click();
    await list.getByRole('button', { name: /Дмитрий Соколов/ }).click();
    const chat = page.getByRole('region', { name: 'Переписка' });
    await expect(chat).toContainText('Посмотришь ревью?');

    // Страница истории: в мок-диалоге 60 сообщений, первая пачка берёт последние 50.
    await expect(chat.getByText('Сообщение 1', { exact: true })).toHaveCount(0);
    await chat.getByRole('button', { name: 'Показать более ранние' }).click();
    await expect(chat.getByText('Сообщение 1', { exact: true })).toHaveCount(1);
    await expect(chat.getByRole('button', { name: 'Показать более ранние' })).toHaveCount(0);

    const send = page.waitForRequest(
      (request) => request.method() === 'POST' && request.url().includes('/api/messenger/messages'),
    );
    await chat.getByLabel('Сообщение', { exact: true }).fill('Да, смотрю');
    await chat.getByRole('button', { name: 'Отправить' }).click();
    expect((await send).postDataJSON()).toEqual({ dialogId: '2', text: 'Да, смотрю' });
    await expect(chat.getByLabel('Сообщение', { exact: true })).toHaveValue('');
  },
);

test(
  'мессенджер: отправленный текст появляется до ответа сервера',
  { tag: '@mobile' },
  async ({ page }) => {
    const chat = await openDmitry(page);
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route('**/api/messenger/messages', async (route) => {
      if (route.request().method() === 'POST') await gate;
      await route.continue();
    });
    const field = chat.getByLabel('Сообщение', { exact: true });
    await field.fill('Оптимистичное сообщение');
    await chat.getByRole('button', { name: 'Отправить' }).click();
    try {
      await expect(chat.getByText('Оптимистичное сообщение', { exact: true })).toBeVisible();
      await expect(field).toHaveValue('');
    } finally {
      release();
    }
  },
);

test('мессенджер: чужой формат DIALOG_ID не уходит в портал', async ({ page }) => {
  const response = await page.request.get('/api/messenger/messages?dialogId=user2');
  expect(response.status()).toBe(400);
});

// Playwright не видит тело multipart-запроса с файлом (postData пустой), поэтому
// поля формы записываются прямо в fetch страницы.
async function recordUploads(page: import('@playwright/test').Page) {
  await page.addInitScript(() => {
    const store = window as unknown as { __uploads: string[] };
    store.__uploads = [];
    const describe = (body: FormData) =>
      [...body.entries()]
        .map(([key, value]) => `${key}=${value instanceof File ? value.name : value}`)
        .join('&');
    const originalFetch = window.fetch;
    window.fetch = (input, init) => {
      if (init?.body instanceof FormData) store.__uploads.push(describe(init.body));
      return originalFetch(input, init);
    };
    // Файлы уходят через XMLHttpRequest ради хода загрузки.
    const originalSend = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.send = function (body) {
      if (body instanceof FormData) store.__uploads.push(describe(body));
      return originalSend.call(this, body);
    };
  });
  return () =>
    page.evaluate(() => (window as unknown as { __uploads: string[] }).__uploads.join('\n'));
}

async function openDmitry(page: import('@playwright/test').Page) {
  await page.goto('/messenger');
  // Приложение возвращает в последний открытый диалог, а на телефоне список за ним прячется.
  // Ждём, что появится раньше: строка в списке или кнопка «назад» уже открытого диалога.
  const back = page.getByRole('button', { name: 'К списку диалогов' });
  const row = page
    .getByRole('region', { name: 'Диалоги' })
    .getByRole('button', { name: /Дмитрий Соколов/ });
  await expect(row.or(back)).toBeVisible();
  if (await back.isVisible()) await back.click();
  await row.click();
  const chat = page.getByRole('region', { name: 'Переписка' });
  await expect(chat).toContainText('Посмотришь ревью?');
  return chat;
}

test(
  'телефон: клавиатура не перекрывает композер и прячет нижнюю навигацию',
  { tag: '@mobile' },
  async ({ page }) => {
    // Узкий вьюпорт до загрузки: иначе на десктопном проекте мобильная навигация скрыта по брейкпоинту.
    await page.setViewportSize({ width: 412, height: 915 });
    await page.goto('/messenger');
    // Мета обещает Android Chrome сжимать layout viewport при открытой клавиатуре:
    // dvh-раскладка тогда ужимается вместе с видимой зоной, а не прячется под клавиатуру.
    await expect(page.locator('meta[name="viewport"]')).toHaveAttribute(
      'content',
      /interactive-widget=resizes-content/,
    );
    const chat = await openDmitry(page);
    const composer = chat.getByRole('textbox', { name: 'Сообщение' });
    await composer.click();
    await composer.fill('пишу с телефона');
    await expect(page.getByRole('navigation', { name: 'Основная навигация' })).toBeVisible();

    // Симуляция клавиатуры: видимая высота меньше полной.
    await page.setViewportSize({ width: 412, height: 520 });
    await page.waitForTimeout(600);
    await expect(page.getByRole('navigation', { name: 'Основная навигация' })).toBeHidden();
    await expect(composer).toBeVisible();
    const box = await composer.boundingBox();
    expect(box).toBeTruthy();
    expect(box!.y).toBeGreaterThanOrEqual(0);
    expect(box!.y + box!.height).toBeLessThanOrEqual(520);
  },
);

test(
  'телефон: клавиатура не перекрывает ввод на проекте, в задачах, поиске и шаблонах',
  { tag: '@mobile' },
  async ({ page }) => {
    await page.setViewportSize({ width: 412, height: 915 });
    const nav = page.getByRole('navigation', { name: 'Основная навигация' });
    const shrink = async () => {
      await page.setViewportSize({ width: 412, height: 520 });
      await page.waitForTimeout(600);
    };
    const restore = async () => {
      await page.setViewportSize({ width: 412, height: 915 });
      await page.waitForTimeout(300);
    };
    const expectInViewport = async (locator: Locator, label: string) => {
      await expect(locator).toBeVisible();
      const box = await locator.boundingBox();
      expect(box, label).toBeTruthy();
      // Субпиксель от анимации въезда шторки: -0.5px это верх экрана, не уезд за край.
      expect(box!.y, label).toBeGreaterThanOrEqual(-1);
      expect(box!.y + box!.height, label).toBeLessThanOrEqual(520);
    };

    // Проект: поиск по доске и создание задачи через мобильный плюс.
    await page.goto('/projects/10');
    await expect(page.getByRole('heading', { name: 'Разработка API v2', level: 1 })).toBeVisible();
    const boardSearch = page.getByPlaceholder('Поиск задач…');
    await boardSearch.click();
    await shrink();
    await expect(nav).toBeHidden();
    await expectInViewport(boardSearch, 'поиск по доске');
    await restore();
    await page.getByRole('button', { name: 'Новая задача' }).click();
    const createTitle = page.getByPlaceholder('Что нужно сделать');
    await expect(createTitle).toBeVisible();
    await createTitle.click();
    await shrink();
    await expect(nav).toBeHidden();
    await expectInViewport(createTitle, 'создание задачи');
    await page.keyboard.press('Escape');
    await restore();

    // Карточка задачи: правка названия в окне.
    await page.goto('/projects/10?task=101');
    const dialog = page.getByRole('dialog', { name: 'Перевести справочники на GraphQL' });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Изменить название' }).click();
    const taskTitle = dialog.getByRole('textbox', { name: 'Название задачи' });
    await taskTitle.click();
    await shrink();
    await expect(nav).toBeHidden();
    await expectInViewport(taskTitle, 'название задачи');
    await page.keyboard.press('Escape');
    await restore();

    // Поиск по порталу.
    await page.goto('/search');
    const portalSearch = page.getByPlaceholder('Поиск задач по названию…');
    await expect(portalSearch).toBeVisible();
    await portalSearch.click();
    await shrink();
    await expect(nav).toBeHidden();
    await expectInViewport(portalSearch, 'поиск по порталу');
    await restore();

    // Шаблоны: форма создания.
    await page.goto('/templates');
    await page.getByRole('button', { name: 'Новый шаблон' }).click();
    const templateName = page.getByRole('dialog').getByRole('textbox', { name: 'Название' });
    await expect(templateName).toBeVisible();
    await templateName.click();
    await shrink();
    await expect(nav).toBeHidden();
    await expectInViewport(templateName, 'шаблон');
  },
);

test('язык интерфейса без cookie берётся из системной локали браузера', async ({
  browser,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'проверка не зависит от вьюпорта');
  const english = await browser.newContext({ locale: 'en-US' });
  const englishPage = await english.newPage();
  await englishPage.goto('/login');
  await expect(englishPage.getByText('Sign in with Bitrix')).toBeVisible({ timeout: 10_000 });
  await expect(englishPage.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
  expect(await englishPage.evaluate(() => document.documentElement.lang)).toBe('en');
  await english.close();

  const russian = await browser.newContext({ locale: 'ru-RU' });
  const russianPage = await russian.newPage();
  await russianPage.goto('/login');
  await expect(russianPage.getByText('Войти через Битрикс')).toBeVisible({ timeout: 10_000 });
  expect(await russianPage.evaluate(() => document.documentElement.lang)).toBe('ru');
  await russian.close();
});

test(
  'мои задачи: на телефоне статус и переименование доступны в карточке',
  { tag: '@mobile' },
  async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'mobile');
    await page.goto('/my-tasks');
    const card = page.locator('article[data-task-id]').first();
    await expect(card).toBeVisible();
    const taskId = await card.getAttribute('data-task-id');
    // В самой строке кнопок правки нет: они перегружали список.
    await expect(card.getByRole('button')).toHaveCount(1);
    await card.getByRole('button').click();
    await expect(page).toHaveURL(new RegExp(`task=${taskId}`));
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('group', { name: 'Статус задачи' })).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Изменить название' })).toBeVisible();
  },
);

test('уведомления группируют изменения задачи и фильтруют шум', async ({ page }) => {
  await page.route('**/api/notifications**', (route) =>
    route.fulfill({
      json: {
        total: 4,
        unread: 4,
        notifications: [
          {
            id: '3',
            type: 'task_updated',
            taskId: '1',
            title: 'Изменение задачи',
            message: 'Третье',
            createdAt: '2026-12-07T10:04:00.000Z',
          },
          {
            id: '2',
            type: 'task_updated',
            taskId: '1',
            title: 'Изменение задачи',
            message: 'Второе',
            createdAt: '2026-12-07T10:03:00.000Z',
          },
          {
            id: '1',
            type: 'task_updated',
            taskId: '1',
            title: 'Изменение задачи',
            message: 'Первое',
            createdAt: '2026-12-07T10:02:00.000Z',
          },
          {
            id: '4',
            type: 'comment_added',
            taskId: '2',
            title: 'Комментарий',
            message: 'Перенос: Бэклог → Неделя',
            createdAt: '2026-12-07T10:05:00.000Z',
          },
        ],
      },
    }),
  );
  await page.goto('/my-tasks');
  await page.getByRole('button', { name: /^Уведомления/ }).click();
  await expect(page.getByText('3 изменений')).toBeVisible();
  await page.getByRole('checkbox', { name: 'Только важные' }).check();
  await expect(page.getByText('Перенос: Бэклог → Неделя')).toHaveCount(0);
});

test('сохранённые виды доступны одной кнопкой и удаляются', async ({ page }) => {
  let deletes = 0;
  await page.route('**/api/task-grid-preferences**', (route) =>
    route.fulfill({ json: { preference: null } }),
  );
  await page.route('**/api/task-views**', async (route) => {
    if (route.request().method() === 'DELETE') {
      deletes += 1;
      await route.fulfill({ status: 204 });
      return;
    }
    await route.fulfill({
      json: {
        views: [
          {
            id: 'view-1',
            name: 'Мои просрочки',
            config: {
              filters: { status: 'overdue' },
              groupBy: 'none',
              sorts: [],
              visibleColumns: ['title', 'project'],
            },
          },
        ],
      },
    });
  });
  await page.goto('/all-tasks');
  const view = page.getByRole('button', { name: 'Мои просрочки', exact: true });
  await expect(view).toBeVisible();
  await view.click();
  await expect(view).toHaveAttribute('aria-pressed', 'true');

  await page.getByRole('button', { name: /^Вид:/ }).click();
  await page.getByRole('menuitem', { name: 'Удалить текущий вид' }).click();
  const confirmation = page.getByRole('alertdialog');
  await confirmation.getByRole('button', { name: 'Удалить', exact: true }).click();
  await expect.poll(() => deletes).toBe(1);
  await expect(page.getByRole('button', { name: 'Мои просрочки' })).toHaveCount(0);
});

test('карточка: добавленный пункт чек-листа можно отменить', async ({ page }) => {
  await page.route('**/api/bitrix/task.checklistitem.getlist**', (route) =>
    route.fulfill({
      json: { result: [{ ID: '500', TITLE: 'Список', PARENT_ID: '0', IS_COMPLETE: 'N' }] },
    }),
  );
  await page.route('**/api/bitrix/task.checklistitem.add**', (route) =>
    route.fulfill({ json: { result: 501 } }),
  );
  let deletes = 0;
  await page.route('**/api/bitrix/task.checklistitem.delete**', (route) => {
    deletes += 1;
    return route.fulfill({ json: { result: true } });
  });
  await page.goto('/all-tasks');
  await settle(page);
  const title = 'Перевести справочники на GraphQL';
  await page.getByRole('button', { name: title, exact: true }).first().click();
  const dialog = page.getByRole('dialog', { name: title });
  const input = dialog.getByRole('textbox', { name: 'Добавить пункт чек-листа' }).first();
  await input.fill('Временный пункт');
  await input.press('Enter');
  await expect(dialog.getByText('Временный пункт')).toBeVisible();
  await expect(page.getByText('Пункт чек-листа добавлен')).toBeVisible();
  await page.getByRole('button', { name: 'Отменить' }).click();
  await expect.poll(() => deletes).toBe(1);
  await expect(dialog.getByText('Временный пункт')).toHaveCount(0);
});

test('карточка: записанное время можно отменить', async ({ page }) => {
  await page.route('**/api/bitrix/task.elapseditem.add**', (route) =>
    route.fulfill({ json: { result: 777 } }),
  );
  await page.route('**/api/bitrix/task.elapseditem.delete**', (route) =>
    route.fulfill({ json: { result: true } }),
  );
  await page.goto('/all-tasks');
  await settle(page);
  const title = 'Перевести справочники на GraphQL';
  await page.getByRole('button', { name: title, exact: true }).first().click();
  const dialog = page.getByRole('dialog', { name: title });
  await dialog.getByRole('button', { name: 'Время', exact: true }).click();
  await dialog.getByRole('spinbutton', { name: 'Часы (ч)' }).fill('1.5');
  await dialog.getByRole('textbox', { name: 'Что вы сделали?' }).fill('Временная запись');
  await dialog.getByRole('button', { name: 'Записать время' }).click();
  await expect(dialog.getByText('Временная запись')).toBeVisible();
  await expect(page.getByText('Время записано')).toBeVisible();
  await page.getByRole('button', { name: 'Отменить' }).click();
  await expect(dialog.getByText('Временная запись')).toHaveCount(0);
});

test('карточка: сохранённое название можно отменить', async ({ page }) => {
  await page.goto('/all-tasks');
  await settle(page);
  const title = 'Перевести справочники на GraphQL';
  await page.getByRole('button', { name: title, exact: true }).first().click();
  const dialog = page.getByRole('dialog', { name: title });
  await dialog.getByRole('button', { name: 'Изменить название' }).click();
  const input = dialog.getByRole('textbox', { name: 'Название задачи' });
  await input.fill('Временное название');
  await input.press('Enter');
  await expect(page.getByText('Изменение сохранено')).toBeVisible();
  await page.getByRole('button', { name: 'Отменить' }).click();
  await expect(page.getByRole('dialog', { name: title })).toBeVisible();
});

test('карточка задачи открывается панелью и листается j/k без мыши', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'панель с клавиатурой нужна на десктопе');
  await page.goto('/all-tasks');
  const rows = page.locator('tbody tr[data-task-id]');
  await expect(rows.first()).toBeVisible();
  const firstId = await rows.nth(0).getAttribute('data-task-id');
  const secondId = await rows.nth(1).getAttribute('data-task-id');
  const firstTitle = (await rows.nth(0).locator('button[title]').first().getAttribute('title'))!;
  const secondTitle = (await rows.nth(1).locator('button[title]').first().getAttribute('title'))!;
  await rows.nth(0).getByRole('button', { name: firstTitle, exact: true }).click();
  const panel = page.getByRole('dialog', { name: firstTitle });
  await expect(panel).toBeVisible();
  await expect(panel).toHaveAttribute('aria-modal', 'false');
  await expect(page).toHaveURL(new RegExp(`task=${firstId}`));

  await page.keyboard.press('j');
  await expect(page.getByRole('dialog', { name: secondTitle })).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`task=${secondId}`));
  await page.keyboard.press('k');
  await expect(page.getByRole('dialog', { name: firstTitle })).toBeVisible();

  const comment = page.getByRole('textbox', { name: 'Комментарий' });
  await comment.fill('j');
  await expect(page).toHaveURL(new RegExp(`task=${firstId}`));
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: firstTitle })).toHaveCount(0);
  await expect(page).not.toHaveURL(/task=/);
});

test('командная палитра открывается с клавиатуры и ведёт к действиям', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'на телефоне нет физической клавиатуры');
  await page.goto('/my-tasks');
  await expect(page.getByRole('heading', { name: 'Мои задачи' })).toBeVisible();
  await settle(page);
  await page.keyboard.press('Control+k');
  const input = page.getByRole('combobox', { name: 'Поиск команд и задач' });
  await expect(input).toBeVisible();
  await input.fill('Спринты');
  await expect(page.getByRole('option', { name: 'Спринты' })).toBeVisible();
  await input.press('Enter');
  await expect(page).toHaveURL(/\/sprints/);

  await page.keyboard.press('Control+k');
  await page.getByRole('combobox', { name: 'Поиск команд и задач' }).fill('Создать задачу');
  await page.getByRole('option', { name: /Создать задачу/ }).click();
  await expect(page.getByRole('dialog', { name: 'Новая задача' })).toBeVisible();
});

test('вложенный список закрывается по Escape раньше модалки и возвращает фокус', async ({
  page,
}) => {
  await page.goto('/all-tasks');
  const trigger = page.getByRole('button', { name: 'Новая задача' });
  await trigger.click();
  const dialog = page.getByRole('dialog', { name: 'Новая задача' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('combobox', { name: 'Проект' }).click();
  await expect(page.getByRole('listbox')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('listbox')).toHaveCount(0);
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
});

test.describe('touch targets', () => {
  test.use({ hasTouch: true, viewport: { width: 1024, height: 768 } });

  test('на широком тач-экране кнопка остаётся 44px', async ({ page }) => {
    await page.goto('/all-tasks');
    const button = page.getByRole('button', { name: 'Новая задача' });
    const box = await button.boundingBox();
    expect(box?.height).toBeGreaterThanOrEqual(44);
  });
});

test('busy-кнопка входа сохраняет фокус и не становится disabled', async ({ page }) => {
  let release = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/api/auth/login', async (route) => {
    await gate;
    await route.fulfill({ json: { ok: true, next: '/' } });
  });
  await page.goto('/login');
  await page.getByLabel(/логин/i).fill('tester');
  await page.getByLabel(/пароль/i).fill('tester-password');
  const submit = page.locator('button[type="submit"]');
  await submit.click();
  try {
    await expect(submit).toHaveAttribute('aria-busy', 'true');
    expect(await submit.evaluate((element: HTMLButtonElement) => element.disabled)).toBe(false);
    await expect(submit).toBeFocused();
  } finally {
    release();
  }
});

test('прогресс: reduced motion сохраняет фактическую ширину', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  const bar = page.getByRole('progressbar').first();
  await expect(bar).toBeVisible();
  const value = Number(await bar.getAttribute('aria-valuenow'));
  const ratio = await bar.evaluate((element) => {
    const fill = element.querySelector('.ui-progress-fill');
    return fill ? fill.getBoundingClientRect().width / element.getBoundingClientRect().width : 1;
  });
  expect(ratio).toBeCloseTo(value / 100, 2);
});

test('мессенджер: длинный код не расширяет переписку за экран', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.route('**/api/messenger/messages?dialogId=2*', (route) =>
    route.fulfill({
      json: {
        messages: [
          {
            id: 1,
            authorId: 2,
            text: '```\n' + 'x'.repeat(1000) + '\n```',
            date: '2026-12-01T12:00:00Z',
            edited: false,
            likes: [],
            files: [],
            attach: [],
          },
        ],
        people: { '2': { id: 2, name: 'Дмитрий Соколов' } },
        hasOlder: false,
      },
    }),
  );
  await page.goto('/messenger');
  await page
    .getByRole('region', { name: 'Диалоги' })
    .getByRole('button', { name: /Дмитрий Соколов/ })
    .click();
  const chat = page.getByRole('region', { name: 'Переписка' });
  await expect(chat.locator('pre')).toBeVisible();
  const size = await page.evaluate(() => {
    const list = document.querySelector('[aria-label="Диалоги"]')!;
    const chat = document.querySelector('[aria-label="Переписка"]')!;
    const grid = list.parentElement!;
    return {
      viewport: window.innerWidth,
      page: document.documentElement.scrollWidth,
      chatRight: chat.getBoundingClientRect().right,
      gridRight: grid.getBoundingClientRect().right,
    };
  });
  expect(size.page).toBeLessThanOrEqual(size.viewport);
  expect(size.chatRight).toBeLessThanOrEqual(size.gridRight + 1);
});

test('мессенджер: Markdown и теги Битрикса, файлы, карточки и прочитанность', async ({ page }) => {
  const chat = await openDmitry(page);

  // Сообщение 58 написано Markdown, 56 смесью тегов Битрикса и Markdown.
  await expect(chat.locator('strong', { hasText: 'Важно' })).toBeVisible();
  await expect(chat.getByRole('link', { name: 'схему' })).toHaveAttribute(
    'href',
    'https://example.com/schema',
  );
  await expect(chat.locator('code', { hasText: 'npm test' })).toBeVisible();
  await expect(chat.locator('strong', { hasText: 'Релиз' })).toBeVisible();
  await expect(chat.locator('blockquote', { hasText: 'цитата из markdown' })).toBeVisible();
  await expect(chat.getByRole('listitem').filter({ hasText: 'второй пункт' })).toBeVisible();

  // Карточка (params.ATTACH) вместо пустого сообщения.
  await expect(chat.getByText('Мониторинг: сервис недоступен')).toBeVisible();
  await expect(chat.getByText('api-1')).toBeVisible();

  // Файлы идут через наш роут, а не ссылкой портала, которая ведёт на вход.
  await expect(chat.getByRole('img', { name: 'схема.png' })).toHaveAttribute(
    'src',
    /\/api\/messenger\/file\?dialogId=2&fileId=501/,
  );
  await expect(chat.locator('audio[aria-label^="Голосовое сообщение"]')).toHaveCount(1);
  await expect(chat.getByText('[Вложение]')).toHaveCount(0);

  // Дмитрий прочитал по 57-е: свои сообщения до него прочитаны, 59-е нет.
  await expect(chat.getByRole('img', { name: 'Прочитано: Дмитрий Соколов' }).first()).toBeVisible();
  await expect(chat.getByRole('img', { name: 'Не прочитано' })).toHaveCount(1);
});

test('мессенджер: поле сообщения растёт с переносами строк', async ({ page }) => {
  const chat = await openDmitry(page);
  const input = chat.getByLabel('Сообщение', { exact: true });
  const empty = (await input.boundingBox())!.height;
  await input.fill('первая');
  await input.press('Shift+Enter');
  await input.pressSequentially('вторая');
  await input.press('Shift+Enter');
  await input.pressSequentially('третья');
  await expect(input).toHaveValue('первая\nвторая\nтретья');
  expect((await input.boundingBox())!.height).toBeGreaterThan(empty * 1.8);
  // Очищенное поле возвращается к одной строке.
  await input.fill('');
  expect((await input.boundingBox())!.height).toBeLessThanOrEqual(empty + 1);
});

test('мессенджер: файл ждёт в очереди и уходит с подписью из поля', async ({ page }) => {
  const uploads = await recordUploads(page);
  const chat = await openDmitry(page);
  await chat.getByLabel('Сообщение', { exact: true }).fill('Вот отчёт');
  await chat
    .getByLabel('Файлы')
    .setInputFiles({ name: 'отчёт.txt', mimeType: 'text/plain', buffer: Buffer.from('данные') });

  // До нажатия «Отправить» ничего не ушло, а файл можно убрать.
  const tray = chat.getByRole('list', { name: 'Прикреплённые файлы' });
  await expect(tray).toContainText('отчёт.txt');
  expect(await uploads()).toBe('');
  await tray.getByRole('button', { name: 'Убрать отчёт.txt' }).click();
  await expect(tray).toHaveCount(0);

  await chat
    .getByLabel('Файлы')
    .setInputFiles({ name: 'отчёт.txt', mimeType: 'text/plain', buffer: Buffer.from('данные') });
  const upload = page.waitForRequest(
    (request) => request.method() === 'POST' && request.url().endsWith('/api/messenger/files'),
  );
  await chat.getByRole('button', { name: 'Отправить' }).click();
  await upload;
  const body = await uploads();
  expect(body).toContain('file=отчёт.txt');
  expect(body).toContain('message=Вот отчёт');
  await expect(chat.getByLabel('Сообщение', { exact: true })).toHaveValue('');
  await expect(tray).toHaveCount(0);
  await expect(chat.getByRole('alert')).toHaveCount(0);
});

test('мессенджер: перетащенные в окно файлы попадают в очередь, отправка показывает ход', async ({
  page,
}) => {
  await page.route('**/api/messenger/files', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1200));
    await route.fulfill({ json: { id: 1 } });
  });
  const chat = await openDmitry(page);
  const dataTransfer = await page.evaluateHandle(() => {
    const transfer = new DataTransfer();
    transfer.items.add(new File(['x'], 'схема.pdf', { type: 'application/pdf' }));
    return transfer;
  });
  await chat.locator('div.relative.flex').first().dispatchEvent('dragenter', { dataTransfer });
  await expect(chat.getByText('Отпустите файлы, чтобы прикрепить')).toBeVisible();
  await chat.locator('div.relative.flex').first().dispatchEvent('drop', { dataTransfer });
  await expect(chat.getByRole('list', { name: 'Прикреплённые файлы' })).toContainText('схема.pdf');

  await chat.getByRole('button', { name: 'Отправить' }).click();
  await expect(chat.getByRole('progressbar', { name: 'Отправка файла' })).toBeVisible();
  await expect(chat.getByRole('progressbar')).toHaveCount(0);
  await expect(chat.getByRole('list', { name: 'Прикреплённые файлы' })).toHaveCount(0);
});

test('мессенджер: слишком большой файл не уходит', async ({ page }) => {
  const chat = await openDmitry(page);
  let called = false;
  page.on('request', (request) => {
    if (request.url().endsWith('/api/messenger/files')) called = true;
  });
  // Файл собирается в самой странице: setInputFiles гонит 21 МБ через протокол браузера,
  // и на нагруженной машине тест падал по таймауту, не дойдя до проверки.
  await chat.getByLabel('Файлы').evaluate((input: HTMLInputElement) => {
    const files = new DataTransfer();
    files.items.add(new File([new Uint8Array(21 * 1024 * 1024)], 'big.bin'));
    input.files = files.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await expect(chat.getByRole('alert')).toContainText('больше');
  expect(called).toBe(false);
});

test.describe('мессенджер: голосовые', () => {
  test.use({ permissions: ['microphone'] });

  test('запись уходит файлом «Голосовое сообщение»', async ({ page }) => {
    const uploads = await recordUploads(page);
    const chat = await openDmitry(page);
    await chat.getByRole('button', { name: 'Записать голосовое' }).click();
    await expect(chat.getByRole('timer')).toContainText('Запись');
    await page.waitForTimeout(1200);
    const upload = page.waitForRequest(
      (request) => request.method() === 'POST' && request.url().endsWith('/api/messenger/files'),
    );
    await chat.getByRole('button', { name: 'Отправить голосовое' }).click();
    await upload;
    expect(await uploads()).toContain('file=Голосовое сообщение');
    await expect(chat.getByRole('button', { name: 'Записать голосовое' })).toBeVisible();
  });
});

test(
  'мессенджер: фото открываются в просмотрщике, а не в новой вкладке, файлы скачиваются',
  { tag: '@mobile' },
  async ({ page }) => {
    let popups = 0;
    page.on('popup', () => popups++);
    const chat = await openDmitry(page);

    await chat.getByRole('img', { name: 'фото.jpg' }).click();
    const viewer = page.getByRole('dialog', { name: 'Просмотр: фото.jpg' });
    await expect(viewer).toBeVisible();
    await expect(viewer).toContainText('1 из 2');
    await viewer.getByRole('button', { name: 'Увеличить', exact: true }).click();
    await expect(viewer.getByRole('button', { name: /Сбросить масштаб/ })).toHaveText('200%');
    await viewer.getByRole('button', { name: /Сбросить масштаб/ }).click();
    await page.keyboard.press('ArrowRight');
    await expect(page.getByRole('dialog', { name: 'Просмотр: схема.png' })).toContainText('2 из 2');
    await expect(page.getByRole('link', { name: 'Скачать' })).toHaveAttribute(
      'href',
      /fileId=501.*download=1/,
    );
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(popups).toBe(0);

    // Остальные форматы это ссылка на скачивание с именем файла.
    const pdf = chat.getByRole('link', { name: 'договор.pdf 51 КБ' });
    await expect(pdf).toHaveAttribute('href', /fileId=504.*download=1/);
    await expect(pdf).toHaveAttribute('download', 'договор.pdf');
  },
);

test('мессенджер: просмотрщик увеличивает фото и сбрасывает масштаб', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'колесо и перетаскивание проверяются на десктопе');
  const imageSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800" viewBox="0 0 1200 800"><rect width="1200" height="800" fill="#d9c7a3"/><circle cx="600" cy="400" r="240" fill="#8a6d3b"/></svg>`;
  await page.route(/\/api\/messenger\/file\?.*fileId=(501|503)/, (route) =>
    route.fulfill({ status: 200, contentType: 'image/svg+xml', body: imageSvg }),
  );
  const chat = await openDmitry(page);
  await chat.getByRole('img', { name: 'фото.jpg' }).click();
  const viewer = page.getByRole('dialog', { name: 'Просмотр: фото.jpg' });
  const image = viewer.getByRole('img', { name: 'фото.jpg' });
  await expect(image).toBeVisible();
  const initial = await image.boundingBox();
  expect(initial).toBeTruthy();

  await image.click();
  await expect(viewer.getByRole('button', { name: /Сбросить масштаб/ })).toHaveText('200%');
  await viewer.getByRole('button', { name: /Сбросить масштаб/ }).click();
  await expect(viewer.getByRole('button', { name: /Сбросить масштаб/ })).toHaveText('100%');

  await viewer.getByRole('button', { name: 'Увеличить', exact: true }).click();
  const zoomed = await image.boundingBox();
  expect(zoomed).toBeTruthy();
  expect(zoomed!.width).toBeGreaterThan(initial!.width * 1.9);

  await page.mouse.move(zoomed!.x + zoomed!.width / 2, zoomed!.y + zoomed!.height / 2);
  await page.mouse.wheel(0, 100);
  await expect
    .poll(async () => (await image.boundingBox())?.width ?? 0)
    .toBeLessThan(zoomed!.width);

  const beforeDrag = await image.boundingBox();
  await page.mouse.move(
    beforeDrag!.x + beforeDrag!.width / 2,
    beforeDrag!.y + beforeDrag!.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(
    beforeDrag!.x + beforeDrag!.width / 2 + 120,
    beforeDrag!.y + beforeDrag!.height / 2 + 80,
    {
      steps: 5,
    },
  );
  await page.mouse.up();
  const afterDrag = await image.boundingBox();
  expect(afterDrag!.x).toBeGreaterThan(beforeDrag!.x);

  await viewer.getByRole('button', { name: /Сбросить масштаб/ }).click();
  await expect(viewer.getByRole('button', { name: /Сбросить масштаб/ })).toHaveText('100%');
  const reset = await image.boundingBox();
  expect(reset!.width).toBeCloseTo(initial!.width, 0);

  await viewer.getByRole('button', { name: 'Увеличить', exact: true }).click();
  await page.keyboard.press('ArrowRight');
  const nextViewer = page.getByRole('dialog', { name: 'Просмотр: схема.png' });
  await expect(nextViewer.getByRole('button', { name: /Сбросить масштаб/ })).toHaveText('100%');
});

test(
  'мессенджер: скрепка, поле и микрофон стоят в одну линию',
  { tag: '@mobile' },
  async ({ page }) => {
    const chat = await openDmitry(page);
    const boxes = await Promise.all(
      [
        chat.getByRole('button', { name: 'Прикрепить файл' }),
        chat.getByLabel('Сообщение', { exact: true }),
        chat.getByRole('button', { name: 'Записать голосовое' }),
      ].map((locator) => locator.boundingBox()),
    );
    const [clip, field, mic] = boxes;
    expect(clip && field && mic).toBeTruthy();
    // Поле целиком в окне: раньше страница стояла ниже окна, и поле уходило за край.
    expect(field!.y + field!.height).toBeLessThanOrEqual(page.viewportSize()!.height);
    // Открытый чат на телефоне занимает весь экран и закрывает плавающую кнопку меню:
    // она не лежит на кнопке отправки, и под полем нет пустой полосы.
    const menuButton = page.getByRole('button', { name: 'Открыть меню' });
    if (await menuButton.count()) {
      const menu = (await menuButton.boundingBox())!;
      const onTop = await page.evaluate(
        ({ x, y }) =>
          document.elementFromPoint(x, y)?.closest('button')?.getAttribute('aria-label'),
        { x: menu.x + menu.width / 2, y: menu.y + menu.height / 2 },
      );
      expect(onTop).not.toBe('Открыть меню');
      expect(page.viewportSize()!.height - (field!.y + field!.height)).toBeLessThan(24);
    }
    for (const box of [clip!, mic!]) {
      expect(Math.abs(box.y - field!.y)).toBeLessThanOrEqual(1);
      expect(Math.abs(box.height - field!.height)).toBeLessThanOrEqual(1);
    }
  },
);

test('меню: фиксированные группы и порядок не меняются после перезагрузки', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'на телефоне меню лежит в выдвижной панели');
  await page.goto('/');
  await settle(page);
  const nav = page.locator('aside nav');
  const order = async () =>
    (
      await nav
        .getByRole('link')
        .allInnerTexts()
        .catch(() => [])
    ).slice(0, 5);
  await expect.poll(order).toEqual(['Главная', 'Мои задачи', 'Все задачи', 'Сообщения', 'Поиск']);
  await expect(nav.getByRole('button', { name: 'Работа' })).toHaveAttribute(
    'aria-expanded',
    'true',
  );

  await page.reload();
  await expect.poll(order).toEqual(['Главная', 'Мои задачи', 'Все задачи', 'Сообщения', 'Поиск']);
  await expect(nav.getByRole('button', { name: 'Работа' })).toHaveAttribute(
    'aria-expanded',
    'true',
  );
});

test('меню: группы раскрываются в списке и остаются открытыми после перехода', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'на телефоне меню лежит в выдвижной панели');
  const nav = page.locator('aside nav');
  await page.goto('/');
  const control = nav.getByRole('button', { name: 'Контроль' });
  await expect(control).toHaveAttribute('aria-expanded', 'false');
  await expect(nav.getByRole('link', { name: 'Аналитика часов' })).toHaveCount(0);
  await control.click();
  await expect(control).toHaveAttribute('aria-expanded', 'true');
  // Подраздел «Отчёты» подписан один раз, а не перед каждым из девяти пунктов.
  await expect(nav.getByText('Отчёты', { exact: true })).toHaveCount(1);
  const sidebar = await page.locator('aside').boundingBox();
  const panel = await nav.getByRole('link', { name: 'Аналитика часов' }).boundingBox();
  expect(panel!.x).toBeLessThan(sidebar!.x + sidebar!.width);
  await nav.getByRole('link', { name: 'Аналитика часов' }).click();
  await expect(page).toHaveURL(/\/analytics/);
  await expect(control).toHaveAttribute('aria-expanded', 'true');

  await page.goto('/team-workload');
  await expect(nav.getByRole('link', { name: 'Нагрузка команды' })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await expect(nav.getByRole('button', { name: 'Работа' })).toHaveAttribute(
    'aria-expanded',
    'true',
  );
});

test('мессенджер: пока фото грузится, на его месте заглушка с индикатором', async ({ page }) => {
  // Фото отдаём только после проверки заглушки: с фиксированной задержкой под нагрузкой
  // ответ иногда приходил раньше, чем тест успевал её увидеть.
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(/\/api\/messenger\/file\?.*fileId=501/, async (route) => {
    await held;
    await route.continue();
  });
  const chat = await openDmitry(page);
  // В переписке две картинки: под нагрузкой фото.jpg тоже не успевает, и заглушек две.
  const placeholder = chat
    .getByRole('button', { name: /схема\.png/ })
    .getByRole('status', { name: 'Загрузка файла' });
  await expect(placeholder).toBeVisible();
  release();
  await expect(placeholder).toHaveCount(0);
  await expect(chat.getByRole('img', { name: 'схема.png' })).toBeVisible();
});

test('мессенджер: фото, которое не загрузилось, можно запросить заново', async ({ page }) => {
  const failing = /\/api\/messenger\/file\?.*fileId=503/;
  await page.route(failing, (route) => route.abort());
  const chat = await openDmitry(page);
  await expect(chat.getByText('Не удалось загрузить фото.jpg')).toBeVisible();

  await page.unroute(failing);
  await chat.getByRole('button', { name: 'Повторить' }).click();
  await expect(chat.getByRole('img', { name: 'фото.jpg' })).toBeVisible();
  await expect(chat.getByText('Не удалось загрузить фото.jpg')).toHaveCount(0);
});

test('мессенджер: в просмотрщике упавшее фото показывает ошибку и повтор', async ({ page }) => {
  const chat = await openDmitry(page);
  await chat.getByRole('img', { name: 'фото.jpg' }).click();
  await expect(page.getByRole('dialog', { name: 'Просмотр: фото.jpg' })).toBeVisible();
  // Следующее фото в просмотрщике не загрузится: роут оборван до листания.
  const failing = /\/api\/messenger\/file\?.*fileId=501/;
  await page.route(failing, (route) => route.abort());
  await page.keyboard.press('ArrowRight');
  const viewer = page.getByRole('dialog', { name: 'Просмотр: схема.png' });
  await expect(viewer.getByText('Не удалось загрузить схема.png')).toBeVisible();
  await page.unroute(failing);
  await viewer.getByRole('button', { name: 'Повторить' }).click();
  await expect(viewer.getByRole('img', { name: 'схема.png' })).toBeVisible();
});

// Панель действий над сообщением видна по наведению, поэтому открываем её явно.
async function bubble(chat: import('@playwright/test').Locator, text: string) {
  const message = chat
    .getByText(text, { exact: true })
    .locator('xpath=ancestor::div[contains(@class,"group")][1]');
  // Панель действий стоит над сообщением: у самого верхнего края ленты её обрезает,
  // поэтому сообщение сначала выводим в середину.
  await message.evaluate((element) => element.scrollIntoView({ block: 'center' }));
  await message.hover();
  // На телефоне наведения нет: панель действий открывается нажатием на сообщение.
  if (!(await message.getByRole('button', { name: 'Ответить' }).isVisible()))
    await message.click({ position: { x: 6, y: 6 } });
  return message;
}

test(
  'мессенджер: ответ, лайк и пересылка чужого сообщения',
  { tag: '@mobile' },
  async ({ page }) => {
    const chat = await openDmitry(page);
    const posts: unknown[] = [];
    page.on('request', (request) => {
      if (
        request.method() === 'POST' &&
        /\/api\/messenger\/(messages|message)$/.test(request.url())
      )
        posts.push(request.postDataJSON());
    });

    const message = await bubble(chat, 'Сообщение 54');
    await message.getByRole('button', { name: 'Нравится' }).click();
    await expect(chat.getByRole('button', { name: 'Нравится: 1' })).toBeVisible();
    expect(posts).toContainEqual({ messageId: 54, action: 'like' });

    await (await bubble(chat, 'Сообщение 54')).getByRole('button', { name: 'Ответить' }).click();
    await expect(chat.getByText('Ответ для Дмитрий Соколов: Сообщение 54')).toBeVisible();
    await chat.getByLabel('Сообщение', { exact: true }).fill('Согласен');
    await chat.getByRole('button', { name: 'Отправить' }).click();
    await expect.poll(() => JSON.stringify(posts)).toContain('>>Дмитрий Соколов: Сообщение 54\\n');
    await expect(chat.getByText('Ответ для Дмитрий Соколов')).toHaveCount(0);

    await (await bubble(chat, 'Сообщение 54')).getByRole('button', { name: 'Переслать' }).click();
    await page
      .getByRole('dialog', { name: 'Переслать в чат' })
      .getByRole('button', { name: /Разработка API v2/ })
      .click();
    await expect(chat.getByRole('status')).toContainText('Переслано в «Разработка API v2»');
    expect(JSON.stringify(posts)).toContain('Переслано от Дмитрий Соколов: Сообщение 54');
  },
);

test(
  'мессенджер: на узком экране поле и действия сообщения помещаются',
  { tag: '@mobile' },
  async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'mobile');
    await page.setViewportSize({ width: 320, height: 740 });
    const chat = await openDmitry(page);
    const field = chat.getByLabel('Сообщение', { exact: true });
    const fieldBox = await field.boundingBox();
    expect(fieldBox?.width || 0).toBeGreaterThanOrEqual(150);
    expect(await field.evaluate((element) => getComputedStyle(element).fontSize)).toBe('16px');

    const message = await bubble(chat, 'Сообщение 55');
    for (const name of ['Ответить', 'Нравится', 'Реакция', 'Переслать', 'Ещё']) {
      const control = message.getByRole('button', { name, exact: true });
      await expect(control).toBeVisible();
      const box = await control.boundingBox();
      expect(box?.width || 0).toBeGreaterThanOrEqual(44);
      expect(box?.height || 0).toBeGreaterThanOrEqual(44);
      expect(box?.x || 0).toBeGreaterThanOrEqual(0);
      expect((box?.x || 0) + (box?.width || 0)).toBeLessThanOrEqual(320);
    }
    await expect(message.getByRole('button', { name: 'Создать задачу' })).toBeHidden();
    await expect(message.getByRole('button', { name: 'Изменить' })).toBeHidden();
    await expect(message.getByRole('button', { name: 'Удалить' })).toBeHidden();

    await message.getByRole('button', { name: 'Ещё' }).click();
    // На телефоне действия сообщения — нижняя шторка, а не меню-поповер.
    const sheet = page.getByRole('dialog', { name: 'Ещё' });
    await expect(sheet.getByRole('button', { name: 'Создать задачу' })).toBeVisible();
    await expect(sheet.getByRole('button', { name: 'Изменить' })).toBeVisible();
    await expect(sheet.getByRole('button', { name: 'Удалить' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();
    await page.keyboard.press('Escape');
    await expect(message.getByRole('button', { name: 'Ответить' })).toBeHidden();
  },
);

test(
  'мессенджер открывается без заметного сдвига вёрстки',
  { tag: '@mobile' },
  async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'mobile');
    await page.setViewportSize({ width: 320, height: 740 });
    await page.addInitScript(() => {
      const scope = window as unknown as { __layoutShifts: number[] };
      scope.__layoutShifts = [];
      new PerformanceObserver((list) => {
        const entries = list.getEntries() as Array<
          PerformanceEntry & { hadRecentInput: boolean; value: number }
        >;
        for (const entry of entries)
          if (!entry.hadRecentInput) scope.__layoutShifts.push(entry.value);
      }).observe({ type: 'layout-shift', buffered: true });
    });
    await page.route('**/api/messenger/messages?*', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 300));
      await route.continue();
    });
    const chat = await openDmitry(page);
    await expect(chat).toContainText('Посмотришь ревью?');
    await page.waitForTimeout(500);
    const maxShift = await page.evaluate(() =>
      Math.max(0, ...(window as unknown as { __layoutShifts: number[] }).__layoutShifts),
    );
    expect(maxShift).toBeLessThan(0.1);
  },
);

test(
  'мессенджер: загрузчик занимает центр ленты',
  { tag: '@mobile' },
  async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'mobile');
    await page.setViewportSize({ width: 320, height: 740 });
    await page.route('**/api/messenger/messages?*', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 500));
      await route.continue();
    });
    await page.goto('/messenger?dialog=2');
    const chat = page.getByRole('region', { name: 'Переписка' });
    const feed = chat.locator('[aria-live="polite"]');
    const loader = feed.getByRole('status').filter({ hasText: 'Загрузка…' });
    await expect(loader).toBeVisible();
    const [loaderBox, feedBox] = await Promise.all([loader.boundingBox(), feed.boundingBox()]);
    expect(loaderBox?.y).toBeCloseTo(feedBox?.y || 0, 0);
    expect(loaderBox?.height).toBeCloseTo(feedBox?.height || 0, 0);
    expect(loaderBox?.x).toBeCloseTo(feedBox?.x || 0, 0);
    expect(loaderBox?.width).toBeCloseTo(feedBox?.width || 0, 0);
  },
);

test(
  'мессенджер: длинная история рисует окно и держит позицию при подгрузке',
  { tag: '@mobile' },
  async ({ page }) => {
    await page.route('**/api/messenger/messages?dialogId=2*', async (route) => {
      const response = await route.fetch();
      const data = await response.json();
      const base = data.messages[0];
      const beforeId = Number(new URL(route.request().url()).searchParams.get('beforeId'));
      const from = beforeId ? 1 : 51;
      const to = beforeId ? 50 : 200;
      data.messages = Array.from({ length: to - from + 1 }, (_, index) => {
        const id = from + index;
        return {
          ...base,
          id,
          text: id === 200 ? 'Посмотришь ревью?' : `Сообщение ${id}`,
          date: new Date(2026, 2, 2, 9, id).toISOString(),
          files: [],
          attach: [],
          likes: [],
          reactions: undefined,
          keyboard: undefined,
        };
      });
      await route.fulfill({ response, json: data });
    });
    const chat = await openDmitry(page);
    await expect(chat.getByText('Посмотришь ревью?', { exact: true })).toBeVisible();
    const rendered = await chat.locator('[id^="message-"]').count();
    expect(rendered).toBeGreaterThan(0);
    expect(rendered).toBeLessThan(50);

    const anchorOffset = () =>
      chat.locator('#message-51').evaluate((node) => {
        const box = node.closest('[aria-live="polite"]')!;
        return node.getBoundingClientRect().top - box.getBoundingClientRect().top;
      });
    const older = chat.getByRole('button', { name: 'Показать более ранние' });
    await older.scrollIntoViewIfNeeded();
    await page.waitForTimeout(100);
    const before = await anchorOffset();
    expect(before).toBeGreaterThan(0);
    const olderResponse = page.waitForResponse((response) =>
      response.url().includes('beforeId=51'),
    );
    await older.dispatchEvent('click');
    await olderResponse;
    await page.waitForTimeout(300);
    expect(await anchorOffset()).toBeCloseTo(before, 0);
  },
);

test('мессенджер: свои сообщения правятся и удаляются, чужие нет', async ({ page }) => {
  const chat = await openDmitry(page);
  const calls: { method: string; body: unknown }[] = [];
  page.on('request', (request) => {
    if (request.url().endsWith('/api/messenger/message'))
      calls.push({ method: request.method(), body: request.postDataJSON() });
  });

  const foreign = await bubble(chat, 'Сообщение 54');
  await expect(foreign.getByRole('button', { name: 'Изменить' })).toHaveCount(0);
  await expect(foreign.getByRole('button', { name: 'Удалить' })).toHaveCount(0);

  await (await bubble(chat, 'Сообщение 55')).getByRole('button', { name: 'Изменить' }).click();
  const field = chat.getByLabel('Сообщение', { exact: true });
  await expect(field).toHaveValue('Сообщение 55');
  await field.fill('Сообщение 55, поправил');
  await field.press('Enter');
  await expect(chat.getByText('Сообщение 55, поправил')).toBeVisible();
  expect(calls).toContainEqual({
    method: 'PUT',
    body: { messageId: 55, text: 'Сообщение 55, поправил', dialogId: '2' },
  });

  await (await bubble(chat, 'Сообщение 49')).getByRole('button', { name: 'Удалить' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Удалить' }).click();
  await expect(chat.getByText('Это сообщение было удалено.')).toBeVisible();
  expect(calls).toContainEqual({ method: 'DELETE', body: { messageId: 49 } });
});

test('мессенджер: упоминание в группе становится тегом Битрикса', async ({ page }) => {
  await page.goto('/messenger');
  await page
    .getByRole('region', { name: 'Диалоги' })
    .getByRole('button', { name: /Разработка API v2/ })
    .click();
  const chat = page.getByRole('region', { name: 'Переписка' });
  const field = chat.getByLabel('Сообщение', { exact: true });
  await field.click();
  await field.pressSequentially('Привет @Дми');
  await expect(chat.getByRole('option', { name: 'Дмитрий Соколов' })).toBeVisible();
  await field.press('Enter');
  await expect(field).toHaveValue('Привет @Дмитрий Соколов ');
  const send = page.waitForRequest(
    (request) => request.method() === 'POST' && request.url().endsWith('/api/messenger/messages'),
  );
  await field.press('Enter');
  expect((await send).postDataJSON().text).toBe('Привет [USER=2]Дмитрий Соколов[/USER]');
});

test('мессенджер: поиск по сообщениям ведёт к найденному', async ({ page }) => {
  const chat = await openDmitry(page);
  await chat.getByRole('button', { name: 'Поиск по сообщениям' }).click();
  await chat.getByPlaceholder('Поиск по сообщениям (от двух букв)').fill('Сообщение 30');
  await chat
    .getByRole('list', { name: 'Найденные сообщения' })
    .getByRole('button', { name: /Сообщение 30/ })
    .click();
  // Панель поиска закрывается после ответа портала: считаем только само сообщение в ленте.
  await expect(chat.locator('#message-30')).toBeVisible();
  await expect(chat.getByRole('button', { name: 'К последним сообщениям' })).toBeVisible();
  await chat.getByRole('button', { name: 'К последним сообщениям' }).click();
  await expect(chat).toContainText('Посмотришь ревью?');
});

test('мессенджер: новый личный чат и новая группа', { tag: '@mobile' }, async ({ page }) => {
  await page.goto('/messenger');
  await page.getByRole('button', { name: 'Новый чат' }).click();
  const modal = page.getByRole('dialog', { name: 'Новый чат' });
  await modal.getByLabel('Найти человека').fill('Анн');
  await modal.getByRole('button', { name: /Анна Новикова/ }).click();
  await expect(
    page.getByRole('region', { name: 'Переписка' }).getByRole('heading', { name: 'Анна Новикова' }),
  ).toBeVisible();

  // На телефоне список диалогов прячется за открытым чатом.
  const back = page.getByRole('button', { name: 'К списку диалогов' });
  if (await back.isVisible()) await back.click();
  await page.getByRole('button', { name: 'Новый чат' }).click();
  await modal.getByRole('button', { name: 'Группа' }).click();
  await modal.getByLabel('Название группы').fill('Команда');
  await modal.getByLabel('Найти человека').fill('Анн');
  await modal.getByRole('button', { name: /Анна Новикова/ }).click();
  const create = page.waitForRequest((request) => request.url().endsWith('/api/messenger/chats'));
  await modal.getByRole('button', { name: 'Создать группу' }).click();
  expect((await create).postDataJSON()).toEqual({ title: 'Команда', userIds: [5] });
  await expect(
    page.getByRole('region', { name: 'Переписка' }).getByRole('heading', { name: 'Команда' }),
  ).toBeVisible();
});

test('мессенджер: каналы Битрикса лежат на своей вкладке, писать в них нельзя без прав', async ({
  page,
}) => {
  await page.goto('/messenger');
  const list = page.getByRole('region', { name: 'Диалоги' });
  await list.getByRole('button', { name: 'Каналы' }).click();
  await expect(list.getByRole('button', { name: /Дмитрий Соколов/ })).toHaveCount(0);
  await list.getByRole('button', { name: /Новости компании/ }).click();
  const chat = page.getByRole('region', { name: 'Переписка' });
  await expect(chat).toContainText('писать могут только администраторы');
  await expect(chat.getByLabel('Сообщение', { exact: true })).toHaveCount(0);
});

test('мессенджер: в группе у автора виден аватар', async ({ page }) => {
  await page.route('**/api/messenger/messages?dialogId=chat20*', async (route) => {
    const response = await route.fetch();
    const data = await response.json();
    if (data.people?.['2']) data.people['2'].avatar = 'https://example.com/avatar.png';
    await route.fulfill({ response, json: data });
  });
  await page.route('https://example.com/avatar.png', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'image/png',
      body: Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
        'base64',
      ),
    }),
  );
  await page.goto('/messenger');
  const list = page.getByRole('region', { name: 'Диалоги' });
  await list.getByRole('button', { name: /Разработка API v2/ }).click();
  const chat = page.getByRole('region', { name: 'Переписка' });
  await expect(chat.getByText('Привет, команда')).toBeVisible();
  await expect(chat.getByRole('img', { name: 'Дмитрий Соколов' })).toHaveAttribute(
    'src',
    'https://example.com/avatar.png',
  );
});

test('мессенджер: медиа не сдвигает сообщения после загрузки', async ({ page }) => {
  let releaseFile = () => {};
  let releasePreview = () => {};
  const fileGate = new Promise<void>((resolve) => {
    releaseFile = resolve;
  });
  const previewGate = new Promise<void>((resolve) => {
    releasePreview = resolve;
  });
  await page.route('**/api/messenger/messages?dialogId=2*', async (route) => {
    const response = await route.fetch();
    const data = await response.json();
    const message = data.messages.find((item: { id: number }) => item.id === 57);
    if (message)
      message.attach = [
        {
          blocks: [
            {
              type: 'link',
              link: 'https://example.com/page',
              name: 'Пример ссылки',
              desc: 'Описание ссылки',
              preview: 'https://example.com/preview.png',
            },
          ],
        },
      ];
    await route.fulfill({ response, json: data });
  });
  await page.route('**/api/messenger/file?*', async (route) => {
    if (new URL(route.request().url()).searchParams.get('fileId') === '503') await fileGate;
    await route.continue();
  });
  await page.route('https://example.com/preview.png', async (route) => {
    await previewGate;
    await route.fulfill({
      status: 200,
      contentType: 'image/png',
      body: Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
        'base64',
      ),
    });
  });

  const chat = await openDmitry(page);
  await chat.locator('#message-53').scrollIntoViewIfNeeded();
  await chat.locator('#message-57').scrollIntoViewIfNeeded();
  const target = chat.locator('#message-60');
  const before = await target.boundingBox();
  expect(before).toBeTruthy();
  const fileLoaded = page.waitForResponse((response) => response.url().includes('fileId=503'));
  const previewLoaded = page.waitForResponse(
    (response) => response.url() === 'https://example.com/preview.png',
  );
  releaseFile();
  releasePreview();
  await Promise.all([fileLoaded, previewLoaded]);
  await page.waitForFunction(() => {
    const frames = [
      ...document.querySelectorAll('#message-53 [aria-busy], #message-57 [aria-busy]'),
    ];
    return (
      frames.length === 2 &&
      frames.every((frame) => frame.getAttribute('aria-busy') === 'false') &&
      frames.every((frame) => {
        const image = frame.querySelector('img');
        return image instanceof HTMLImageElement && image.complete && image.naturalWidth > 0;
      })
    );
  });
  const after = await target.boundingBox();
  expect(after).toBeTruthy();
  expect(after!.y).toBeCloseTo(before!.y, 0);
});

test('мессенджер: ссылка на задачу портала открывается в BitrixFlow', async ({ page }) => {
  const chat = await openDmitry(page);
  const link = chat.getByRole('link', { name: 'Задача #4521' });
  await expect(link).toHaveAttribute('href', '/all-tasks?task=4521');
  await expect(link).not.toHaveAttribute('target', '_blank');
});

test('мессенджер: диалог закрепляется, глушится и помечается непрочитанным', async ({ page }) => {
  await page.goto('/messenger');
  const list = page.getByRole('region', { name: 'Диалоги' });
  const actions: unknown[] = [];
  page.on('request', (request) => {
    if (request.url().endsWith('/api/messenger/dialog')) actions.push(request.postDataJSON());
  });

  const row = list.getByRole('listitem').filter({ hasText: 'Разработка API v2' });
  await row.hover();
  await row.getByRole('button', { name: 'Действия с диалогом' }).click();
  await page.getByRole('menuitem', { name: 'Закрепить' }).click();
  await expect(list.getByRole('listitem').first()).toContainText('Разработка API v2');
  await expect(row.getByLabel('Закреплён')).toBeVisible();

  await row.hover();
  await row.getByRole('button', { name: 'Действия с диалогом' }).click();
  await page.getByRole('menuitem', { name: 'Отключить звук' }).click();
  await expect(row.getByLabel('Звук отключён')).toBeVisible();

  await row.hover();
  await row.getByRole('button', { name: 'Действия с диалогом' }).click();
  await page.getByRole('menuitem', { name: 'Пометить непрочитанным' }).click();
  await expect(row.getByLabel('Непрочитанных: 1')).toBeVisible();

  expect(actions).toEqual([
    { dialogId: 'chat20', action: 'pin' },
    { dialogId: 'chat20', action: 'mute' },
    { dialogId: 'chat20', action: 'unread' },
  ]);
});

test('мессенджер: реакции, закреп, встреча из сообщения и эмодзи', async ({ page }) => {
  const chat = await openDmitry(page);
  const posts: unknown[] = [];
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().endsWith('/api/messenger/message'))
      posts.push(request.postDataJSON());
  });

  await (await bubble(chat, 'Сообщение 54')).getByRole('button', { name: 'Реакция' }).click();
  await page.getByRole('group', { name: 'Реакции' }).getByRole('button', { name: 'Огонь' }).click();
  await expect(chat.getByRole('button', { name: 'Огонь: 1' })).toBeVisible();
  expect(posts).toContainEqual({ messageId: 54, action: 'react', reaction: 'fire' });

  await (await bubble(chat, 'Сообщение 54')).getByRole('button', { name: 'Ещё' }).click();
  await page.getByRole('menuitem', { name: 'Закрепить сообщение' }).click();
  await expect(chat.getByRole('button', { name: 'Перейти к закреплённому сообщению' })).toHaveText(
    'Сообщение 54',
  );
  expect(posts).toContainEqual({ messageId: 54, action: 'pin' });

  await (await bubble(chat, 'Сообщение 54')).getByRole('button', { name: 'Ещё' }).click();
  await page.getByRole('menuitem', { name: 'Создать встречу' }).click();
  await expect(chat.getByRole('status')).toContainText('Встреча создана в календаре');
  expect(posts).toContainEqual({ messageId: 54, action: 'share', type: 'CALEND', dialogId: '2' });

  await chat.getByRole('button', { name: 'Эмодзи' }).click();
  await page.getByRole('group', { name: 'Эмодзи' }).getByRole('button').first().click();
  await expect(chat.getByLabel('Сообщение', { exact: true })).toHaveValue(
    String.fromCodePoint(0x1f600),
  );
});

test('мессенджер: диалог скрывается из списка, канал создаётся из «Нового чата»', async ({
  page,
}) => {
  await page.goto('/messenger');
  const list = page.getByRole('region', { name: 'Диалоги' });
  const row = list.getByRole('listitem').filter({ hasText: 'Разработка API v2' });
  await row.hover();
  await row.getByRole('button', { name: 'Действия с диалогом' }).click();
  const hide = page.waitForRequest((request) => request.url().endsWith('/api/messenger/dialog'));
  await page.getByRole('menuitem', { name: 'Скрыть из списка' }).click();
  expect((await hide).postDataJSON()).toEqual({ dialogId: 'chat20', action: 'hide' });
  await expect(row).toHaveCount(0);

  await page.getByRole('button', { name: 'Новый чат' }).click();
  const modal = page.getByRole('dialog', { name: 'Новый чат' });
  await modal.getByRole('button', { name: 'Канал' }).click();
  await modal.getByLabel('Название канала').fill('Новости отдела');
  const create = page.waitForRequest((request) => request.url().endsWith('/api/messenger/chats'));
  await modal.getByRole('button', { name: 'Создать канал' }).click();
  expect((await create).postDataJSON()).toEqual({
    title: 'Новости отдела',
    userIds: [],
    kind: 'channel',
  });
  await expect(
    page
      .getByRole('region', { name: 'Переписка' })
      .getByRole('heading', { name: 'Новости отдела' }),
  ).toBeVisible();
});

test('мессенджер: диалог открывается внизу, стрелка возвращает к последним', async ({ page }) => {
  const chat = await openDmitry(page);
  const feed = chat.locator('[aria-live="polite"]');
  const gap = () => feed.evaluate((box) => box.scrollHeight - box.scrollTop - box.clientHeight);
  await expect.poll(gap).toBeLessThan(80);
  await feed.evaluate((box) => box.scrollTo({ top: 0 }));
  await chat.getByRole('button', { name: 'Прокрутить вниз' }).click();
  await expect.poll(gap).toBeLessThan(80);
  await expect(chat.getByRole('button', { name: 'Прокрутить вниз' })).toHaveCount(0);
});

test('мессенджер: кнопки бота, непрочитано отсюда, файл на Диск и файл с Диска', async ({
  page,
}) => {
  // Кнопки бота подмешиваем в ответ: в моке переписки их нет, а снимки трогать не нужно.
  await page.route('**/api/messenger/messages?*', async (route) => {
    const response = await route.fetch();
    const data = await response.json();
    for (const message of data.messages || [])
      if (message.id === 55)
        message.keyboard = [
          {
            kind: 'button',
            text: 'Вставить ответ',
            disabled: false,
            action: 'PUT',
            value: 'Принято',
          },
          {
            kind: 'button',
            text: 'Создать отчёт',
            disabled: false,
            command: 'report',
            params: '7',
            botId: 2,
          },
        ];
    await route.fulfill({ response, json: data });
  });
  const chat = await openDmitry(page);
  const posts: Record<string, unknown>[] = [];
  page.on('request', (request) => {
    if (request.method() === 'POST' && /\/api\/messenger\/(message|disk)$/.test(request.url()))
      posts.push(request.postDataJSON());
  });

  const bot = chat.getByRole('group', { name: 'Кнопки бота' });
  await bot.getByRole('button', { name: 'Вставить ответ' }).click();
  await expect(chat.getByLabel('Сообщение', { exact: true })).toHaveValue('Принято');
  await bot.getByRole('button', { name: 'Создать отчёт' }).click();
  await expect(chat.getByRole('status')).toContainText('Команда отправлена боту');
  expect(posts).toContainEqual({
    messageId: 55,
    action: 'command',
    botId: 2,
    command: 'report',
    params: '7',
  });

  await (await bubble(chat, 'Сообщение 51')).getByRole('button', { name: 'Ещё' }).click();
  await page.getByRole('menuitem', { name: 'Сохранить на Диск: договор.pdf' }).click();
  await expect(chat.getByRole('status')).toContainText('сохранён на Диск');
  expect(posts).toContainEqual({ action: 'save', fileId: 504 });

  await (await bubble(chat, 'Сообщение 51')).getByRole('button', { name: 'Ещё' }).click();
  await page.getByRole('menuitem', { name: 'Удалить файл: договор.pdf' }).click();
  await expect(chat.getByText('договор.pdf')).toHaveCount(0);
  expect(posts).toContainEqual({ action: 'delete', chatId: 2, fileId: 504 });

  await chat.getByRole('button', { name: 'Файл с Диска' }).click();
  const drive = page.getByRole('dialog', { name: 'Файл с Диска' });
  await drive.getByRole('button', { name: /Документы/ }).click();
  await drive.getByRole('button', { name: /договор\.docx/ }).click();
  await drive.getByRole('button', { name: 'Отправить в чат' }).click();
  await expect(drive).toHaveCount(0);
  expect(posts).toContainEqual({ action: 'commit', dialogId: '2', fileIds: [103] });

  await (await bubble(chat, 'Сообщение 54')).getByRole('button', { name: 'Ещё' }).click();
  await page.getByRole('menuitem', { name: 'Непрочитано отсюда' }).click();
  await expect(page.getByText('Выберите диалог слева')).toBeVisible();
  expect(posts).toContainEqual({ messageId: 54, action: 'unread', dialogId: '2' });
});

test('мессенджер: свой статус меняется из шапки', async ({ page }) => {
  await page.goto('/messenger');
  const change = page.waitForRequest(
    (request) => request.method() === 'POST' && request.url().endsWith('/api/messenger/status'),
  );
  await page.getByRole('button', { name: 'Мой статус: В сети' }).click();
  await page.getByRole('menuitem', { name: 'Не беспокоить' }).click();
  expect((await change).postDataJSON()).toEqual({ status: 'dnd' });
  await expect(page.getByRole('button', { name: 'Мой статус: Не беспокоить' })).toBeVisible();
});

test('бейдж уведомлений считает всю историю, а не первые 50', async ({ page, testDb }) => {
  const client = new MongoClient(process.env.TEST_MONGO_URL || 'mongodb://127.0.0.1:27018');
  const docs = Array.from({ length: 55 }, (_, index) => ({
    member_id: 'test-member',
    id: `badge-test-${index}`,
    type: 'task_updated',
    title: `Событие ${index}`,
    message: 'Проверка счётчика',
    userIds: ['1'],
    created_at: new Date(`2099-04-01T00:00:${String(index).padStart(2, '0')}.000Z`),
  }));
  try {
    const db = client.db(testDb);
    await db.collection('notifications').insertMany(docs);
    await page.addInitScript(() => {
      const seen = String(Date.parse('2099-03-03'));
      // В mock-режиме OAuth возвращает mock-member, а сессия принадлежит test-member.
      // Оба экземпляра колокольчика ходят в один API, поэтому метка нужна обеим.
      localStorage.setItem('bitrix-notifications-seen:test-member', seen);
      localStorage.setItem('bitrix-notifications-seen:mock-member', seen);
    });
    await page.goto('/');
    const bell = page.getByRole('button', { name: /^Уведомления/ });
    await expect(bell).toHaveAccessibleName('Уведомления: 55');
    await expect(bell).toContainText('55');
    await bell.click();
    await expect(bell).toHaveAccessibleName('Уведомления');
    await expect(bell).not.toContainText('55');
  } finally {
    await client
      .db(testDb)
      .collection('notifications')
      .deleteMany({ id: /^badge-test-/ });
    await client.close();
  }
});

test('уведомления Битрикс24: приглашение принимается, на личное отвечают, лишнее удаляют', async ({
  page,
}) => {
  const posts: Record<string, unknown>[] = [];
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().endsWith('/api/portal-notifications'))
      posts.push(request.postDataJSON());
  });
  await page.goto('/notifications');
  await page.getByRole('button', { name: /^Битрикс24/ }).click();
  const list = page.getByRole('list', { name: 'Уведомления Битрикс24' });
  await expect(list).toContainText('Приглашение на встречу «Планёрка»');
  await expect.poll(() => posts).toContainEqual({ action: 'read', ids: [901] });

  await list.getByRole('button', { name: 'Подтвердить участие' }).click();
  const status = page.locator('p[role="status"]');
  await expect(status).toContainText('Подтвердить участие');
  await expect(list).not.toContainText('Планёрка');
  expect(posts).toContainEqual({ action: 'confirm', id: 901, value: 'Y' });

  await list.getByRole('button', { name: 'Ответить' }).click();
  await list.getByLabel('Ответ').fill('Посмотрю сегодня');
  await list.getByRole('button', { name: 'Отправить' }).click();
  await expect(status).toHaveText('Ответ отправлен');
  expect(posts).toContainEqual({ action: 'answer', id: 902, text: 'Посмотрю сегодня' });

  await list
    .getByRole('listitem')
    .filter({ hasText: 'Напоминание о событии' })
    .getByRole('button', { name: 'Удалить уведомление' })
    .click();
  await expect(list).not.toContainText('Напоминание о событии');
  expect(posts).toContainEqual({ action: 'delete', id: 903 });
});

test('меню: у «Сообщений» стоит значок непрочитанных', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'на телефоне меню лежит в выдвижной панели');
  await page.route('**/api/messenger/counters', (route) =>
    route.fulfill({ json: { unread: 4, me: 1 } }),
  );
  await page.goto('/');
  await expect(page.locator('aside nav').getByRole('link', { name: /Сообщения/ })).toContainText(
    '4',
  );
});

test('мессенджер: набор текста шлёт сигнал «печатает» не чаще раза в несколько секунд', async ({
  page,
}) => {
  const chat = await openDmitry(page);
  const signals: unknown[] = [];
  page.on('request', (request) => {
    if (request.url().endsWith('/api/messenger/typing')) signals.push(request.postDataJSON());
  });
  await chat.getByLabel('Сообщение', { exact: true }).pressSequentially('Привет, как дела?');
  await expect.poll(() => signals.length).toBe(1);
  expect(signals[0]).toEqual({ dialogId: '2' });
});

test('событие из очереди портала звенит внутри приложения', async ({ page, testDb }) => {
  await page.addInitScript(() => {
    // Пушей в браузер больше нет: сигнал — звук (AudioContext) внутри приложения.
    let chimes = 0;
    class FakeAudioContext {
      currentTime = 0;
      destination = {};
      resume() {
        chimes += 1;
      }
      createOscillator() {
        return {
          frequency: { value: 0 },
          connect: () => ({}),
          start: () => {},
          stop: () => {},
        };
      }
      createGain() {
        return {
          gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} },
          connect: (node: unknown) => node,
        };
      }
    }
    const scope = window as unknown as {
      AudioContext: unknown;
      __chimes: () => number;
    };
    scope.AudioContext = FakeAudioContext;
    scope.__chimes = () => chimes;
    localStorage.setItem('bitrix-flow-chat-notify', '1');
    // Обычное сообщение звенит только в режиме «на все»: по умолчанию звенят упоминания.
    localStorage.setItem('bitrix-flow-chat-notify-mode', 'all');
  });
  await page.goto('/');
  await settle(page);

  // Событие кладёт в очередь поллер сервера; здесь его заменяет запись в events_stream.
  // SSE отдаёт только события новее своего курсора, а курсор ставится при подключении:
  // запись, сделанная раньше, потерялась бы, поэтому повторяем с новым номером сообщения.
  const client = new MongoClient(process.env.TEST_MONGO_URL || 'mongodb://127.0.0.1:27018');
  const chimes = () =>
    page.evaluate(() => (window as unknown as { __chimes: () => number }).__chimes());
  try {
    const db = client.db(testDb);
    const token = await db.collection('user_tokens').findOne({});
    for (let attempt = 0; attempt < 8 && !(await chimes()); attempt++) {
      await db.collection('events_stream').insertOne({
        member_id: token?.member_id,
        // События чата личные: SSE отдаёт их только своему человеку (в моке это id 1).
        user_id: '1',
        event: {
          type: 'messenger',
          kind: 'add',
          dialogId: '2',
          chatId: 2,
          messageId: 900 + attempt,
          authorId: 2,
          author: 'Дмитрий Соколов',
          chat: 'Дмитрий Соколов',
          text: 'Посмотришь ревью?',
          muted: false,
          at: new Date().toISOString(),
        },
        created_at: new Date(),
      });
      await page.waitForTimeout(1500);
    }
  } finally {
    await client.close();
  }
  await expect.poll(chimes).toBeGreaterThanOrEqual(1);
});
test('мессенджер: звук уведомлений выбирается в меню, по умолчанию на упоминания', async ({
  page,
}) => {
  await openDmitry(page);
  const bell = page.getByRole('button', { name: /^Звук уведомлений/ });
  // По умолчанию звенят упоминания: так новичок не пропустит, что его позвали.
  await expect(bell).toHaveAccessibleName('Звук уведомлений: Только упоминания');
  await bell.click();
  // Нажатие только открывает меню и ничего не меняет; у меню видна подпись,
  // фокус стоит на выбранном пункте, а не на первом.
  await expect(bell).toHaveAccessibleName('Звук уведомлений: Только упоминания');
  const menu = page.getByRole('menu', { name: 'Звук уведомлений' });
  await expect(menu.getByText('Звук уведомлений')).toBeVisible();
  const mentions = page.getByRole('menuitemradio', { name: 'Только упоминания' });
  await expect(mentions).toHaveAttribute('aria-checked', 'true');
  await expect(mentions).toBeFocused();
  await page.getByRole('menuitemradio', { name: 'Без звука' }).click();
  await expect(bell).toHaveAccessibleName('Звук уведомлений: Без звука');
  await bell.click();
  await expect(page.getByRole('menuitemradio', { name: 'Без звука' })).toBeFocused();
  await page.getByRole('menuitemradio', { name: 'На все сообщения' }).click();
  await expect(bell).toHaveAccessibleName('Звук уведомлений: На все сообщения');
});
test('мессенджер: у файлов видны имена, голосовое подписано и ускоряется', async ({ page }) => {
  const chat = await openDmitry(page);
  await expect(chat.getByText('фото.jpg - 5 КБ')).toBeVisible();
  await expect(chat.getByText('Голосовое сообщение', { exact: true })).toBeVisible();
  // Свой плеер вместо нативного: кнопка и перемотка в палитре приложения.
  await expect(chat.getByRole('button', { name: 'Воспроизвести' }).first()).toBeVisible();
  await expect(chat.getByRole('slider', { name: 'Перемотка' }).first()).toBeVisible();
  await chat.getByRole('button', { name: 'Скорость воспроизведения 1×' }).click();
  await expect(chat.getByRole('button', { name: 'Скорость воспроизведения 1.5×' })).toBeVisible();
});

test(
  'мессенджер: после обновления страницы открывается тот же диалог',
  { tag: '@mobile' },
  async ({ page }) => {
    const chat = await openDmitry(page);
    await expect(page).toHaveURL(/\?dialog=2$/);
    await page.reload();
    await expect(chat).toContainText('Посмотришь ревью?');
    await expect(chat.getByRole('heading', { name: 'Дмитрий Соколов' })).toBeVisible();

    // Диалог, которого нет на первой странице списка, подгружается отдельным запросом.
    await page.goto('/messenger?dialog=chat777');
    await expect(chat.getByRole('heading', { name: 'Старый чат' })).toBeVisible();
  },
);

test('мессенджер: присутствие по свежей активности и статусу, а не по одному статусу', async ({
  page,
}) => {
  await page.goto('/messenger');
  const list = page.getByRole('region', { name: 'Диалоги' });
  const row = (name: string) => list.getByRole('listitem').filter({ hasText: name });
  await expect(row('Дмитрий Соколов').getByRole('img', { name: 'В сети' })).toBeVisible();
  await expect(row('Иван Петров').getByRole('img', { name: 'Не беспокоить' })).toBeVisible();
  await expect(row('Ольга Лис').getByRole('img', { name: 'Отошёл' })).toBeVisible();
  // У Марии статус «online», как у всех в Битриксе, но активность давняя: точки нет.
  await expect(row('Мария Орлова')).toBeVisible();
  await expect(
    row('Мария Орлова').getByRole('img', { name: /В сети|Не беспокоить|Отошёл/ }),
  ).toHaveCount(0);
});

test('мессенджер: в шапке видно, где человек, или когда он был в сети', async ({ page }) => {
  await page.goto('/messenger');
  const list = page.getByRole('region', { name: 'Диалоги' });
  const chat = page.getByRole('region', { name: 'Переписка' });
  const open = async (name: string) => {
    const back = page.getByRole('button', { name: 'К списку диалогов' });
    if (await back.isVisible()) await back.click();
    await list
      .getByRole('button', { name: new RegExp(name) })
      .first()
      .click();
  };
  await open('Дмитрий Соколов');
  await expect(chat.getByText('в сети', { exact: true })).toBeVisible();
  await open('Иван Петров');
  await expect(chat.getByText('не беспокоить', { exact: true })).toBeVisible();
  await open('Ольга Лис');
  await expect(chat.getByText('отошла', { exact: true })).toBeVisible();
  await open('Мария Орлова');
  await expect(chat.getByText(/^Была в сети 26 февр/)).toBeVisible();
});

test('мессенджер: в группе рядом с автором и в списке упоминаний стоит точка присутствия', async ({
  page,
}) => {
  await page.goto('/messenger');
  await page
    .getByRole('region', { name: 'Диалоги' })
    .getByRole('button', { name: /Разработка API v2/ })
    .click();
  const chat = page.getByRole('region', { name: 'Переписка' });
  await expect(chat.getByText('Привет, команда')).toBeVisible();
  await expect(chat.getByRole('img', { name: 'В сети' })).toBeVisible();

  const field = chat.getByLabel('Сообщение', { exact: true });
  await field.click();
  await field.pressSequentially('@Дми');
  await expect(
    chat.getByRole('option', { name: /Дмитрий Соколов/ }).getByRole('img', { name: 'В сети' }),
  ).toBeVisible();
});

test('мессенджер: диалог закрепляется кнопкой в шапке', { tag: '@mobile' }, async ({ page }) => {
  const chat = await openDmitry(page);
  const list = page.getByRole('region', { name: 'Диалоги' });
  // На телефоне список прячется за открытым чатом.
  const back = page.getByRole('button', { name: 'К списку диалогов' });
  const mobile = await back.isVisible();
  if (mobile) await back.click();
  // Дмитрий и так первый по дате: закрепляем группу ниже, чтобы порядок изменился.
  await list.getByRole('button', { name: /Разработка API v2/ }).click();
  // Название диалога видно в шапке и на телефоне: раньше кнопки вытесняли его целиком.
  await expect(chat.getByRole('heading', { name: 'Разработка API v2' })).toBeVisible();
  if (mobile) {
    // На телефоне чат на весь экран, без шапки страницы; закреп живёт в меню строки списка.
    await expect(page.getByRole('heading', { name: 'Сообщения', exact: true })).toBeHidden();
    await back.click();
    const row = list.getByRole('listitem').filter({ hasText: 'Разработка API v2' });
    // Кнопки меню в строке не видно, его открывает долгое нажатие, а чат при этом не открывается.
    const box = (await row.boundingBox())!;
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x: box.x + 80, y: box.y + box.height / 2 }],
    });
    await expect(page.getByRole('menuitem', { name: 'Закрепить' })).toBeVisible();
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect(row).toBeVisible();
    await page.getByRole('menuitem', { name: 'Закрепить' }).click();
  } else {
    await chat.getByRole('button', { name: 'Закрепить диалог' }).click();
    await expect(chat.getByRole('button', { name: 'Открепить диалог' })).toBeVisible();
  }
  await expect(list.getByRole('listitem').first()).toContainText('Разработка API v2');
});

test('мессенджер: пересылка сообщения с файлами идёт через сервер', async ({ page }) => {
  const chat = await openDmitry(page);
  const forwards: unknown[] = [];
  page.on('request', (request) => {
    if (request.url().endsWith('/api/messenger/forward')) forwards.push(request.postDataJSON());
  });
  await (await bubble(chat, 'Сообщение 59')).getByRole('button', { name: 'Переслать' }).click();
  await page
    .getByRole('dialog', { name: 'Переслать в чат' })
    .getByRole('button', { name: /Разработка API v2/ })
    .click();
  await expect(chat.getByRole('status').filter({ hasText: 'Переслано' })).toBeVisible();
  expect(forwards).toHaveLength(1);
  expect(forwards[0]).toMatchObject({
    fromDialogId: '2',
    toDialogId: 'chat20',
    files: [{ id: 501, name: 'схема.png' }, { id: 502 }],
  });
});

test('мессенджер: администратор группы удаляет чужие сообщения, pdf открывается в новой вкладке', async ({
  page,
}) => {
  await page.goto('/messenger');
  await page
    .getByRole('region', { name: 'Диалоги' })
    .getByRole('button', { name: /Разработка API v2/ })
    .click();
  const chat = page.getByRole('region', { name: 'Переписка' });
  // Привет, команда написал Дмитрий; роль в группе «владелец»: удалить можно.
  await (await bubble(chat, 'Привет, команда')).getByRole('button', { name: 'Удалить' }).click();
  await expect(page.getByRole('alertdialog')).toBeVisible();
  await page.getByRole('button', { name: 'Отмена' }).click();

  const dmitry = await openDmitry(page);
  await expect(
    dmitry.getByRole('link', { name: 'Открыть договор.pdf в новой вкладке' }),
  ).toHaveAttribute('href', /fileId=504/);
  await expect(
    dmitry.getByRole('link', { name: 'Открыть договор.pdf в новой вкладке' }),
  ).toHaveAttribute('target', '_blank');
});

test('мессенджер: чат из людей переименовывается, пополняется и покидается', async ({ page }) => {
  await page.goto('/messenger');
  const list = page.getByRole('region', { name: 'Диалоги' });
  await list.getByRole('button', { name: /Архивный чат/ }).click();
  const chat = page.getByRole('region', { name: 'Переписка' });
  const calls: Record<string, unknown>[] = [];
  page.on('request', (request) => {
    if (request.url().endsWith('/api/messenger/chat')) calls.push(request.postDataJSON());
  });

  await chat.getByRole('button', { name: 'Настройки чата' }).click();
  const modal = page.getByRole('dialog', { name: 'Настройки чата' });
  await expect(modal.getByRole('list', { name: 'Участники чата' })).toContainText(
    'Дмитрий Соколов',
  );

  await modal.getByLabel('Описание').fill('Архив переписки');
  await modal.getByRole('button', { name: 'Сохранить описание' }).click();
  await expect(modal.getByRole('status')).toHaveText('Описание сохранено');
  await modal.getByRole('radio', { name: 'Цвет mint' }).click();
  await expect(modal.getByRole('radio', { name: 'Цвет mint' })).toHaveAttribute(
    'aria-checked',
    'true',
  );

  await modal.getByLabel('Название').fill('Новый архив');
  await modal.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await expect(chat.getByRole('heading', { name: 'Новый архив' })).toBeVisible();

  await chat.getByRole('button', { name: 'Настройки чата' }).click();
  await modal.getByLabel('Добавить участника').fill('Анн');
  await modal
    .getByRole('list', { name: 'Кого добавить' })
    .getByRole('button', { name: /Анна Новикова/ })
    .click();
  // Владелец чата я: рядом со мной подпись, у остальных кнопка передачи владения.
  await expect(modal.getByRole('list', { name: 'Участники чата' })).toContainText('владелец');
  await modal.getByRole('button', { name: 'Сделать владельцем: Дмитрий Соколов' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Передать' }).click();
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  await modal.getByRole('button', { name: 'Исключить Дмитрий Соколов' }).click();
  await modal.getByRole('button', { name: 'Выйти из чата' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Выйти' }).click();
  await expect(list.getByRole('button', { name: /Новый архив/ })).toHaveCount(0);

  expect(calls).toEqual([
    { dialogId: 'chat22', action: 'describe', description: 'Архив переписки' },
    { dialogId: 'chat22', action: 'color', color: 'MINT' },
    { dialogId: 'chat22', action: 'rename', title: 'Новый архив' },
    { dialogId: 'chat22', action: 'add', userIds: [5] },
    { dialogId: 'chat22', action: 'owner', userId: 2 },
    { dialogId: 'chat22', action: 'remove', userId: 2 },
    { dialogId: 'chat22', action: 'leave' },
  ]);
});

test('мессенджер: чат, которого нет в списке, находится по названию на портале', async ({
  page,
}) => {
  await page.goto('/messenger');
  const list = page.getByRole('region', { name: 'Диалоги' });
  await list.getByLabel('Поиск по диалогам').fill('Старый');
  await expect(list.getByRole('list', { name: 'Найдено на портале' })).toContainText(
    'Старый архив',
  );
  await list.getByRole('list', { name: 'Найдено на портале' }).getByRole('button').click();
  await expect(
    page.getByRole('region', { name: 'Переписка' }).getByRole('heading', { name: 'Старый архив' }),
  ).toBeVisible();
});

test('сводка по проектам и список задач выгружаются в CSV', async ({ page }) => {
  await page.goto('/projects-summary');
  await expect(page.getByRole('heading', { name: 'Сводка по проектам', level: 1 })).toBeVisible();
  // Кнопка оживает, когда в таблице есть строки.
  await expect(page.getByRole('button', { name: /CSV/ })).toBeEnabled();
  const summary = page.waitForEvent('download');
  await page.getByRole('button', { name: /CSV/ }).click();
  const summaryFile = readFileSync((await (await summary).path())!, 'utf8');
  expect(summaryFile.startsWith('\uFEFF"Проект";"Участников"')).toBe(true);
  expect(summaryFile).toContain('"Разработка API v2"');

  await page.goto('/all-tasks');
  await settle(page);
  const grid = page.waitForEvent('download');
  await page.getByRole('button', { name: /CSV/ }).first().click();
  const gridFile = readFileSync((await (await grid).path())!, 'utf8');
  expect(gridFile).toContain('"Перевести справочники на GraphQL"');
});

test('мессенджер: кнопка открывает диалог в самом Битриксе, где есть звонки', async ({ page }) => {
  const chat = await openDmitry(page);
  await expect(chat.getByRole('link', { name: /Открыть диалог в Битриксе/ })).toHaveAttribute(
    'href',
    'https://mock.bitrix24.ru/online/?IM_DIALOG=2',
  );
});

test('мессенджер: действия над сообщением достижимы с клавиатуры', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'на телефоне клавиатуры нет');
  const chat = await openDmitry(page);
  const message = chat
    .getByText('Сообщение 54', { exact: true })
    .locator('xpath=ancestor::div[contains(@class,"group")][1]');
  await message.evaluate((element) => element.scrollIntoView({ block: 'center' }));
  // На сообщение можно встать клавишей Tab: панель действий показывается по фокусу,
  // а не только по наведению мыши.
  await message.focus();
  await expect(message.getByRole('button', { name: 'Ответить' })).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(message.getByRole('button', { name: 'Ответить' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(chat.getByText(/^Ответ для Дмитрий Соколов/)).toBeVisible();
  // Escape в поле отменяет ответ и не уводит фокус из переписки.
  await expect(chat.getByLabel('Сообщение', { exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(chat.getByText(/^Ответ для/)).toHaveCount(0);
});

test('мессенджер: просмотрщик держит фокус внутри и возвращает его при закрытии', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'на телефоне клавиатуры нет');
  const chat = await openDmitry(page);
  const photo = chat
    .getByRole('button')
    .filter({ has: page.getByRole('img', { name: 'фото.jpg' }) });
  await photo.focus();
  await page.keyboard.press('Enter');
  const viewer = page.getByRole('dialog', { name: 'Просмотр: фото.jpg' });
  await expect(viewer).toBeVisible();
  // Серия Tab не выводит фокус за пределы просмотрщика.
  for (let step = 0; step < 8; step++) {
    await page.keyboard.press('Tab');
    expect(await viewer.evaluate((element) => element.contains(document.activeElement))).toBe(true);
  }
  await page.keyboard.press('Escape');
  await expect(viewer).toHaveCount(0);
  await expect(photo).toBeFocused();
});

test(
  'английский включается переключателем и переживает перезагрузку',
  { tag: '@mobile' },
  async ({ page, context }) => {
    await page.goto('/all-tasks');
    await settle(page);
    const english = page.getByRole('button', { name: 'EN', exact: true });
    // На мобильном боковая панель спрятана за кнопкой меню.
    if (!(await page.getByRole('button', { name: 'Профиль и настройки' }).isVisible()))
      await page.getByRole('button', { name: 'Открыть меню' }).click();
    // Переключатель языка лежит в панели профиля.
    await page.getByRole('button', { name: 'Профиль и настройки' }).click();
    await english.click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page.getByText('All tasks').and(page.locator(':visible')).first()).toBeVisible();
    await page.reload();
    await expect(page).toHaveTitle('All tasks — BitrixFlow');
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page.getByText('All tasks').and(page.locator(':visible')).first()).toBeVisible();
    await context.clearCookies({ name: 'bitrix-flow-locale' });
  },
);

test('мессенджер: задача создаётся из реплики с цитатой и названием из первой строки', async ({
  page,
}) => {
  const chat = await openDmitry(page);
  await (
    await bubble(chat, 'Сообщение 54')
  )
    .getByRole('button', { name: 'Создать задачу' })
    .click();
  const dialog = page.getByRole('dialog', { name: 'Новая задача' });
  await expect(dialog.getByLabel('Название', { exact: true })).toHaveValue('Сообщение 54');
  await expect(dialog.getByLabel('Описание', { exact: true })).toHaveValue(
    /Дмитрий Соколов, .*:\nСообщение 54/,
  );
  await dialog.getByRole('button', { name: 'Отмена' }).click();
  await expect(page.getByRole('dialog', { name: 'Новая задача' })).toHaveCount(0);
});

test('учётные записи: вошедший через Битрикс виден, блокируется и удаляется', async ({
  page,
  testDb,
}) => {
  // Учётка появляется сама при первом входе через Битрикс: кладём такую в базу.
  const client = new MongoClient(process.env.TEST_MONGO_URL || 'mongodb://127.0.0.1:27018');
  try {
    const db = client.db(testDb);
    const token = await db.collection('user_tokens').findOne({});
    await db.collection('app_users').deleteMany({ username: 'b24-77' });
    await db.collection('app_users').insertOne({
      username: 'b24-77',
      password_hash: '',
      role: 'user',
      blocked: false,
      created_at: new Date(),
      bitrix_member_id: token?.member_id,
      bitrix_user_id: '77',
      display_name: 'Иван Петров',
    });
  } finally {
    await client.close();
  }

  await page.goto('/accounts');
  await expect(page.getByRole('heading', { name: 'Учётные записи' })).toBeVisible();
  // Создавать учётки руками и задавать пароли больше нечем.
  await expect(page.getByRole('button', { name: 'Добавить' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Сбросить пароль' })).toHaveCount(0);
  const row = page.getByRole('listitem').filter({ hasText: 'Иван Петров' });
  await expect(row).toContainText('Битрикс: #77');

  await row.getByRole('button', { name: 'Заблокировать' }).click();
  await expect(row.getByText('Заблокирован')).toBeVisible();

  // Себя заблокировать нельзя: сервер отказывает, и это видно словами.
  const me = page.getByRole('listitem').filter({ hasText: 'tester' });
  await me.getByRole('button', { name: 'Заблокировать' }).click();
  await expect(page.getByText('Себя заблокировать, удалить или лишить прав нельзя.')).toBeVisible();
  await expect(me.getByText('Заблокирован')).toHaveCount(0);

  await row.getByRole('button', { name: 'Удалить' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Удалить' }).click();
  await expect(row).toHaveCount(0);
});

test('админка показывает фоновые процессы и упавшие события портала', async ({ page, testDb }) => {
  const client = new MongoClient(process.env.TEST_MONGO_URL || 'mongodb://127.0.0.1:27018');
  try {
    const db = client.db(testDb);
    await db.collection('task_sync_jobs').deleteMany({ task_id: '9901' });
    await db.collection('task_sync_jobs').insertOne({
      member_id: 'x',
      task_id: '9901',
      event: 'ONTASKUPDATE',
      status: 'failed',
      attempts: 8,
      created_at: new Date(),
      failed_at: new Date(),
      last_error: 'Error: Исчерпан выделенный дисковый ресурс.<br>',
    });
  } finally {
    await client.close();
  }

  await page.goto('/admin');
  await expect(page.getByRole('heading', { name: 'Админка' })).toBeVisible();
  // В mock-режиме поллеров нет: это не сбой, а «нет данных».
  await expect(page.getByText('Mock-режим, выключен')).toBeVisible();
  // Упавшее за сутки событие красит плитку очереди и видно строкой с задачей и ошибкой.
  await expect(page.getByText('Есть упавшие за сутки')).toBeVisible();
  const row = page.getByRole('row').filter({ hasText: '#9901' });
  await expect(row).toContainText('Исчерпан выделенный дисковый ресурс.');
  await expect(row.getByRole('link', { name: '#9901' })).toHaveAttribute(
    'href',
    '/all-tasks?task=9901',
  );
});

test('поиск: слово в названии выделяется, лишнее слово ничего не находит', async ({ page }) => {
  await page.goto('/search?q=graphql');
  const first = page.getByRole('heading', { level: 2 }).first();
  await expect(first).toContainText('GraphQL');
  await expect(first.locator('mark').first()).toHaveText(/graphql/i);
  // Слова из запроса, которых нет ни в одном поле, ничего не находят.
  await page.getByLabel('Поиск задач по названию').fill('zzzqx');
  await expect(page.getByText('не найдены')).toBeVisible();
});

test(
  'аналитика часов не рендерит больше 100 строк за раз',
  { tag: '@mobile' },
  async ({ page, isMobile }) => {
    const rows = Array.from({ length: 150 }, (_, index) => ({
      month: '2026-03',
      projectId: '10',
      userId: String((index % 3) + 1),
      taskId: `${1000 + Math.floor(index / 3)}`,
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
          projectPlans: { '10': 150 },
          collectedAt: null,
          taskTags: {},
          projectClasses: {},
          projectClassSince: {},
        },
      }),
    );
    await page.goto('/analytics?from=2026-03-01&to=2026-03-31&project=10&by=user');
    const detail = page.getByRole(isMobile ? 'list' : 'table', { name: 'Детализация часов' });
    await expect(detail).toBeVisible();
    await expect(isMobile ? detail.getByRole('link') : detail.locator('tbody tr')).toHaveCount(100);
    const more = detail.locator('..').getByRole('button', { name: /Показать ещё/ });
    await expect(more).toBeVisible();
    await more.click();
    await expect(detail.getByRole('link', { name: /Задача аналитики 150/ })).toBeVisible();
  },
);

test(
  'аналитика часов делит часы по классам и фильтрует по клику на плитку',
  { tag: '@mobile' },
  async ({ page, isMobile, testDb }) => {
    // Класс проекта раскладывает теги по задачам, и они остаются после теста: десктоп и
    // телефон гоняют его в одной базе. Возвращаем бэклог к сиду: без класса и без тегов.
    const client = new MongoClient(process.env.TEST_MONGO_URL || 'mongodb://127.0.0.1:27018');
    try {
      const db = client.db(testDb);
      await db
        .collection('task_mirror')
        .updateMany({ 'data.group.id': '12' }, { $set: { 'data.tags': [] } });
      await db.collection('projects').updateMany({ id: '12' }, { $unset: { keywords: '' } });
      // Память о сменах класса — тоже часть сида: мобильный проект наследует базу
      // после десктопного, и без сброса периодов класс считался бы «с начала времён».
      await db.collection('project_class_periods').deleteMany({ projectId: '12' });
    } finally {
      await client.close();
    }
    // Период из URL: сид кладёт списания на две недели вокруг 2026-03-02.
    await page.goto('/analytics?from=2026-02-23&to=2026-03-08');
    await expect(page.getByRole('heading', { name: 'Аналитика часов', level: 1 })).toBeVisible();
    const unassigned = page.getByRole('button', { name: /Нераспределено/ }).first();
    await expect(unassigned).toContainText('3,5 ч');
    await expect(page.getByRole('button', { name: /Коммерческие/ }).first()).toContainText('16 ч');

    // На телефоне вместо таблиц карточки и список: в таблице часы уезжали за правый край.
    const role = isMobile ? 'list' : 'table';
    const pivot = page.getByRole(role, { name: 'Проекты по классам' }).first();
    const detail = page.getByRole(role, { name: 'Детализация часов' }).first();
    const apiRow = isMobile
      ? pivot.getByRole('listitem', { name: 'Разработка API v2' })
      : pivot.getByRole('row', { name: /Разработка API v2/ });

    // План API v2: подзадача 103 (2 ч) заменяет оценку родителя 101, плюс 102 (4 ч).
    await expect(apiRow).toContainText('+10');
    await expect(page.getByText('Данные на 09.03, 02:00')).toBeVisible();

    // «Обновить» забирает часы из портала заново, а не только перечитывает отчёт.
    const refresh = page.waitForRequest(
      (request) => request.url().endsWith('/api/analytics/hours') && request.method() === 'POST',
    );
    await page.getByRole('button', { name: 'Обновить' }).click();
    await refresh;
    await expect(unassigned).toContainText('3,5 ч');
    await expect(page.getByText(/Не удалось забрать/)).toHaveCount(0);

    await unassigned.click();
    await expect(page).toHaveURL(/class=unassigned/);
    await expect(detail).toContainText('Внутренний бэклог');
    await expect(detail).not.toContainText('Разработка API v2');

    // Класс ставится прямо из детализации: селект пишет тег задачи в Битрикс.
    await detail
      .getByRole('button', { name: /Внутренний бэклог/ })
      .first()
      .click();
    // Детализация идёт проект, исполнитель, задачи: задача в листе, под исполнителем.
    await detail
      .getByRole('button', { name: /Анна Кузнецова/ })
      .first()
      .click();
    await expect(detail).toContainText('Обновить зависимости');
    const pick = detail.getByRole('combobox').first();
    await expect(pick).toHaveAttribute('data-value', '');
    const update = page.waitForRequest(
      (request) =>
        request.url().includes('tasks.task.update') &&
        (request.postData() || '').includes(encodeURIComponent('часы-внутреннее')),
    );
    await choose(page, pick, 'internal');
    await update;
    await expect(pick).toBeEnabled();
    await expect(page.getByText(/Не удалось поставить класс/)).toHaveCount(0);

    // Число класса в сводной ведёт к раскрытым задачам за ним.
    await unassigned.click();
    await expect(page).not.toHaveURL(/class=/);

    // Класс проекта действует «с даты»: смена идёт после подтверждения в набором диалоге.
    const confirm = page.getByRole('alertdialog');
    const confirmChange = async () => {
      await confirm.getByRole('button', { name: 'Продолжить' }).click();
      await expect(confirm).toHaveCount(0);
    };
    const backlogClass = page.getByRole('combobox', { name: 'Класс проекта Внутренний бэклог' });
    const internal = page.getByRole('button', { name: /Внутренняя разработка/ }).first();
    await choose(page, backlogClass, 'internal');
    await confirmChange();
    await expect(internal).toContainText('3,5 ч');
    await expect(unassigned).toContainText('0 ч');
    await choose(page, backlogClass, '');
    await confirmChange();
    await expect(internal).toContainText('3,5 ч');
    await expect(unassigned).toContainText('0 ч');

    await apiRow
      .getByRole('button', { name: isMobile ? /Коммерческие\s*16/ : '16', exact: !isMobile })
      .last()
      .click();
    await expect(page).toHaveURL(/project=10&class=commercial|class=commercial&project=10/);
    const taskLink = detail.getByRole('link').first();
    await expect(taskLink).toHaveAttribute('href', /\/all-tasks\?task=/);
    // Четыре задачи: на телефоне ссылка это вся строка, в таблице ссылки у названия и у часов.
    await expect(detail.getByRole('link')).toHaveCount(isMobile ? 4 : 8);

    // Сумма группы сворачивает группу так же, как стрелка.
    if (isMobile) await detail.getByRole('button', { name: /Разработка API v2/ }).click();
    else await detail.getByRole('row').nth(1).getByRole('button').last().click();
    await expect(detail.getByRole('link')).toHaveCount(0);

    // Итог класса включает фильтр класса по всем проектам.
    if (isMobile)
      await pivot.getByRole('listitem', { name: 'Итого' }).getByRole('button').first().click();
    else await pivot.locator('tfoot').getByRole('button').first().click();
    await expect(page).not.toHaveURL(/project=/);
    await expect(page).toHaveURL(/class=commercial/);

    // Быстрый период ставит обе даты: прошлый месяц целиком, с первого по последнее число.
    const previous = page.getByRole('button', { name: 'Прошлый месяц', exact: true });
    await previous.click();
    await expect(page).toHaveURL(/from=\d{4}-\d{2}-01&to=\d{4}-\d{2}-(28|29|30|31)/);
    await expect(previous).toHaveAttribute('aria-pressed', 'true');
  },
);

test('кнопка «Обновить» крутится, пока список перечитывается, и подтверждает итог', async ({
  page,
}) => {
  await page.goto('/all-tasks');
  await settle(page);
  const refresh = page.getByRole('button', { name: 'Обновить список' });
  const reload = page.waitForRequest((request) => request.url().includes('/api/tasks/all'));
  await refresh.click();
  await expect(refresh).toHaveAttribute('aria-busy', 'true');
  await reload;
  await expect(page.getByText('Список обновлён')).toBeVisible();
  await expect(refresh).toBeEnabled();
});

test(
  'дашборды: несколько своих экранов создаются, сохраняются и не распирают страницу',
  { tag: '@mobile' },
  async ({ page }, info) => {
    await page.goto('/dashboards');
    await settle(page);

    // Десктоп и телефон идут в одну базу: имена свои на каждый проход, счёт от уже имеющихся.
    const before = await page.getByRole('tab').count();
    // Первый создаётся с пустого экрана, остальные через «+»: имя своё, шаблон пустой.
    const names = Array.from(
      { length: 7 },
      (_, index) => `Экран ${info.project.name} ${index + 1}`,
    );
    const renamed = `Переименован ${info.project.name}`;
    for (const name of names) {
      const plus = page.getByRole('button', { name: 'Новый дашборд' });
      if (await plus.count()) await plus.click();
      await page.getByRole('radio', { name: /Пустой/ }).click();
      await page.getByLabel('Название').fill(name);
      await page.getByRole('button', { name: 'Создать дашборд' }).click();
      await expect(page.getByRole('tab', { name, exact: true })).toHaveAttribute(
        'aria-selected',
        'true',
      );
    }

    // Семь вкладок прокручиваются внутри ленты: страница не шире экрана, иначе на
    // телефоне окно создания уезжало вправо и кнопку было не нажать.
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
    await expect(page.getByRole('tab', { name: names[6], exact: true })).toBeInViewport();

    // Виджет в своём дашборде и новое имя переживают перезагрузку.
    await page.getByRole('button', { name: 'Добавить виджет' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Сохранить' }).click();
    await expect(page.getByRole('dialog')).toBeHidden();
    await page.getByRole('button', { name: 'Действия с дашбордом' }).click();
    await page.getByRole('menuitem', { name: 'Название и описание' }).click();
    await page.getByRole('dialog').getByLabel('Название').fill(renamed);
    await page.getByRole('dialog').getByRole('button', { name: 'Сохранить' }).click();
    await expect(page.getByRole('tab', { name: renamed, exact: true })).toBeVisible();

    await page.reload();
    await settle(page);
    await expect(page.getByRole('tab')).toHaveCount(before + 7);
    await expect(page.getByRole('tab', { name: renamed, exact: true })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(page.getByRole('button', { name: 'Добавить виджет' })).toHaveCount(0);
    await page.getByRole('tab', { name: names[0], exact: true }).click();
    await expect(page.getByRole('button', { name: 'Добавить виджет' })).toBeVisible();

    // Удаление спрашивает и убирает ровно один экран.
    await page.getByRole('button', { name: 'Действия с дашбордом' }).click();
    await page.getByRole('menuitem', { name: 'Удалить' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Удалить' }).click();
    await page.reload();
    await settle(page);
    await expect(page.getByRole('tab')).toHaveCount(before + 6);
    await expect(page.getByRole('tab', { name: names[0], exact: true })).toHaveCount(0);
  },
);

test('сроки проекта видны в шапке и правятся в настройках', async ({ page }) => {
  await page.goto('/projects/10');
  await settle(page);
  await expect(page.getByRole('button', { name: '1 февр. → 30 апр. 2026 г.' })).toBeVisible();

  await page.goto('/projects/11');
  await settle(page);
  await page.getByRole('button', { name: 'Настройки проекта' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Дата начала').fill('01092026');
  await dialog.getByLabel('Дата окончания').fill('31082026');
  await dialog.getByRole('button', { name: 'Сохранить' }).click();
  await expect(dialog.getByRole('alert')).toHaveText(
    'Дата окончания не может быть раньше даты начала.',
  );

  await dialog.getByLabel('Дата окончания').fill('31122026');
  await dialog.getByRole('button', { name: 'Сохранить' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('button', { name: '1 сент. → 31 дек. 2026 г.' })).toBeVisible();
});

test('переносы сроков: перенос из чата задачи виден в отчёте', async ({ page, testDb }) => {
  const client = new MongoClient(process.env.TEST_MONGO_URL || 'mongodb://127.0.0.1:27018');
  try {
    const db = client.db(testDb);
    const token = await db.collection('user_tokens').findOne({});
    const link = '[URL=/workgroups/group/10/tasks/task/view/101/?chatAction=changeDeadline]';
    await db.collection('notifications').insertMany(
      ['901', '902'].map((messageId) => ({
        member_id: token?.member_id,
        type: 'comment_added',
        taskId: '101',
        messageId,
        projectId: '10',
        message: `[USER=2]Мария[/USER] изменила крайний срок задачи на ${link}[TIMESTAMP=4102444800 FORMAT=LONG_DATE_FORMAT][/URL]`,
        created_at: new Date(),
      })),
    );
  } finally {
    await client.close();
  }
  await page.goto('/reports/shifts');
  const row = page.getByRole('row', { name: /Перевести справочники на GraphQL/ }).first();
  await expect(row).toBeVisible();
  await expect(row).toContainText('2');
  await page.getByRole('button', { name: /Перенесены повторно/ }).click();
  await expect(row).toBeVisible();
  // База потока общая: оставленные записи попадали в снимок страницы уведомлений.
  const cleanup = new MongoClient(process.env.TEST_MONGO_URL || 'mongodb://127.0.0.1:27018');
  try {
    await cleanup
      .db(testDb)
      .collection('notifications')
      .deleteMany({ messageId: { $in: ['901', '902'] } });
  } finally {
    await cleanup.close();
  }
});

test('закрытые без списаний: отчёт открывается из меню', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'меню на телефоне в выдвижной панели');
  await page.goto('/');
  const nav = page.locator('aside nav');
  await nav.getByRole('button', { name: 'Контроль' }).click();
  await nav.getByRole('link', { name: 'Закрыты без списаний' }).click();
  await expect(page).toHaveURL(/\/reports\/untracked/);
  await expect(page.getByRole('heading', { name: 'Закрыты без списаний' })).toBeVisible();
});

test('недельная сводка: админ выбирает групповой чат и время', async ({ page, testDb }) => {
  await page.goto('/settings');
  await expect(page.getByRole('heading', { name: 'Недельная сводка' })).toBeVisible();
  await expect(page.getByText('Как выглядит сводка сейчас')).toBeVisible();
  await page.getByRole('button', { name: 'В групповой чат' }).click();
  await page.getByLabel('Номер чата').fill('1234');
  await page.getByRole('button', { name: 'Сохранить' }).last().click();
  await expect(page.getByText('Настройки сводки сохранены')).toBeVisible();

  const client = new MongoClient(process.env.TEST_MONGO_URL || 'mongodb://127.0.0.1:27018');
  try {
    const saved = await client
      .db(testDb)
      .collection<{ _id: string }>('app_settings')
      .findOne({ _id: 'digest' });
    expect(saved).toMatchObject({ dialogId: 'chat1234', weekday: 1, hour: 9 });
  } finally {
    await client.close();
  }
});

test('настройки часов: служебная учётка и своя норма сохраняются', async ({ page, testDb }) => {
  await page.goto('/settings');
  await expect(page.getByRole('heading', { name: 'Учёт часов' })).toBeVisible();
  // Первый пункт списка это подсказка «Добавить…» с пустым значением.
  await page.getByRole('combobox', { name: 'Добавить учётку' }).click();
  await page.getByRole('option').nth(1).click();
  await page.getByLabel('Порог «ниже нормы», %').fill('70');
  await page.getByRole('combobox', { name: 'Добавить человека' }).click();
  await page.getByRole('option').nth(1).click();
  await page.getByRole('button', { name: 'Сохранить' }).first().click();
  await expect(page.getByText('Настройки часов сохранены')).toBeVisible();

  const client = new MongoClient(process.env.TEST_MONGO_URL || 'mongodb://127.0.0.1:27018');
  try {
    const saved = await client
      .db(testDb)
      .collection<{ _id: string; excludedUserIds?: string[]; perUser?: Record<string, number> }>(
        'app_settings',
      )
      .findOne({ _id: 'hours' });
    expect(saved).toMatchObject({ dailyHours: 8, threshold: 0.7 });
    expect(saved?.excludedUserIds).toHaveLength(1);
    expect(Object.values(saved?.perUser ?? {})).toEqual([4]);
  } finally {
    // База общая для потока: служебная учётка из этого теста убрала бы часы из аналитики
    // в следующих тестах.
    await client.db(testDb).collection<{ _id: string }>('app_settings').deleteOne({ _id: 'hours' });
    await client.close();
  }
});

test('токен MCP: выпуск в настройках, поиск, реестр проектов и отзыв', async ({ page, testDb }) => {
  await page.goto('/settings');
  await expect(page.getByRole('heading', { name: 'Токены MCP' })).toBeVisible();
  // Имя уникальное: seed не чистит токены, и строка прошлого прогона дала бы два совпадения.
  const name = `UI-тест ${Date.now()}`;
  await page.getByLabel('Название токена').fill(name);
  await page.getByRole('button', { name: 'Выпустить токен' }).click();
  const token = (await page.getByText(/^bf_[\w-]{43}$/).textContent()) || '';
  expect(token).toMatch(/^bf_/);

  // Токен работает без куки: так его использует клиент MCP.
  const rpc = (body: object) =>
    page.request.post('/api/mcp', {
      headers: { authorization: `Bearer ${token}`, cookie: '' },
      data: { jsonrpc: '2.0', id: 1, ...body },
    });
  const found = await rpc({
    method: 'tools/call',
    params: { name: 'search_tasks', arguments: { query: 'GraphQL' } },
  });
  expect(JSON.parse((await found.json()).result.content[0].text).tasks[0].title).toContain(
    'GraphQL',
  );

  // Реестр: частичная правка через MCP видна в карточке проекта вместе с историей.
  const tool = async (name: string, args: object) =>
    JSON.parse(
      (await (await rpc({ method: 'tools/call', params: { name, arguments: args } })).json()).result
        .content[0].text,
    );
  const client = new MongoClient(process.env.TEST_MONGO_URL || 'mongodb://127.0.0.1:27018');
  try {
    await tool('update_project_status', {
      project_id: '12',
      status: 'В работе',
      step: 'Разобрать',
    });
    await tool('update_project_status', { project_id: '12', risk: 'Нет владельца' });
    const project = await tool('get_project', { project_id: '12' });
    expect(project.registry).toMatchObject({
      status: 'В работе',
      step: 'Разобрать',
      risk: 'Нет владельца',
    });
    expect(project.history).toHaveLength(2);
    // Удаление снимает запись, но история остаётся и получает событие удаления.
    expect(await tool('delete_project_status', { project_id: '12' })).toEqual({ deleted: '12' });
    const after = await tool('get_project', { project_id: '12' });
    expect(after.registry).toBeNull();
    expect(after.history[0].changes[0]).toMatchObject({ field: 'Запись', to: 'удалена' });
    expect(after.history).toHaveLength(3);
  } finally {
    // Сводка статусов снимается в других тестах: запись проекта 12 их бы сдвинула.
    await client.db(testDb).collection('project_status').deleteOne({ projectId: '12' });
    await client.db(testDb).collection('project_status_history').deleteMany({ projectId: '12' });
    await client.close();
  }

  // Агрегаты: те же цифры, что на экранах отчётов, часов и нагрузки, с подписями вместо кодов.
  const period = { from: '2026-01-01', to: '2026-03-31' };
  const planFact = await tool('report', { kind: 'plan-fact', ...period });
  expect(planFact.tiles[0]).toMatchObject({ name: 'План', value: 22.5 });
  expect(planFact.tables[0].rows[0]).toMatchObject({ state: 'Открыта', deltaShare: '-12.5%' });
  const byProject = planFact.tables[0].byProject as { name: string; count: number }[];
  expect(byProject.reduce((sum, item) => sum + item.count, 0)).toBe(planFact.tables[0].total);
  const byClass = await tool('hours', { ...period, group_by: 'class' });
  expect(byClass.totalHours).toBe(27);
  expect(byClass.groups[0]).toMatchObject({ name: 'коммерция', hours: 16 });
  const plan = await tool('my_plan', { limit: 1 });
  expect(plan[0].total).toBeGreaterThan(1);
  expect(plan[0].tasks).toHaveLength(1);
  const load = await tool('workload', { week: '2026-02-25' });
  expect(load.week).toEqual({ from: '2026-02-23', to: '2026-03-01' });
  expect(load.people[0]).toMatchObject({ name: 'Анна Кузнецова', week: { tasks: 2, hours: 11 } });

  // Строка токена: имя лежит в своём блоке, кнопка отзыва рядом с ним.
  const row = page.getByText(name, { exact: true }).locator('xpath=../..');
  await row.getByRole('button', { name: 'Отозвать' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Отозвать' }).click();
  await expect(page.getByText('Доступ отозван')).toBeVisible();
  expect((await rpc({ method: 'ping' })).status()).toBe(401);
});

test('мессенджер: «Прочитать все» гасит счётчики одним запросом', async ({ page }) => {
  const calls: unknown[] = [];
  page.on('request', (request) => {
    if (request.url().endsWith('/api/messenger/dialog')) calls.push(request.postDataJSON());
  });
  await page.goto('/messenger');
  const list = page.getByRole('region', { name: 'Диалоги' });
  const readAll = list.getByRole('button', { name: 'Прочитать все' });
  await expect(readAll).toBeEnabled();
  await readAll.click();
  await expect(readAll).toBeDisabled();
  expect(calls).toEqual([{ action: 'readAll' }]);
});

test('мессенджер: в открытый раньше чат возврат мгновенный, без ожидания портала', async ({
  page,
}) => {
  const chat = await openDmitry(page);
  const list = page.getByRole('region', { name: 'Диалоги' });
  await list.getByRole('button', { name: /Мария Орлова/ }).click();
  // Ответ на повторную загрузку чата Дмитрия держим 5 секунд: переписка должна показаться
  // из кэша раньше, чем он придёт.
  await page.route('**/api/messenger/messages?dialogId=2*', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 5000));
    await route.continue().catch(() => {});
  });
  await list.getByRole('button', { name: /Дмитрий Соколов/ }).click();
  await expect(chat).toContainText('Посмотришь ревью?', { timeout: 1500 });
});

test('карточка: наблюдение, звук и привязка к CRM', async ({ page }) => {
  await page.goto('/all-tasks');
  await settle(page);
  await page.getByRole('button', { name: 'Перевести справочники на GraphQL' }).first().click();
  const dialog = page.getByRole('dialog');
  const actions = dialog.getByRole('button', { name: 'Действия с задачей' });

  await actions.click();
  await page.getByRole('menuitem', { name: 'Наблюдать', exact: true }).click();
  await actions.click();
  await page.getByRole('menuitem', { name: 'Без уведомлений по задаче' }).click();
  await actions.click();
  await expect(page.getByRole('menuitem', { name: 'Перестать наблюдать' })).toBeVisible();
  await page.getByRole('menuitem', { name: 'Перестать наблюдать' }).click();
  await actions.click();
  await page.getByRole('menuitem', { name: 'Включить уведомления по задаче' }).click();

  // Поиск идёт по сделкам, контактам, компаниям и лидам сразу.
  await dialog.getByRole('textbox', { name: 'Привязать элемент CRM' }).fill('Ромаш');
  await expect(dialog.getByRole('button', { name: 'Контакт: Олег Ромашкин' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Компания: ООО Ромашка' }).click();
  await expect(dialog.getByText('ООО Ромашка')).toBeVisible();
  await dialog.getByRole('button', { name: 'Отвязать ООО Ромашка' }).click();
  await expect(dialog.getByText('ООО Ромашка')).toHaveCount(0);
});

test('карточка: избранное, связанные задачи и история изменений', async ({ page }) => {
  await page.goto('/all-tasks');
  await settle(page);
  await page.getByRole('button', { name: 'Перевести справочники на GraphQL' }).first().click();
  const dialog = page.getByRole('dialog');

  await dialog.getByRole('button', { name: 'Добавить в избранное' }).click();
  await expect(dialog.getByRole('button', { name: 'Убрать из избранного' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Убрать из избранного' }).click();
  await expect(dialog.getByRole('button', { name: 'Добавить в избранное' })).toBeVisible();

  const update = page.waitForRequest(
    (request) =>
      request.url().includes('/api/bitrix/tasks.task.update') &&
      decodeURIComponent(request.postData() || '').includes('"DEPENDS_ON":[1002]'),
  );
  await dialog.getByLabel('Добавить связанную задачу').fill('Apollo');
  await dialog.getByRole('button', { name: '#1002, Настроить Apollo Server' }).click();
  await update;
  await expect(dialog.getByRole('link', { name: '#1002 Настроить Apollo Server' })).toBeVisible();
  await expect(dialog.getByText('Ждёт задач: 1')).toBeVisible();
  await dialog.getByRole('button', { name: 'Убрать связь с #1002' }).click();
  await expect(dialog.getByRole('link', { name: '#1002 Настроить Apollo Server' })).toHaveCount(0);

  await dialog.getByRole('button', { name: 'История изменений' }).click();
  await expect(dialog.getByText('Задача создана')).toBeVisible();
  await expect(dialog.locator('li', { hasText: 'Статус' })).toContainText('Новая → В работе');
  await expect(dialog.locator('li', { hasText: 'Дедлайн' })).toContainText('Дмитрий Соколов');
});

test('счётчик просроченных задач портала виден в меню', async ({ page }) => {
  await page.route('**/api/bitrix/tasks.task.counters.get**', (route) =>
    route.fulfill({
      json: {
        result: {
          expired: { counter: 3 },
          new_comments: { counter: 0 },
          mentioned: { counter: 0 },
        },
      },
    }),
  );
  await page.goto('/all-tasks');
  // «Работа» открыта по умолчанию: счётчик стоит на самом пункте.
  await expect(page.getByRole('link', { name: /Мои задачи\s*3 просрочено/ })).toBeVisible();
  await page.getByRole('button', { name: 'Работа' }).click();
  await expect(page.getByRole('button', { name: /Работа\s*3/ })).toBeVisible();
  await page.getByRole('button', { name: /Работа\s*3/ }).click();
  await expect(page.getByRole('link', { name: /Мои задачи\s*3 просрочено/ })).toBeVisible();
});

test('проект: роли участников и удаление проекта', async ({ page }) => {
  await page.goto('/projects/12');
  await settle(page);
  await page
    .getByRole('button', { name: /участник/ })
    .first()
    .click();
  const list = page.getByRole('list', { name: 'Участники проекта' });
  await expect(list.getByRole('listitem').filter({ hasText: 'Дмитрий Соколов' })).toContainText(
    'модератор',
  );
  // У владельца нет меню: его не удалить и не понизить.
  await expect(
    page.getByRole('button', { name: 'Действия с участником Анна Кузнецова' }),
  ).toHaveCount(0);
  await page.getByRole('button', { name: 'Действия с участником Мария Орлова' }).click();
  await page.getByRole('menuitem', { name: 'Сделать модератором' }).click();
  await expect(list.getByRole('listitem').filter({ hasText: 'Мария Орлова' })).toContainText(
    'модератор',
  );
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: 'Настройки проекта' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Удалить проект' }).click();
  await expect(page.getByRole('alertdialog')).toContainText('Диском со всеми файлами');
  await page.getByRole('alertdialog').getByRole('button', { name: 'Удалить навсегда' }).click();
  await expect(page).toHaveURL(/\/$/);
});

test('проект: страницы сроков грузятся параллельно и сохраняют порядок', async ({ page }) => {
  const requested: number[] = [];
  let releaseSecond = () => {};
  const secondPage = new Promise<void>((resolve) => {
    releaseSecond = resolve;
  });
  await page.route('**/api/tasks/all?**', async (route) => {
    const url = new URL(route.request().url());
    const pageNumber = Number(url.searchParams.get('page') || '1');
    requested.push(pageNumber);
    if (pageNumber === 2) await secondPage;
    const count = pageNumber === 3 ? 50 : 100;
    const tasks = Array.from({ length: count }, (_, index) => {
      const id = (pageNumber - 1) * 100 + index + 1;
      return {
        id: String(id),
        title: `Задача ${id}`,
        status: '1',
        priority: '1',
        group: { id: '10', name: 'Разработка API v2' },
        responsible: { id: '1', name: 'Анна Кузнецова' },
        deadline: '',
      };
    });
    await route.fulfill({
      json: { tasks, total: 250, nextOffset: pageNumber < 3 ? pageNumber * 100 : null },
    });
  });

  await page.goto('/projects/10?view=deadlines');
  await expect.poll(() => [...requested].sort((a, b) => a - b)).toEqual([1, 2, 3]);
  releaseSecond();
  const cards = page.locator('section[aria-label="Без срока"] button[draggable="true"]');
  await expect(cards).toHaveCount(250);
  const titles = await cards.allTextContents();
  expect(titles[0]).toContain('Задача 1');
  expect(titles.at(-1)).toContain('Задача 250');
});

test('проект: сроки, календарь и лента', async ({ page }) => {
  await page.goto('/projects/12?view=deadlines');
  await settle(page);
  const overdue = page.getByRole('region', { name: 'Просрочено' });
  const today = page.getByRole('region', { name: 'Сегодня' });
  const card = overdue.getByRole('button', { name: /Обновить зависимости/ });
  await expect(card).toBeVisible();
  const update = page.waitForRequest(
    (request) => request.url().includes('tasks.task.update') && request.method() === 'POST',
  );
  await card.dragTo(today);
  expect((await update).postData()).toContain('DEADLINE');
  await expect(today.getByRole('button', { name: /Обновить зависимости/ })).toBeVisible();

  await page.getByRole('tab', { name: 'Календарь' }).click();
  await page.getByRole('button', { name: 'Встреча', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Встреча в календаре проекта' });
  await dialog.getByLabel('Название').fill('Ретро спринта');
  await dialog.getByRole('button', { name: 'Создать' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText('Ретро спринта').filter({ visible: true })).toBeVisible();

  await page.getByRole('tab', { name: 'Лента' }).click();
  const feed = page.getByRole('list', { name: 'Лента проекта' });
  await expect(feed).toContainText('Демо в пятницу');
  await expect(feed.getByRole('heading', { name: 'Демо в пятницу', level: 2 })).toBeVisible();
  await page.getByLabel('Текст поста').fill('Релиз переносим на вторник');
  await page.getByRole('button', { name: 'Опубликовать' }).click();
  await expect(feed.getByRole('listitem').first()).toContainText('Релиз переносим на вторник');
});

test('проект: Гант связывает задачи и снимает связь', async ({ page }) => {
  await page.goto('/projects/10?view=gantt');
  await settle(page);
  // Вид открывается на задачах, а не на пустом хвосте шкалы: сегодня далеко за датами
  // проекта, и прокрутка к нему уводила полосы за левый край.
  const bar = page.getByRole('button', {
    name: 'Открыть задачу Перевести справочники на GraphQL',
  });
  await expect(bar).toBeVisible();
  const scrollLeft = await bar.evaluate((el) => el.closest('.overflow-x-auto')?.scrollLeft ?? -1);
  expect(scrollLeft).toBeLessThan(200);
  await page
    .getByRole('button', { name: 'Связать: после «Перевести справочники на GraphQL»' })
    .click();
  await expect(page.getByRole('status').filter({ hasText: 'начнётся после' })).toBeVisible();
  await page
    .getByRole('button', { name: 'Начать после выбранной: Описать схему подписок' })
    .click();
  const link = page.getByRole('button', {
    name: 'Связь: Перевести справочники на GraphQL → Описать схему подписок',
  });
  await expect(link).toHaveCount(1);
  await link.dispatchEvent('click');
  await page.getByRole('alertdialog').getByRole('button', { name: 'Удалить' }).click();
  await expect(link).toHaveCount(0);

  // Масштаб как в Asana: недели и месяцы сжимают шкалу, полосы остаются на месте.
  await page.getByRole('button', { name: 'Недели', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Недели', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(bar).toBeVisible();
  await page.getByRole('button', { name: 'Месяцы', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Месяцы', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(bar).toBeVisible();
});

test('мой план: личные колонки, задача переносится между ними', async ({ page }) => {
  await page.goto('/my-plan');
  await settle(page);
  const unplanned = page.getByRole('region', { name: 'Не спланированы' });
  const week = page.getByRole('region', { name: 'Сделаю на неделе' });
  const card = unplanned.getByRole('button').first();
  const title = (await card.textContent())?.trim().slice(0, 20) || '';
  const move = page.waitForRequest(
    (request) => request.url().includes('/api/my-plan') && request.method() === 'POST',
  );
  await card.dragTo(week);
  expect((await move).postDataJSON()).toMatchObject({ stageId: '33' });
  await expect(week).toContainText(title);
});

test('шаблоны: задача по шаблону и регулярный шаблон', async ({ page }) => {
  await page.goto('/templates');
  await settle(page);
  const list = page.getByRole('list', { name: 'Шаблоны задач' });
  await expect(list).toContainText('Каждую неделю: пт, в 10:00');

  await page.getByRole('button', { name: 'Новый шаблон' }).click();
  const dialog = page.getByRole('dialog', { name: 'Новый шаблон' });
  await dialog.getByLabel('Название').fill('Планёрка по понедельникам');
  await dialog.getByLabel('Повторять').click();
  await page.getByRole('option', { name: 'Каждую неделю' }).click();
  await dialog.getByRole('button', { name: 'вт' }).click();
  await dialog.getByRole('button', { name: 'Сохранить' }).click();
  await expect(dialog).toBeHidden();
  await expect(
    list.getByRole('listitem').filter({ hasText: 'Планёрка по понедельникам' }),
  ).toContainText('Каждую неделю: пн, вт');

  await list
    .getByRole('listitem')
    .filter({ hasText: 'Еженедельный отчёт заказчику' })
    .getByRole('button', { name: 'Создать задачу' })
    .click();
  await expect(page.getByRole('dialog', { name: 'Еженедельный отчёт заказчику' })).toBeVisible();
});

function sprintTask(id: string, title: string, overrides: Partial<SprintTask> = {}): SprintTask {
  const task: SprintTask = {
    id,
    title,
    description: '',
    status: '1',
    done: false,
    responsibleId: '1',
    responsibleName: 'Анна Кузнецова',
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
  task.sizeHours = hoursOfSize(task.size);
  return task;
}

function sprintFixture(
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
    ownerName: 'Анна Кузнецова',
    canManage: true,
    tasks,
    stats: sprintStats(tasks),
  };
}

function boardFixture(sprints: Sprint[], backlog: SprintTask[]): SprintBoard {
  // Сервер отдаёт статистику и права сразу, а не после первой записи.
  for (const sprint of sprints) {
    sprint.stats = sprintStats(sprint.tasks);
    sprint.canManage ??= true;
  }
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
  sprintId?: string;
  taskId?: string;
  to?: string;
  size?: string;
  kind?: string;
  value?: string;
  deadline?: string;
  name?: string;
  goal?: string;
  responsibleId?: string;
  dateStart?: string;
  dateEnd?: string;
  moves?: Array<{ taskId: string; to: string }>;
};

async function mockSprintBoard(
  page: Page,
  initial: SprintBoard,
  options: { moveFailures?: number } = {},
) {
  const board = structuredClone(initial);
  const posts: SprintPost[] = [];
  let moveFailures = options.moveFailures || 0;
  let scrumRequests = 0;
  const recalc = () => {
    for (const sprint of board.sprints) sprint.stats = sprintStats(sprint.tasks);
    board.backlogStats = sprintStats(board.backlog);
  };
  const findTask = (id: string) =>
    board.backlog.find((task) => task.id === id) ||
    board.sprints.flatMap((sprint) => sprint.tasks).find((task) => task.id === id);
  const removeTask = (id: string) => {
    board.backlog = board.backlog.filter((task) => task.id !== id);
    for (const sprint of board.sprints)
      sprint.tasks = sprint.tasks.filter((task) => task.id !== id);
  };

  await page.route('**/api/scrum**', (route) => {
    scrumRequests += 1;
    return route.fulfill({ json: { scrum: false } });
  });
  await page.route('**/api/sprints**', async (route) => {
    const request = route.request();
    if (request.method() === 'GET') {
      expect(new URL(request.url()).searchParams.has('projectId')).toBe(false);
      await route.fulfill({ json: board });
      return;
    }
    const body = request.postDataJSON() as SprintPost;
    expect(body).not.toHaveProperty('projectId');
    posts.push(body);
    if (body.action === 'createSprint') {
      board.sprints.push(sprintFixture(`2${board.sprints.length + 1}`, body.name || '', 'planned'));
      board.sprints.at(-1)!.goal = body.goal || '';
      board.sprints.at(-1)!.ownerId = body.responsibleId || '';
      board.sprints.at(-1)!.dateStart = body.dateStart || null;
      board.sprints.at(-1)!.dateEnd = body.dateEnd || null;
    } else if (body.action === 'startSprint') {
      const sprint = board.sprints.find((item) => item.id === body.sprintId);
      if (sprint) sprint.status = 'active';
    } else if (body.action === 'stopSprint' || body.action === 'reopenSprint') {
      const sprint = board.sprints.find((item) => item.id === body.sprintId);
      if (sprint) sprint.status = 'planned';
    } else if (body.action === 'updateSprint') {
      const sprint = board.sprints.find((item) => item.id === body.sprintId);
      if (sprint) {
        sprint.name = body.name || sprint.name;
        sprint.goal = body.goal || '';
        sprint.ownerId = body.responsibleId || sprint.ownerId;
        sprint.dateStart = body.dateStart || sprint.dateStart;
        sprint.dateEnd = body.dateEnd || sprint.dateEnd;
      }
    } else if (body.action === 'setAssignee') {
      const task = findTask(body.taskId || '');
      if (task) {
        task.responsibleId = body.responsibleId || '';
        task.responsibleName =
          { '1': 'Анна Кузнецова', '2': 'Дмитрий Соколов', '3': 'Мария Орлова' }[
            task.responsibleId
          ] || '';
      }
    } else if (body.action === 'moveTask') {
      if (moveFailures > 0) {
        moveFailures -= 1;
        await route.fulfill({ status: 409, json: { message: 'Перенос не прошёл' } });
        return;
      }
      const task = findTask(body.taskId || '');
      if (task) {
        removeTask(task.id);
        task.sprintId = body.to === 'backlog' ? null : body.to || null;
        if (body.to === 'backlog') board.backlog.push(task);
        else board.sprints.find((item) => item.id === body.to)?.tasks.push(task);
      }
    } else if (body.action === 'setSize') {
      const task = findTask(body.taskId || '');
      if (task) {
        task.size = (body.size || null) as SprintSize | null;
        task.sizeHours = hoursOfSize(task.size);
      }
    } else if (body.action === 'setMeta') {
      const task = findTask(body.taskId || '');
      if (task) {
        if (body.kind === 'prio') task.prio = (body.value || null) as SprintTask['prio'];
        else task.kind = (body.value || null) as SprintTask['kind'];
      }
    } else if (body.action === 'completeSprint') {
      const sprint = board.sprints.find((item) => item.id === body.sprintId);
      if (sprint) {
        sprint.status = 'completed';
        for (const move of body.moves || []) {
          const task = sprint.tasks.find((item) => item.id === move.taskId);
          if (!task) continue;
          sprint.tasks = sprint.tasks.filter((item) => item.id !== task.id);
          task.sprintId = move.to === 'backlog' ? null : move.to;
          if (move.to === 'backlog') board.backlog.push(task);
          else board.sprints.find((item) => item.id === move.to)?.tasks.push(task);
        }
      }
    }
    recalc();
    await route.fulfill({ json: { ok: true } });
  });
  return {
    posts,
    findTask,
    get scrumRequests() {
      return scrumRequests;
    },
  };
}

async function openSprintTab(page: Page, name: 'Неделя' | 'Бэклог' | 'История') {
  // Подпись «Истории» дополняется числом завершённых недель, поэтому ищем по началу.
  await page.getByRole('tab', { name, exact: name !== 'История' }).click();
}

test('спринты: вкладки живут в URL и возвращаются кнопкой Назад', async ({ page }) => {
  const active = sprintFixture('201', 'Текущая неделя', 'active', [
    sprintTask('301', 'Задача недели', { size: 'XS', sprintId: '201' }),
  ]);
  const done = sprintFixture('199', 'Прошлая неделя', 'completed', [
    sprintTask('299', 'Закрытая задача', { size: 'XS', done: true, sprintId: '199' }),
  ]);
  await mockSprintBoard(page, boardFixture([active, done], [sprintTask('302', 'Задача бэклога')]));
  await page.goto('/sprints');

  await openSprintTab(page, 'Бэклог');
  await expect(page).toHaveURL(/tab=backlog/);
  await expect(page.getByRole('region', { name: 'Бэклог' })).toBeVisible();
  await expect(page.locator('#sprint-201')).toHaveCount(0);

  await openSprintTab(page, 'История');
  await expect(page).toHaveURL(/tab=history/);
  await expect(page.getByRole('region', { name: 'История недель' })).toBeVisible();

  await page.goBack();
  await expect(page.getByRole('tab', { name: 'Бэклог', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(page.getByRole('region', { name: 'Бэклог' })).toBeVisible();

  await page.goBack();
  await expect(page.getByRole('tab', { name: 'Неделя', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(page.getByRole('region', { name: 'Текущая неделя' })).toBeVisible();

  await page.goto('/sprints?tab=backlog&week=201');
  await expect(page.getByRole('tab', { name: 'Бэклог', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(page.getByRole('region', { name: 'Текущая неделя' })).toContainText(
    'Текущая неделя',
  );
});

test('спринты: добавить из бэклога переводит в выбор и возвращает на неделю', async ({ page }) => {
  const active = sprintFixture('201', 'Текущая неделя', 'active');
  const backlog = [
    sprintTask('301', 'Первая из бэклога', { size: 'XS' }),
    sprintTask('302', 'Вторая из бэклога', {
      size: 'XS',
      responsibleId: '2',
      responsibleName: 'Дмитрий Соколов',
    }),
  ];
  const api = await mockSprintBoard(page, boardFixture([active], backlog));
  await page.goto('/sprints');

  await page.getByRole('button', { name: 'Добавить из бэклога' }).click();
  await expect(page).toHaveURL(/tab=backlog/);
  await expect(page.getByText('Выберите задачи для «Текущая неделя»')).toBeVisible();
  await page.getByRole('checkbox', { name: 'Выбрать задачу Первая из бэклога' }).check();
  await page.getByRole('checkbox', { name: 'Выбрать задачу Вторая из бэклога' }).check();
  await page.getByRole('button', { name: 'В текущую неделю' }).click();

  await expect.poll(() => api.posts.length).toBe(2);
  expect(api.posts).toMatchObject([
    { action: 'moveTask', taskId: '301', to: '201' },
    { action: 'moveTask', taskId: '302', to: '201' },
  ]);
  await expect(page.getByRole('tab', { name: 'Неделя', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  const week = page.getByRole('region', { name: 'Текущая неделя' });
  await expect(week.getByText('Первая из бэклога')).toBeVisible();
  await expect(week.getByText('Вторая из бэклога')).toBeVisible();
});

test(
  'спринты: на телефоне вид по дням показывает секции недели @mobile',
  { tag: '@mobile' },
  async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'mobile');
    await page.setViewportSize({ width: 412, height: 915 });
    const active = sprintFixture('201', 'Текущая неделя', 'active', [
      sprintTask('401', 'Задача вторника', { deadline: '2026-12-08T12:00:00+03:00' }),
      sprintTask('402', 'Задача среды', { deadline: '2026-12-09T12:00:00+03:00' }),
      sprintTask('403', 'Просроченная задача', { deadline: '2026-12-05T12:00:00+03:00' }),
      sprintTask('404', 'Задача без срока'),
    ]);
    await mockSprintBoard(page, boardFixture([active], []));
    await page.goto('/sprints');
    const week = page.getByRole('region', { name: 'Текущая неделя' });
    await week.getByRole('button', { name: 'По дням' }).click();
    await expect(week.getByRole('heading', { name: /вторник/i })).toBeVisible();
    await expect(week.getByText('Задача вторника')).toBeVisible();
    await expect(week.getByRole('heading', { name: 'Просрочено' })).toBeVisible();
    await expect(week.getByText('Просроченная задача')).toBeVisible();
    await expect(week.getByRole('heading', { name: 'Без срока' })).toBeVisible();
    await expect(week.getByText('Задача без срока')).toBeVisible();
  },
);

test('спринты: карточка задачи показывает метаполя и сохраняет теги при смене размера', async ({
  page,
}) => {
  const task = sprintTask('301', 'Задача недели', {
    size: 'XS',
    prio: 'P2',
    kind: 'feature',
    sprintId: '201',
    tags: ['P2', 'Фича', 'sprint:201', 'XS', 'часы-внутреннее'],
  });
  const active = sprintFixture('201', 'Текущая неделя', 'active', [task]);
  await mockSprintBoard(page, boardFixture([active], []));
  let savedTags: string[] = [];
  await page.route('**/api/bitrix/tasks.task.update', async (route) => {
    const raw = route.request().postData() || '';
    const fields = JSON.parse(new URLSearchParams(raw).get('fields') || '{}');
    savedTags = fields.TAGS || [];
    await route.fulfill({ json: { result: { task: { id: '301' } } } });
  });
  await page.goto('/sprints');
  await page
    .getByRole('region', { name: 'Текущая неделя' })
    .getByRole('button', { name: 'Задача недели' })
    .click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('combobox', { name: 'Размер задачи' })).toContainText('XS');
  await expect(dialog.getByRole('combobox', { name: 'Приоритет' })).toContainText('P2');
  await expect(dialog.getByRole('combobox', { name: 'Тип' })).toContainText('Фича');
  await dialog.getByRole('combobox', { name: 'Размер задачи' }).click();
  await page.getByRole('option', { name: 'M', exact: true }).click();
  await expect.poll(() => savedTags.length).toBeGreaterThan(0);
  expect(savedTags).toEqual(
    expect.arrayContaining(['M', 'P2', 'Фича', 'sprint:201', 'часы-внутреннее']),
  );
  expect(savedTags).not.toContain('XS');
});

test('спринты: размер можно отменить одним действием', async ({ page }) => {
  const task = sprintTask('401', 'Задача бэклога', { size: 'XS' });
  const api = await mockSprintBoard(page, boardFixture([], [task]));
  await page.goto('/sprints?tab=backlog');
  const select = page.getByRole('combobox', { name: 'Размер задачи Задача бэклога' });
  await choose(page, select, 'M');
  await expect(page.getByRole('button', { name: 'Отменить' })).toBeVisible();
  await page.getByRole('button', { name: 'Отменить' }).click();
  await expect.poll(() => api.posts.length).toBe(2);
  expect(api.posts[1]).toMatchObject({ action: 'setSize', taskId: '401', size: 'XS' });
  await expect(select).toContainText('XS');
});

test('спринты: режим планирования показывает неделю и бэклог вместе', async ({
  page,
}, testInfo) => {
  const active = sprintFixture('201', 'Текущая неделя', 'active', [
    sprintTask('301', 'Задача в неделе', { size: 'S', sprintId: '201' }),
  ]);
  const backlog = sprintTask('302', 'Задача в бэклоге', { size: 'M' });
  await mockSprintBoard(page, boardFixture([active], [backlog]));
  await page.goto('/sprints?tab=plan');

  const planning = page.getByRole('region', { name: 'Планирование недели' });
  const target = page.getByRole('region', { name: 'Текущая неделя', exact: true });
  const backlogRegion = page.getByRole('region', { name: 'Бэклог', exact: true });
  await expect(planning.getByText('Текущая неделя')).toBeVisible();
  await expect(planning.getByText('Задача в неделе')).toBeVisible();
  await expect(backlogRegion.getByText('Задача в бэклоге')).toBeVisible();

  if (testInfo.project.name === 'mobile') {
    const firstPresetBox = await page
      .getByRole('button', { name: 'Мои', exact: true })
      .boundingBox();
    const lastPresetBox = await page
      .getByRole('button', { name: 'Без срока', exact: true })
      .boundingBox();
    expect(firstPresetBox).not.toBeNull();
    expect(lastPresetBox).not.toBeNull();
    expect(lastPresetBox!.y).toBeCloseTo(firstPresetBox!.y, 0);
  }

  const planBox = await planning.boundingBox();
  const targetBox = await target.boundingBox();
  const backlogBox = await backlogRegion.boundingBox();
  expect(planBox).not.toBeNull();
  expect(targetBox).not.toBeNull();
  expect(backlogBox).not.toBeNull();
  if (testInfo.project.name === 'desktop') {
    expect(targetBox!.x).toBeGreaterThan(planBox!.x);
    expect(targetBox!.y).toBeCloseTo(planBox!.y, 0);
  } else {
    expect(targetBox!.y).toBeGreaterThan(planBox!.y + planBox!.height);
  }
  expect(backlogBox!.y).toBeGreaterThan(targetBox!.y + targetBox!.height);

  await page.getByRole('tab', { name: 'Бэклог', exact: true }).click();
  await expect(backlogRegion.getByText('Задача в бэклоге')).toBeVisible();
  const backlogTargetBox = await target.boundingBox();
  const backlogListBox = await backlogRegion.boundingBox();
  expect(backlogTargetBox).not.toBeNull();
  expect(backlogListBox).not.toBeNull();
  expect(backlogListBox!.y).toBeGreaterThan(backlogTargetBox!.y + backlogTargetBox!.height);
});

test('спринты: общий экран, создание недели без скрама', async ({ page }) => {
  const api = await mockSprintBoard(page, boardFixture([], []));
  await page.goto('/sprints');
  await expect(page.getByRole('heading', { name: 'Спринты', level: 1 })).toBeVisible();
  await expect(page.getByText('Общий план команды на неделю')).toBeVisible();
  await openSprintTab(page, 'Бэклог');
  await expect(page.getByRole('region', { name: 'Бэклог' })).toBeVisible();
  await openSprintTab(page, 'Неделя');
  expect(api.scrumRequests).toBe(0);

  await page.getByRole('button', { name: 'Новая неделя' }).click();
  const dialog = page.getByRole('dialog', { name: 'Новая неделя' });
  const start = await dialog.getByLabel('Дата начала').inputValue();
  const end = await dialog.getByLabel('Дата окончания').inputValue();
  const weekday = (value: string) => {
    const [day, month, year] = value.slice(0, 10).split('.').map(Number);
    return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  };
  expect(weekday(start)).toBe(1);
  expect(weekday(end)).toBe(0);
  // Имя подставлено по датам и сразу в фокусе: печатаешь поверх, Enter создаёт.
  await expect(dialog.getByLabel('Название')).toBeFocused();
  await page.keyboard.type('Неделя API');
  await dialog.getByLabel('Цель недели').fill('Закрыть интеграцию');
  await dialog.getByLabel('Название').press('Enter');
  await expect(dialog).toBeHidden();
  await expect.poll(() => api.posts.length).toBe(1);
  expect(api.posts[0]).toMatchObject({
    action: 'createSprint',
    name: 'Неделя API',
    goal: 'Закрыть интеграцию',
    responsibleId: expect.any(String),
  });
  expect(api.posts[0].dateStart).toEqual(expect.any(String));
  expect(api.posts[0].dateEnd).toEqual(expect.any(String));
  await expect(page.getByRole('heading', { name: 'Неделя API' })).toBeVisible();
  await expect(page.getByText('Ответственный: Анна Кузнецова')).toBeVisible();
  await expect(page.getByText('Спринт создан')).toBeVisible();

  await page.getByRole('button', { name: 'Изменить неделю' }).click();
  const edit = page.getByRole('dialog', { name: 'Изменить неделю' });
  await edit.getByLabel('Название').fill('Неделя API 2');
  await edit.getByLabel('Цель недели').fill('Обновлённая цель');
  await edit.getByRole('button', { name: 'Сохранить' }).click();
  await expect.poll(() => api.posts.length).toBe(2);
  expect(api.posts[1]).toMatchObject({
    action: 'updateSprint',
    sprintId: expect.any(String),
    name: 'Неделя API 2',
    goal: 'Обновлённая цель',
  });
  await expect(page.getByRole('heading', { name: 'Неделя API 2' })).toBeVisible();
});

test('спринты: при создании недели можно перенести хвосты прошлой', async ({ page }) => {
  const open = sprintTask('777', 'Незакрытая задача прошлой недели', { size: 'S' });
  const done = sprintFixture('199', 'Прошлая неделя', 'completed', [
    open,
    sprintTask('779', 'Уже перенесённая задача', { size: 'S', carriedTo: '198' }),
    sprintTask('778', 'Закрытая задача', { size: 'S', done: true, status: '5' }),
  ]);
  const api = await mockSprintBoard(page, boardFixture([done], []));
  await page.goto('/sprints');

  await page.getByRole('button', { name: 'Новая неделя' }).click();
  const dialog = page.getByRole('dialog', { name: 'Новая неделя' });
  await expect(dialog.getByText('Перенести из «Прошлая неделя»')).toBeVisible();
  const carry = dialog.getByRole('checkbox', { name: open.title });
  await expect(carry).toBeChecked();
  await expect(dialog.getByRole('checkbox', { name: 'Уже перенесённая задача' })).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Создать' }).click();
  await expect(dialog).toBeHidden();

  await expect.poll(() => api.posts.length).toBe(1);
  expect(api.posts[0]).toMatchObject({
    action: 'createSprint',
    carryTaskIds: ['777'],
    carryFromSprintId: '199',
  });
  await expect(page.getByText('Спринт создан')).toBeVisible();
});

test('спринты: незакрытые из завершённой недели переносятся в другую постфактум', async ({
  page,
}) => {
  const planned = sprintFixture('200', 'Новая неделя', 'planned');
  const done = sprintFixture('199', 'Прошлая неделя', 'completed', [
    sprintTask('777', 'Незакрытый хвост', { size: 'S' }),
    sprintTask('778', 'Закрытая задача', { size: 'S', done: true, status: '5' }),
  ]);
  const api = await mockSprintBoard(page, boardFixture([planned, done], []));
  await page.goto('/sprints');
  await openSprintTab(page, 'История');
  await page.locator('summary').filter({ hasText: 'Прошлая неделя' }).click();

  const carry = page.getByRole('button', { name: /Перенести незакрытые \(1\)/ });
  await expect(carry).toBeVisible();
  await carry.click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Перенести' }).click();
  await expect.poll(() => api.posts.length).toBe(1);
  expect(api.posts[0]).toMatchObject({ action: 'moveTask', taskId: '777', to: '200' });
  await expect(page.getByText('Перенесено задач: 1')).toBeVisible();
});

test('спринты: создание недели с перегрузкой предупреждает и спрашивает', async ({ page }) => {
  const done = sprintFixture('199', 'Прошлая неделя', 'completed', [
    sprintTask('701', 'Большая задача', { size: 'M', responsibleName: 'Анна Кузнецова' }),
    sprintTask('702', 'Ещё большая', { size: 'L', responsibleName: 'Анна Кузнецова' }),
  ]);
  const api = await mockSprintBoard(page, boardFixture([done], []));
  await page.goto('/sprints');
  await page.getByRole('button', { name: 'Новая неделя' }).click();
  const dialog = page.getByRole('dialog', { name: 'Новая неделя' });
  await expect(dialog.getByText('Перегрузка:')).toBeVisible();
  await dialog.getByRole('button', { name: 'Создать' }).click();
  const warn = page.getByRole('alertdialog');
  await expect(warn).toContainText('Перегрузка в новой неделе');
  await expect(warn).toContainText('Анна Кузнецова');
  await warn.getByRole('button', { name: 'Всё равно создать' }).click();
  await expect.poll(() => api.posts.length).toBe(1);
  expect(api.posts[0]).toMatchObject({ action: 'createSprint', carryTaskIds: ['701', '702'] });
});

test('спринты: возврат завершённой недели предупреждает о возвращаемых хвостах', async ({
  page,
}) => {
  const planned = sprintFixture('200', 'Новая неделя', 'planned');
  const done = sprintFixture('199', 'Прошлая неделя', 'completed', [
    sprintTask('777', 'Перенесённый хвост', { size: 'S', carriedTo: '200' }),
  ]);
  await mockSprintBoard(page, boardFixture([planned, done], []));
  await page.goto('/sprints');
  await openSprintTab(page, 'История');
  await page.locator('summary').filter({ hasText: 'Прошлая неделя' }).click();
  await page.getByRole('button', { name: 'Вернуть из завершённых' }).click();
  const warn = page.getByRole('alertdialog');
  await expect(warn).toContainText('из других недель вернётся задач: 1');
  await expect(warn).toContainText('Перенесённый хвост');
});

test('спринты: история помечает хвост, перенесённый в другую неделю', async ({ page }) => {
  const next = sprintFixture('200', 'Новая неделя', 'planned');
  const done = sprintFixture('199', 'Прошлая неделя', 'completed', [
    sprintTask('777', 'Перенесённый хвост', { size: 'S', carriedTo: '200' }),
  ]);
  await mockSprintBoard(page, boardFixture([done, next], []));
  await page.goto('/sprints');
  await openSprintTab(page, 'История');
  await page.locator('summary').filter({ hasText: 'Прошлая неделя' }).click();

  await expect(page.getByText('Перенесена в «Новая неделя»')).toBeVisible();
});

test('спринты: общая доска по статусам и бэклог всех проектов', async ({ page }) => {
  const active = sprintFixture('201', 'Текущая неделя', 'active', [
    sprintTask('301', 'Новая задача API', { status: '1', sprintId: '201' }),
    sprintTask('302', 'Задача в работе', {
      status: '3',
      sprintId: '201',
      projectId: '20',
      projectName: 'Маркетинг Q4',
    }),
    sprintTask('303', 'Задача на контроле', { status: '4', sprintId: '201' }),
    sprintTask('304', 'Готовая задача', {
      status: '5',
      done: true,
      sprintId: '201',
      projectId: '20',
      projectName: 'Маркетинг Q4',
    }),
    sprintTask('305', 'Отложенная задача', { status: '6', sprintId: '201' }),
  ]);
  const backlog = [
    sprintTask('306', 'Задача из API'),
    sprintTask('307', 'Задача из маркетинга', {
      projectId: '20',
      projectName: 'Маркетинг Q4',
    }),
  ];
  await mockSprintBoard(page, boardFixture([active], backlog));
  await page.goto('/sprints');

  const board = page.getByRole('region', { name: 'Текущая неделя' });
  for (const status of ['Новая', 'В работе', 'Ждёт контроля', 'Отложена', 'Готово']) {
    await expect(board.getByRole('heading', { name: status, level: 3 })).toBeVisible();
  }
  await expect(board.getByText('Разработка API v2').first()).toBeVisible();
  await expect(board.getByText('Маркетинг Q4').first()).toBeVisible();

  await openSprintTab(page, 'Бэклог');
  const backlogRegion = page.getByRole('region', { name: 'Бэклог' });
  await expect(backlogRegion.getByText('Задача из API')).toBeVisible();
  await expect(backlogRegion.getByText('Задача из маркетинга')).toBeVisible();
  await expect(backlogRegion.getByText('Разработка API v2')).toBeVisible();
  await expect(backlogRegion.getByText('Маркетинг Q4')).toBeVisible();

  await pickFilter(page, 'Проект', 'Маркетинг Q4');
  await expect(backlogRegion.getByText('Задача из API')).toHaveCount(0);
  await expect(backlogRegion.getByText('Задача из маркетинга')).toBeVisible();
  // Фильтр бэклога не должен уезжать в неделю.
  await openSprintTab(page, 'Неделя');
  await expect(board.getByText('Новая задача API')).toBeVisible();
  await expect(board.getByText('Задача в работе')).toBeVisible();
});

test('спринты: большой бэклог показывает задачи порциями и сбрасывает счётчик по проекту', async ({
  page,
}) => {
  const backlog = [
    ...Array.from({ length: 55 }, (_, index) =>
      sprintTask(`${400 + index}`, `Задача ${index + 1}`),
    ),
    sprintTask('500', 'Задача маркетинга', {
      projectId: '20',
      projectName: 'Маркетинг Q4',
    }),
  ];
  await mockSprintBoard(page, boardFixture([], backlog));
  await page.goto('/sprints');
  await openSprintTab(page, 'Бэклог');
  const region = page.getByRole('region', { name: 'Бэклог' });
  const cards = region.locator('[data-task-id]');
  await expect(cards).toHaveCount(20);
  await expect(region).toContainText('Задач: 56');
  await region.getByRole('button', { name: 'Показать ещё' }).click();
  await expect(cards).toHaveCount(40);
  await region.getByRole('button', { name: 'Показать ещё' }).click();
  await expect(cards).toHaveCount(56);

  await choose(page, page.getByRole('combobox', { name: 'Группировка бэклога' }), 'project');
  await expect(region.getByText('Разработка API v2 - 55')).toBeVisible();
  await choose(page, page.getByRole('combobox', { name: 'Группировка бэклога' }), 'none');
  await pickFilter(page, 'Проект', 'Маркетинг Q4');
  await expect(cards).toHaveCount(1);
  await page.getByRole('button', { name: /^Сбросить \d/ }).click();
  await expect(cards).toHaveCount(20);
});

test('спринты: медленный бэклог не перезаписывает уже сохранённую правку', async ({ page }) => {
  const task = sprintTask('401', 'Задача бэклога', { size: 'XS' });
  const board = boardFixture([], [task]);
  board.backlogPartial = true;
  const stale = structuredClone(board);
  let gets = 0;
  let releaseGet = () => {};
  await page.route('**/api/sprints**', async (route) => {
    if (route.request().method() === 'GET') {
      gets += 1;
      if (gets === 1) return route.fulfill({ json: board });
      await new Promise<void>((resolve) => {
        releaseGet = resolve;
      });
      return route.fulfill({ json: stale }).catch(() => {});
    }
    const body = route.request().postDataJSON();
    if (body.action === 'setSize') {
      task.size = 'M';
      task.sizeHours = 18;
    }
    return route.fulfill({ json: { ok: true } });
  });
  await page.goto('/sprints?tab=backlog');
  const select = page.getByRole('combobox', { name: 'Размер задачи Задача бэклога' });
  await expect(select).toBeVisible();
  await page.getByRole('button', { name: 'Показать ещё' }).click();
  await expect.poll(() => gets).toBe(2);
  await choose(page, select, 'M');
  await expect(select).toContainText('M');
  releaseGet();
  await page.waitForTimeout(300);
  await expect(select).toContainText('M');
});

test('спринты: параллельная правка не отменяет откат другой задачи', async ({ page }) => {
  const first = sprintTask('401', 'Первая задача', { size: 'XS' });
  const second = sprintTask('402', 'Вторая задача', { size: 'XS' });
  const board = boardFixture([], [first, second]);
  await page.route('**/api/sprints**', async (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: board });
    const body = route.request().postDataJSON();
    if (body.taskId === '401') {
      await new Promise((resolve) => setTimeout(resolve, 400));
      return route.fulfill({ status: 500, json: { message: 'портал недоступен' } });
    }
    second.size = 'S';
    second.sizeHours = 6;
    return route.fulfill({ json: { ok: true } });
  });
  await page.goto('/sprints?tab=backlog');
  const firstSelect = page.getByRole('combobox', { name: 'Размер задачи Первая задача' });
  const secondSelect = page.getByRole('combobox', { name: 'Размер задачи Вторая задача' });
  await choose(page, firstSelect, 'M');
  await choose(page, secondSelect, 'S');
  await expect(secondSelect).toContainText('S');
  await page.waitForTimeout(700);
  await expect(firstSelect).toContainText('XS');
  await expect(secondSelect).toContainText('S');
});

test('спринты: сбой записи перечитывает фактическое состояние', async ({ page }) => {
  await mockSprintBoard(
    page,
    boardFixture([], [sprintTask('401', 'Задача бэклога', { size: 'XS' })]),
  );
  let gets = 0;
  await page.route('**/api/sprints**', (route) => {
    if (route.request().method() === 'POST')
      return route.fulfill({ status: 500, json: { message: 'портал недоступен' } });
    gets += 1;
    return route.fallback();
  });
  await page.goto('/sprints?tab=backlog');
  const select = page.getByRole('combobox', { name: 'Размер задачи Задача бэклога' });
  await expect(select).toBeVisible();
  const before = gets;
  await choose(page, select, 'M');
  await expect(page.getByText('Не удалось выполнить действие.')).toBeVisible();
  await expect.poll(() => gets).toBeGreaterThan(before);
});

test('спринты: выбор на странице не теряет задачи, скрытые фильтром', async ({ page }) => {
  const backlog = [
    sprintTask('401', 'Задача разработки', { projectId: '10', projectName: 'Разработка API v2' }),
    sprintTask('402', 'Задача маркетинга', { projectId: '20', projectName: 'Маркетинг Q4' }),
  ];
  await mockSprintBoard(page, boardFixture([], backlog));
  await page.goto('/sprints');
  await openSprintTab(page, 'Бэклог');
  await page.getByRole('checkbox', { name: 'Выбрать задачу Задача разработки' }).check();
  await pickFilter(page, 'Проект', 'Маркетинг Q4');
  await page.getByRole('button', { name: 'Выбрать на странице (1)' }).click();
  await expect(page.getByText('Выбрано: 2')).toBeVisible();
});

test('спринты: статус задачи меняется через действие Битрикса', async ({ page }) => {
  const active = sprintFixture('201', 'Текущая неделя', 'active', [
    sprintTask('301', 'Задача для запуска', { status: '1', sprintId: '201' }),
  ]);
  const api = await mockSprintBoard(page, boardFixture([active], []));
  await page.route('**/api/tasks/all**', (route) => route.fulfill({ json: { tasks: [] } }));
  let starts = 0;
  await page.route('**/api/bitrix/tasks.task.start', async (route) => {
    starts += 1;
    api.findTask('301')!.status = '3';
    await route.fulfill({ json: { result: true } });
  });
  await page.goto('/sprints');

  await choose(
    page,
    page.getByRole('combobox', { name: 'Статус задачи Задача для запуска' }),
    'in_progress',
  );
  await expect.poll(() => starts).toBe(1);
  await expect(page.getByText('Задача «Задача для запуска» перенесена в «В работе»')).toBeVisible();
  await expect(
    page.getByRole('region', { name: 'В работе', exact: true }).getByText('Задача для запуска'),
  ).toBeVisible();
});

test('спринты: контроль 70/30 считает часы фич, багов и техдолга', async ({ page }) => {
  const active = sprintFixture('201', 'Текущая неделя', 'active', [
    sprintTask('301', 'Фича M', { size: 'M', kind: 'feature', sprintId: '201' }),
    sprintTask('302', 'Фича XS', { size: 'XS', kind: 'feature', sprintId: '201' }),
    sprintTask('303', 'Баг XS', { size: 'XS', kind: 'bug', sprintId: '201' }),
    sprintTask('304', 'Техдолг S', { size: 'S', kind: 'debt', sprintId: '201' }),
  ]);
  await mockSprintBoard(page, boardFixture([active], []));
  await page.goto('/sprints');

  const mix = page.getByRole('region', { name: 'Распределение ёмкости 70/30' });
  await expect(mix).toContainText('Ёмкость команды: 30 ч');
  await expect(mix).toContainText('21 из 21 ч');
  await expect(mix).toContainText('9 из 9 ч');
  await expect(mix).toContainText('Распределение соответствует 70/30');
});

test('спринты: контроль 70/30 показывает задачи без типа и незаполненный резерв', async ({
  page,
}) => {
  const active = sprintFixture('201', 'Текущая неделя', 'active', [
    sprintTask('301', 'Задача без типа', { size: 'M', sprintId: '201' }),
  ]);
  await mockSprintBoard(page, boardFixture([active], []));
  await page.goto('/sprints');

  const mix = page.getByRole('region', { name: 'Распределение ёмкости 70/30' });
  await expect(mix).toContainText('Задач без типа: 1, часы: 18 ч');
  await expect(mix).toContainText('Резерв техдолга и багов не заполнен: 0 из 9 ч');
});

test('спринты: задача без типа видна даже без назначенного исполнителя', async ({ page }) => {
  const active = sprintFixture('201', 'Текущая неделя', 'active', [
    sprintTask('301', 'Задача без исполнителя', {
      size: 'M',
      responsibleId: '',
      responsibleName: '',
      sprintId: '201',
    }),
  ]);
  await mockSprintBoard(page, boardFixture([active], []));
  await page.goto('/sprints');

  const mix = page.getByRole('region', { name: 'Распределение ёмкости 70/30' });
  await expect(mix).toContainText('Задач без типа: 1, часы: 18 ч');
});

test('спринты: несколько задач одного человека идут в работу без переключения', async ({
  page,
}) => {
  const active = sprintFixture('201', 'Текущая неделя', 'active', [
    sprintTask('301', 'Первая задача', { status: '1', sprintId: '201', responsibleId: '1' }),
    sprintTask('302', 'Вторая задача', { status: '1', sprintId: '201', responsibleId: '1' }),
  ]);
  const api = await mockSprintBoard(page, boardFixture([active], []));
  await page.route('**/api/tasks/all**', (route) =>
    route.fulfill({
      json: {
        tasks: [{ id: '999', title: 'Уже в работе', status: '3', responsibleId: '1' }],
      },
    }),
  );
  let starts = 0;
  let pauses = 0;
  await page.route('**/api/bitrix/tasks.task.pause', (route) => {
    pauses += 1;
    return route.fulfill({ json: { result: true } });
  });
  await page.route('**/api/bitrix/tasks.task.start', (route) => {
    starts += 1;
    const taskId = new URLSearchParams(route.request().postData() || '').get('taskId');
    const task = api.findTask(String(taskId));
    if (task) task.status = '3';
    return route.fulfill({ json: { result: true } });
  });
  await page.goto('/sprints');

  for (const title of ['Первая задача', 'Вторая задача']) {
    await choose(
      page,
      page.getByRole('combobox', { name: `Статус задачи ${title}` }),
      'in_progress',
    );
  }

  await expect.poll(() => starts).toBe(2);
  expect(pauses).toBe(0);
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
});

test('спринты: приоритет и тип ставятся из таблицы бэклога', async ({ page }) => {
  const task = sprintTask('311', 'Починить вход');
  const api = await mockSprintBoard(page, boardFixture([], [task]));
  await page.goto('/sprints');
  await openSprintTab(page, 'Бэклог');
  await choose(page, page.getByRole('combobox', { name: 'Приоритет задачи Починить вход' }), 'P1');
  await expect.poll(() => api.posts.length).toBe(1);
  expect(api.posts[0]).toMatchObject({
    action: 'setMeta',
    taskId: '311',
    kind: 'prio',
    value: 'P1',
  });
  await choose(page, page.getByRole('combobox', { name: 'Тип задачи Починить вход' }), 'bug');
  await expect.poll(() => api.posts.length).toBe(2);
  expect(api.posts[1]).toMatchObject({ action: 'setMeta', kind: 'type', value: 'bug' });
});

test(
  'спринты: размер в часах, запуск и перенос из бэклога',
  { tag: '@mobile' },
  async ({ page }) => {
    const planned = sprintFixture('201', 'Неделя API', 'planned');
    const task = sprintTask('301', 'Собрать контракт', { prio: 'P2', estimateHours: 2.5 });
    const api = await mockSprintBoard(page, boardFixture([planned], [task]));
    await page.goto('/sprints');
    await page.getByRole('button', { name: 'Запустить' }).click();
    await expect.poll(() => api.posts.length).toBe(1);
    expect(api.posts[0]).toMatchObject({ action: 'startSprint', sprintId: '201' });
    await openSprintTab(page, 'Бэклог');

    const size = page.getByRole('combobox', { name: 'Размер задачи Собрать контракт' });
    await size.click();
    await expect(page.getByRole('listbox').getByRole('option')).toHaveText([
      '—',
      'XXS (1 ч)',
      'XS (3 ч)',
      'S (6 ч)',
      'M (18 ч)',
      'L (30 ч)',
      'XL',
    ]);
    await page.getByRole('listbox').locator('[role="option"][data-value="M"]').click();
    await expect.poll(() => api.posts.length).toBe(2);
    expect(api.posts[1]).toMatchObject({ action: 'setSize', taskId: '301', size: 'M' });
    // В таблице размер живёт колонкой, чипа с часами рядом с названием больше нет.
    await expect(
      page.getByRole('combobox', { name: 'Размер задачи Собрать контракт' }),
    ).toContainText('M');
    await expect(page.getByText('Оценка Битрикс')).toHaveCount(0);

    await choose(
      page,
      page.getByRole('combobox', { name: 'Неделя задачи Собрать контракт' }),
      '201',
    );
    await expect.poll(() => api.posts.length).toBe(3);
    expect(api.posts[2]).toMatchObject({ action: 'moveTask', taskId: '301', to: '201' });
    await openSprintTab(page, 'Неделя');
    const active = page.getByRole('region', { name: 'Неделя API' });
    await expect(active.getByText('Собрать контракт')).toBeVisible();
    // Ёмкость свёрнута, чтобы доска начиналась на первом экране.
    await active.getByRole('button', { name: /свободно/ }).click();
    await expect(active.getByRole('list', { name: 'Ёмкость по людям' })).toContainText(
      '18 ч / 30 ч',
    );
    await expect(active.getByRole('list', { name: 'Ёмкость по людям' })).toContainText(
      'готово 0 ч',
    );
    // На карточке спринта приоритет теперь P2, а не стандартный «Высокий».
    // На телефоне это подписанный селект, на компьютере ещё и чип.
    await expect(active.getByText('P2').first()).toBeVisible();

    await choose(page, page.getByRole('combobox', { name: 'Размер задачи Собрать контракт' }), '');
    await expect.poll(() => api.posts.length).toBe(4);
    expect(api.posts[3]).toMatchObject({ action: 'setSize', taskId: '301', size: '' });
  },
);

test('спринты: размер ставится пачкой, «только мои» и темп активного спринта', async ({ page }) => {
  const active = sprintFixture('201', 'Неделя API', 'active');
  active.dateStart = '2020-01-01T00:00:00+03:00';
  active.dateEnd = '2020-01-07T23:59:59+03:00';
  const mine = sprintTask('301', 'Моя задача', { size: 'M', sprintId: '201' });
  active.tasks.push(mine);
  // Две задачи, иначе неделя считается слишком маленькой для оценки темпа.
  active.tasks.push(
    sprintTask('305', 'Задача Дмитрия', {
      size: 'S',
      sprintId: '201',
      responsibleId: '2',
      responsibleName: 'Дмитрий Соколов',
    }),
  );
  const backlog = [
    sprintTask('302', 'Первая без размера'),
    sprintTask('303', 'Вторая без размера'),
    sprintTask('304', 'Чужая', { responsibleId: '2', responsibleName: 'Дмитрий Соколов' }),
  ];
  const api = await mockSprintBoard(page, boardFixture([active], backlog));
  await page.goto('/sprints');

  // Спринт давно закончился, а ничего не готово: график должен ругаться.
  await expect(page.getByText('Отстаём от графика')).toBeVisible();
  await expect(page.getByText(/У меня: задач 1, 18 из 30 ч/)).toBeVisible();

  await openSprintTab(page, 'Бэклог');
  await page.getByRole('button', { name: 'Мои', exact: true }).click();
  await expect(page.getByText('Чужая')).toHaveCount(0);
  await page.getByRole('button', { name: /^Сбросить \d/ }).click();
  await expect(page.getByText('Чужая')).toBeVisible();

  await page.getByRole('checkbox', { name: 'Выбрать задачу Первая без размера' }).check();
  await page.getByRole('checkbox', { name: 'Выбрать задачу Вторая без размера' }).check();
  await choose(page, page.getByRole('combobox', { name: 'Размер выбранных' }), 'S');
  await expect.poll(() => api.posts.length).toBe(2);
  expect(api.posts).toMatchObject([
    { action: 'setSize', taskId: '302', size: 'S' },
    { action: 'setSize', taskId: '303', size: 'S' },
  ]);
  await expect(page.getByText(/Выбрано:/)).toHaveCount(0);
});

test('спринты: одна задача не даёт зелёный темп на пустой неделе', async ({ page }) => {
  const active = sprintFixture('201', 'Неделя API', 'active', [
    sprintTask('301', 'Одна задача', { size: 'S', sprintId: '201' }),
  ]);
  await mockSprintBoard(page, boardFixture([active], []));
  await page.goto('/sprints');
  // Плашка темпа хвалила неделю из одной задачи; теперь честно говорит, что данных мало.
  await expect(page.getByText('Мало данных')).toBeVisible();
  await expect(page.getByText('Задач: 1, план 6 ч')).toBeVisible();
  await expect(page.getByText('Идём впереди графика')).toHaveCount(0);
});

test('спринты: новая неделя наследует ответственного прошлой', async ({ page }) => {
  const active = sprintFixture('201', 'Текущая неделя', 'active');
  active.ownerId = '2';
  active.ownerName = 'Дмитрий Соколов';
  const board = boardFixture([active], []);
  board.canCreateForOthers = true;
  await mockSprintBoard(page, board);
  await page.goto('/sprints');
  await page.getByRole('button', { name: 'Новая неделя' }).click();
  const dialog = page.getByRole('dialog', { name: 'Новая неделя' });
  // Админ может сразу назначить ответственного прошлой недели.
  await expect(dialog.getByRole('combobox', { name: 'Ответственный' })).toContainText(
    'Дмитрий Соколов',
  );
});

test('спринты: обычный участник не создаёт неделю', async ({ page }) => {
  const active = sprintFixture('201', 'Текущая неделя', 'active');
  active.ownerId = '2';
  active.ownerName = 'Дмитрий Соколов';
  active.canManage = false;
  const board = boardFixture([active], []);
  board.canCreateForOthers = false;
  await mockSprintBoard(page, board);
  await page.goto('/sprints');

  const create = page.getByRole('button', { name: 'Новая неделя' });
  await expect(create).toBeDisabled();
  await expect(page.getByText('Управлять неделей может только администратор')).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Новая неделя' })).toHaveCount(0);
});

test('спринты: задачу перетаскивают из бэклога в неделю', async ({ page }) => {
  const planned = sprintFixture('201', 'Неделя API', 'planned');
  const task = sprintTask('301', 'Тянуть в неделю', { size: 'S' });
  const api = await mockSprintBoard(page, boardFixture([planned], [task]));
  await page.goto('/sprints');
  await openSprintTab(page, 'Бэклог');
  const row = page
    .getByRole('region', { name: 'Бэклог' })
    .locator('tbody tr')
    .filter({ hasText: 'Тянуть в неделю' });
  await row.dragTo(page.getByRole('region', { name: 'Текущая неделя' }));
  await expect.poll(() => api.posts.length).toBe(1);
  expect(api.posts[0]).toMatchObject({ action: 'moveTask', taskId: '301', to: '201' });
  await openSprintTab(page, 'Неделя');
  await expect(
    page.getByRole('region', { name: 'Неделя API' }).getByText('Тянуть в неделю'),
  ).toBeVisible();
});

test('спринты: размер и спринт видны в бэклоге без горизонтальной прокрутки', async ({ page }) => {
  await mockSprintBoard(page, boardFixture([], [sprintTask('301', 'Задача без размера')]));
  await page.goto('/sprints');
  await openSprintTab(page, 'Бэклог');
  const backlog = page.getByRole('region', { name: 'Бэклог' });
  await expect(backlog.getByRole('columnheader', { name: /Размер/ })).toBeVisible();
  await expect(backlog.getByRole('columnheader', { name: /Неделя/ })).toBeVisible();
  // Таблица не должна требовать прокрутки вправо: иначе имя задачи уезжает.
  const overflow = await backlog
    .locator('.overflow-x-auto')
    .evaluate((element) => element.scrollWidth - element.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});

test('спринты: поиск и сортировка бэклога, пачкой в спринт и пачкой исполнитель', async ({
  page,
}) => {
  const planned = sprintFixture('201', 'Неделя API', 'planned');
  const backlog = [
    sprintTask('401', 'Бета задача', { deadline: '2026-12-20T12:00:00+03:00', size: 'S' }),
    sprintTask('402', 'Альфа задача', { size: 'L' }),
    sprintTask('403', 'Гамма отчёт', { deadline: '2026-12-10T12:00:00+03:00' }),
  ];
  const api = await mockSprintBoard(page, boardFixture([planned], backlog));
  await page.goto('/sprints');
  await openSprintTab(page, 'Бэклог');

  const names = () =>
    page
      .getByRole('region', { name: 'Бэклог' })
      .locator('tbody tr')
      .evaluateAll((items) => items.map((item) => item.querySelector('button')?.textContent));
  await choose(page, page.getByRole('combobox', { name: 'Сортировка бэклога' }), 'title');
  await expect.poll(names).toEqual(['Альфа задача', 'Бета задача', 'Гамма отчёт']);
  await choose(page, page.getByRole('combobox', { name: 'Сортировка бэклога' }), 'deadline');
  await expect.poll(names).toEqual(['Гамма отчёт', 'Бета задача', 'Альфа задача']);
  await choose(page, page.getByRole('combobox', { name: 'Сортировка бэклога' }), 'size');
  await expect.poll(names).toEqual(['Альфа задача', 'Бета задача', 'Гамма отчёт']);
  await choose(page, page.getByRole('combobox', { name: 'Сортировка бэклога' }), 'unsized');
  await expect.poll(names).toEqual(['Гамма отчёт', 'Бета задача', 'Альфа задача']);
  // Выбор сортировки переживает перезагрузку.
  await page.reload();
  await expect.poll(names).toEqual(['Гамма отчёт', 'Бета задача', 'Альфа задача']);
  await choose(page, page.getByRole('combobox', { name: 'Сортировка бэклога' }), 'title');

  await page.getByRole('searchbox', { name: 'Поиск в бэклоге' }).fill('отчёт');
  await expect.poll(names).toEqual(['Гамма отчёт']);
  await page.getByRole('searchbox', { name: 'Поиск в бэклоге' }).fill('нет такой');
  await expect(page.getByText('Ничего не найдено по фильтру')).toBeVisible();
  await page.getByRole('searchbox', { name: 'Поиск в бэклоге' }).fill('');

  await page.getByRole('checkbox', { name: 'Выбрать задачу Бета задача' }).check();
  await page.getByRole('checkbox', { name: 'Выбрать задачу Альфа задача' }).check();
  await choose(page, page.getByRole('combobox', { name: 'Исполнитель выбранных' }), '2');
  await expect.poll(() => api.posts.length).toBe(2);
  expect(api.posts).toMatchObject([
    { action: 'setAssignee', taskId: '401', responsibleId: '2' },
    { action: 'setAssignee', taskId: '402', responsibleId: '2' },
  ]);

  await page.getByRole('checkbox', { name: 'Выбрать задачу Бета задача' }).check();
  await page.getByRole('checkbox', { name: 'Выбрать задачу Альфа задача' }).check();
  await choose(page, page.getByRole('combobox', { name: 'Перенести выбранные' }), '201');
  // 30 + 6 часов у одного человека: одно общее подтверждение на пачку.
  await page.getByRole('button', { name: 'Всё равно перенести' }).click();
  await expect.poll(() => api.posts.length).toBe(4);
  expect(api.posts.slice(2)).toMatchObject([
    { action: 'moveTask', taskId: '401', to: '201' },
    { action: 'moveTask', taskId: '402', to: '201' },
  ]);
});

test('спринты: пачка останавливается на сбое и оставляет выбранными недошедшие', async ({
  page,
}) => {
  const backlog = [
    sprintTask('601', 'Первая'),
    sprintTask('602', 'Вторая'),
    sprintTask('603', 'Третья'),
  ];
  const board = boardFixture([], backlog);
  const posts: string[] = [];
  await page.route('**/api/scrum**', (route) => route.fulfill({ json: { scrum: false } }));
  await page.route('**/api/sprints**', (route) => {
    const request = route.request();
    if (request.method() === 'GET') return route.fulfill({ json: board });
    posts.push((request.postDataJSON() as { taskId: string }).taskId);
    // Вторая запись падает: портал оборвал связь посреди пачки.
    return posts.length === 2
      ? route.fulfill({ status: 500, json: { message: 'портал недоступен' } })
      : route.fulfill({ json: { ok: true } });
  });
  await page.goto('/sprints');
  await openSprintTab(page, 'Бэклог');
  for (const title of ['Первая', 'Вторая', 'Третья'])
    await page.getByRole('checkbox', { name: `Выбрать задачу ${title}` }).check();
  await choose(page, page.getByRole('combobox', { name: 'Размер выбранных' }), 'S');
  await expect(page.getByText('Готово 1 из 3, остальные остались выбранными.')).toBeVisible();
  expect(posts).toEqual(['601', '602']);
  await expect(page.getByRole('checkbox', { name: 'Выбрать задачу Первая' })).not.toBeChecked();
  await expect(page.getByRole('checkbox', { name: 'Выбрать задачу Вторая' })).toBeChecked();
  await expect(page.getByRole('checkbox', { name: 'Выбрать задачу Третья' })).toBeChecked();
  await expect(page.getByText('Выбрано: 2')).toBeVisible();
});

test('спринты: XL ставится в бэклоге, но в спринт не попадает', async ({ page }) => {
  const active = sprintFixture('201', 'Неделя API', 'active');
  const inSprint = sprintTask('701', 'Уже в спринте', { size: 'M', sprintId: '201' });
  active.tasks.push(inSprint);
  const big = sprintTask('702', 'Огромная задача');
  const api = await mockSprintBoard(page, boardFixture([active], [big]));
  await page.goto('/sprints');

  // В спринте XL выбрать нельзя: в списке размеров только плановые.
  await page.getByRole('combobox', { name: 'Размер задачи Уже в спринте' }).click();
  await expect(page.getByRole('listbox').getByRole('option')).toHaveText([
    '—',
    'XXS (1 ч)',
    'XS (3 ч)',
    'S (6 ч)',
    'M (18 ч)',
    'L (30 ч)',
  ]);
  await page.keyboard.press('Escape');

  await openSprintTab(page, 'Бэклог');
  await choose(page, page.getByRole('combobox', { name: 'Размер задачи Огромная задача' }), 'XL');
  await expect.poll(() => api.posts.length).toBe(1);
  expect(api.posts[0]).toMatchObject({ action: 'setSize', taskId: '702', size: 'XL' });
  await expect(
    page.getByText('XL в неделю не попадает: разбейте задачу или поставьте размер меньше.'),
  ).toBeVisible();
  await expect(
    page.getByText('Слишком большая: разбейте задачу, в неделю она не попадёт.'),
  ).toBeVisible();
  // Перенос в спринт закрыт для XL.
  await expect(
    page.getByRole('combobox', { name: 'Неделя задачи Огромная задача' }),
  ).toBeDisabled();

  // Пачкой тоже не пройдёт, и ни одной записи не уйдёт.
  await page.getByRole('checkbox', { name: 'Выбрать задачу Огромная задача' }).check();
  await choose(page, page.getByRole('combobox', { name: 'Перенести выбранные' }), '201');
  await expect(page.getByText(/XL в неделю не попадает, снимите выбор/)).toBeVisible();
  expect(api.posts).toHaveLength(1);

  // Размер меньше снимает запрет.
  await choose(page, page.getByRole('combobox', { name: 'Размер задачи Огромная задача' }), 'S');
  await expect.poll(() => api.posts.length).toBe(2);
  await expect(page.getByRole('combobox', { name: 'Неделя задачи Огромная задача' })).toBeEnabled();
});

test('спринты: плашка человека в ёмкости показывает только его задачи', async ({ page }) => {
  const planned = sprintFixture('201', 'Неделя API', 'planned');
  planned.tasks.push(
    sprintTask('501', 'Задача Анны А', { size: 'L', sprintId: '201' }),
    sprintTask('502', 'Задача Анны Б', { size: 'M', sprintId: '201' }),
    sprintTask('503', 'Задача Дмитрия', {
      size: 'S',
      sprintId: '201',
      responsibleId: '2',
      responsibleName: 'Дмитрий Соколов',
    }),
  );
  await mockSprintBoard(page, boardFixture([planned], []));
  await page.goto('/sprints');
  // Ёмкость свёрнута на любом экране: в строке виден только перегруз.
  await page.getByRole('button', { name: 'Перегруз: 1' }).click();
  const chip = page.getByRole('button', { name: /Анна Кузнецова: 48 ч \/ 30 ч/ });
  await expect(chip).toContainText('Перегрузка: +18 ч');
  await chip.click();
  await expect(page.getByText('Задача Дмитрия')).toHaveCount(0);
  await expect(page.getByText('Задача Анны А')).toBeVisible();
  await expect(page.getByText('Исполнитель: Анна Кузнецова')).toBeVisible();
  await page.getByRole('button', { name: /^Сбросить \d/ }).click();
  await expect(page.getByText('Задача Дмитрия')).toBeVisible();
});

test('меню на компьютере сворачивается до иконок и помнит выбор', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop');
  await page.goto('/');
  const aside = page.getByRole('complementary');
  await expect(aside.getByRole('button', { name: 'Свернуть меню' })).toBeVisible();
  await expect(aside.getByText('Проекты', { exact: true })).toBeVisible();

  await aside.getByRole('button', { name: 'Свернуть меню' }).click();
  // Остались иконки: группы открываются панелью, списка проектов и подписей нет.
  await expect(aside.getByRole('button', { name: 'Развернуть меню' })).toBeVisible();
  await aside.getByRole('button', { name: 'Работа' }).click();
  await expect(aside.getByRole('link', { name: 'Главная' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(aside.getByText('Проекты', { exact: true })).toHaveCount(0);
  await expect(aside.getByText('BitrixFlow')).toHaveCount(0);
  expect((await aside.boundingBox())!.width).toBeLessThan(100);

  await page.reload();
  await expect(
    page.getByRole('complementary').getByRole('button', { name: 'Развернуть меню' }),
  ).toBeVisible();

  await page.getByRole('complementary').getByRole('button', { name: 'Развернуть меню' }).click();
  await expect(page.getByRole('complementary').getByText('Проекты', { exact: true })).toBeVisible();
});

test('спринты: при переносе между столбцами подсвечен столбец, а не обводка спринта', async ({
  page,
}) => {
  const active = sprintFixture('201', 'Текущая неделя', 'active', [
    sprintTask('301', 'Перетаскиваемая', { size: 'S', sprintId: '201' }),
  ]);
  await mockSprintBoard(page, boardFixture([active], []));
  await page.goto('/sprints');

  const board = page.getByRole('region', { name: 'Текущая неделя' });
  const card = board.locator('[data-task-id="301"]');
  const column = board.getByRole('region', { name: 'В работе', exact: true });
  const transfer = await page.evaluateHandle(() => new DataTransfer());
  await card.dispatchEvent('dragstart', { dataTransfer: transfer });
  await column.dispatchEvent('dragover', { dataTransfer: transfer });

  await expect(column).toHaveClass(/border-accent/);
  // Раньше всплытие dragover красило ещё и панель спринта.
  await expect(board).not.toHaveClass(/border-accent/);
});

test('мои задачи: блок «Мой спринт» показывает только мои задачи активного спринта', async ({
  page,
}) => {
  const active = sprintFixture('201', 'Неделя API', 'active');
  active.tasks.push(
    sprintTask('301', 'Моя в спринте', { size: 'S', sprintId: '201' }),
    sprintTask('302', 'Чужая в спринте', {
      size: 'S',
      sprintId: '201',
      responsibleId: '2',
      responsibleName: 'Дмитрий Соколов',
    }),
  );
  await mockSprintBoard(page, boardFixture([active], []));
  await page.goto('/my-tasks');
  const block = page.getByRole('region', { name: 'Мой спринт' });
  await expect(block.getByText('Моя в спринте')).toBeVisible();
  await expect(block.getByText('Чужая в спринте')).toHaveCount(0);
  await expect(block).toContainText('нагрузка 6 из 30 ч');
  await block.getByRole('button', { name: 'Моя в спринте' }).click();
  await expect(page).toHaveURL(/task=301/);
});

test('спринты: перегрузка подтверждается, отмена ничего не меняет, без исполнителя отдельно', async ({
  page,
}) => {
  const active = sprintFixture('201', 'Текущая неделя', 'active', [
    sprintTask('301', 'Большая задача', { size: 'M' }),
    sprintTask('302', 'Без владельца', { size: 'XS', responsibleId: '', responsibleName: '' }),
  ]);
  const api = await mockSprintBoard(
    page,
    boardFixture([active], [sprintTask('303', 'Ещё задача', { size: 'M' })]),
  );
  await page.goto('/sprints');
  await expect(page.getByText(/Без исполнителя: задач 1, часов 3/)).toBeVisible();
  await openSprintTab(page, 'Бэклог');

  const move = page.getByRole('combobox', { name: 'Неделя задачи Ещё задача' });
  await choose(page, move, '201');
  const ask = page.getByRole('alertdialog');
  await expect(ask).toContainText('36 ч');
  await ask.getByRole('button', { name: 'Отмена' }).click();
  expect(api.posts).toEqual([]);
  await expect(page.getByRole('region', { name: 'Бэклог' }).getByText('Ещё задача')).toBeVisible();

  await choose(page, move, '201');
  await ask.getByRole('button', { name: 'Всё равно перенести' }).click();
  await expect.poll(() => api.posts.length).toBe(1);
  expect(api.posts[0]).toMatchObject({ action: 'moveTask', taskId: '303', to: '201' });
  await openSprintTab(page, 'Неделя');

  const size = page.getByRole('combobox', { name: 'Размер задачи Ещё задача' });
  await choose(page, size, 'L');
  await expect(ask).toContainText('48 ч');
  await ask.getByRole('button', { name: 'Отмена' }).click();
  expect(api.posts).toHaveLength(1);
  await choose(page, size, 'L');
  await ask.getByRole('button', { name: 'Всё равно сохранить' }).click();
  await expect.poll(() => api.posts.length).toBe(2);
  expect(api.posts[1]).toMatchObject({ action: 'setSize', taskId: '303', size: 'L' });
});

test('спринты: исполнитель меняется в карточке с проверкой ёмкости', async ({ page }) => {
  const active = sprintFixture('201', 'Текущая неделя', 'active', [
    sprintTask('301', 'Большая задача', {
      size: 'L',
      responsibleId: '1',
      responsibleName: 'Анна Кузнецова',
    }),
    sprintTask('302', 'Переназначаемая задача', {
      size: 'S',
      responsibleId: '2',
      responsibleName: 'Дмитрий Соколов',
      sprintId: '201',
    }),
  ]);
  const api = await mockSprintBoard(page, boardFixture([active], []));
  await page.goto('/sprints');

  const assignee = page.getByRole('combobox', {
    name: 'Исполнитель задачи Переназначаемая задача',
  });
  await choose(page, assignee, '1');
  const ask = page.getByRole('alertdialog');
  await expect(ask).toContainText('36 ч');
  await ask.getByRole('button', { name: 'Отмена' }).click();
  expect(api.posts).toEqual([]);

  await choose(page, assignee, '1');
  await ask.getByRole('button', { name: 'Всё равно назначить' }).click();
  await expect.poll(() => api.posts.length).toBe(1);
  expect(api.posts[0]).toMatchObject({
    action: 'setAssignee',
    taskId: '302',
    responsibleId: '1',
  });
  await expect(page.getByRole('region', { name: 'Текущая неделя' })).toContainText(
    'Анна Кузнецова',
  );
});

test('спринты: перенос между спринтами и в бэклог с историей', async ({ page }) => {
  const task = sprintTask('301', 'Переносимая задача', { size: 'XS', sprintId: '201' });
  const active = sprintFixture('201', 'Текущая неделя', 'active', [task]);
  const planned = sprintFixture('202', 'Следующая неделя', 'planned');
  const done = sprintFixture('203', 'Прошлая неделя', 'completed', [
    sprintTask('300', 'Завершённая задача', {
      size: 'S',
      done: true,
      status: 'done',
      sprintId: '203',
    }),
  ]);
  const api = await mockSprintBoard(page, boardFixture([active, planned, done], []));
  await page.goto('/sprints');
  await openSprintTab(page, 'История');
  await expect(page.locator('summary').filter({ hasText: 'Прошлая неделя' })).toBeVisible();
  await openSprintTab(page, 'Неделя');

  await choose(
    page,
    page.getByRole('combobox', { name: 'Неделя задачи Переносимая задача' }),
    '202',
  );
  await expect.poll(() => api.posts.length).toBe(1);
  expect(api.posts[0]).toMatchObject({ action: 'moveTask', taskId: '301', to: '202' });
  await expect(
    page.getByText('Задача «Переносимая задача» перенесена в «Следующая неделя»'),
  ).toBeVisible();

  // Задача теперь в другом спринте: чтобы вернуть её, сначала переключаемся на него.
  await page.getByRole('tab', { name: /Следующая неделя/ }).click();
  await choose(
    page,
    page.getByRole('combobox', { name: 'Неделя задачи Переносимая задача' }),
    'backlog',
  );
  await expect.poll(() => api.posts.length).toBe(2);
  expect(api.posts[1]).toMatchObject({ action: 'moveTask', taskId: '301', to: 'backlog' });
  await expect(page.getByText('Задача «Переносимая задача» перенесена в «Бэклог»')).toBeVisible();
});

test('спринты: завершение с выбором судьбы незавершённых задач', async ({ page }) => {
  const active = sprintFixture('201', 'Текущая неделя', 'active', [
    sprintTask('301', 'Первая незавершённая', { size: 'S', sprintId: '201' }),
    sprintTask('302', 'Вторая незавершённая', { size: 'M', sprintId: '201' }),
    sprintTask('303', 'Готовая', { size: 'XS', done: true, status: 'done', sprintId: '201' }),
  ]);
  const planned = sprintFixture('202', 'Следующая неделя', 'planned');
  const api = await mockSprintBoard(page, boardFixture([active, planned], []));
  await page.goto('/sprints');
  await page.getByRole('button', { name: 'Завершить', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Завершить «Текущая неделя»?' });
  await dialog.getByLabel('Итог недели').fill('Закрыли главное, переносим хвосты');
  // Перед закрытием видно, что именно закрываем: задачи, план и факт.
  await expect(dialog.getByText('Задач: 1 из 3')).toBeVisible();
  await expect(dialog.getByText('план 27 ч')).toBeVisible();
  await expect(dialog.getByText('сделано 3 ч')).toBeVisible();
  await expect(dialog.getByText('Первая незавершённая')).toBeVisible();
  await expect(dialog.getByText('Вторая незавершённая')).toBeVisible();
  await expect(dialog.getByText('Готовая')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Все в следующую неделю' }).click();
  await choose(
    page,
    dialog.getByRole('combobox', { name: 'Куда перенести Вторая незавершённая после завершения' }),
    'backlog',
  );
  await dialog.getByRole('button', { name: 'Завершить неделю' }).click();
  await expect.poll(() => api.posts.length).toBe(1);
  expect(api.posts[0]).toMatchObject({
    action: 'completeSprint',
    sprintId: '201',
    summary: 'Закрыли главное, переносим хвосты',
    moves: [
      { taskId: '301', to: '202' },
      { taskId: '302', to: 'backlog' },
    ],
  });
});

test('спринты: перегрузка при завершении подтверждается, отмена ничего не отправляет', async ({
  page,
}) => {
  const active = sprintFixture('201', 'Текущая неделя', 'active', [
    sprintTask('301', 'Переносимая задача', { size: 'M', sprintId: '201' }),
  ]);
  const planned = sprintFixture('202', 'Следующая неделя', 'planned', [
    sprintTask('302', 'Задача следующей недели', { size: 'M', sprintId: '202' }),
  ]);
  const api = await mockSprintBoard(page, boardFixture([active, planned], []));
  await page.goto('/sprints');
  await page.getByRole('button', { name: 'Завершить', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Завершить «Текущая неделя»?' });
  await choose(
    page,
    dialog.getByRole('combobox', { name: 'Куда перенести Переносимая задача после завершения' }),
    '202',
  );
  await dialog.getByRole('button', { name: 'Завершить неделю' }).click();
  const ask = page.getByRole('alertdialog');
  await expect(ask).toContainText('36 ч');
  await ask.getByRole('button', { name: 'Отмена' }).click();
  expect(api.posts).toEqual([]);

  await dialog.getByRole('button', { name: 'Завершить неделю' }).click();
  await ask.getByRole('button', { name: 'Всё равно завершить' }).click();
  await expect.poll(() => api.posts.length).toBe(1);
  expect(api.posts[0]).toMatchObject({
    action: 'completeSprint',
    sprintId: '201',
    moves: [{ taskId: '301', to: '202' }],
  });
});

test('карточка: служебные теги скрыты и сохраняются при обычной правке и размере', async ({
  page,
}) => {
  await page.route('**/api/tasks/all**', async (route) => {
    try {
      const response = await route.fetch();
      const body = await response.json();
      for (const task of body.tasks || []) {
        if (String(task.id || task.ID) === '101') {
          task.tags = ['регрессия', 'sprint:55', 'size:M'];
        }
      }
      await route.fulfill({ json: body });
    } catch {
      // Новый запрос списка отменил предыдущий: его ответ уже не нужен.
      await route.abort().catch(() => {});
    }
  });
  let portalTags = ['регрессия', 'sprint:55', 'size:M'];
  await page.route('**/api/bitrix/tasks.task.get**', (route) =>
    route.fulfill({
      json: {
        result: {
          task: {
            id: '101',
            title: 'Перевести справочники на GraphQL',
            description: 'Описание задачи 101',
            status: '2',
            priority: '2',
            groupId: '10',
            responsibleId: '1',
            responsible: { id: '1', name: 'Анна Кузнецова' },
            createdBy: '1',
            creator: { id: '1', name: 'Анна Кузнецова' },
            chatId: '1',
            commentsCount: '0',
            parentId: '0',
            stageId: '100',
            tags: portalTags,
          },
        },
      },
    }),
  );
  const updates: Record<string, unknown>[] = [];
  await page.route('**/api/bitrix/tasks.task.update**', async (route) => {
    const fields = new URLSearchParams(route.request().postData() || '').get('fields');
    if (fields) {
      const parsed = JSON.parse(fields);
      updates.push(parsed);
      if (Array.isArray(parsed.TAGS)) portalTags = parsed.TAGS;
    }
    await route.fulfill({ json: { result: { task: { id: '101' } } } });
  });
  await page.goto('/all-tasks');
  await settle(page);
  await page.getByRole('button', { name: 'Перевести справочники на GraphQL' }).first().click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('button', { name: 'Убрать тег регрессия' })).toBeVisible();
  await expect(dialog.getByText('sprint:55')).toHaveCount(0);
  await expect(dialog.getByText('size:M')).toHaveCount(0);
  await expect(dialog.getByText('bitrixflow:sprint')).toHaveCount(0);

  await dialog.getByLabel('Добавить тег').fill('новая');
  await dialog.getByLabel('Добавить тег').press('Enter');
  await expect.poll(() => updates.length).toBe(1);
  expect(updates[0].TAGS).toEqual(
    expect.arrayContaining(['регрессия', 'новая', 'sprint:55', 'size:M']),
  );

  await choose(page, dialog.getByRole('combobox', { name: 'Размер задачи' }), 'L');
  await expect.poll(() => updates.length).toBe(2);
  // Размер теперь обычный тег: старая запись `size:M` при записи заменяется на `L`.
  const tags = updates[1].TAGS as string[];
  expect(tags).toEqual(expect.arrayContaining(['регрессия', 'новая', 'sprint:55', 'L']));
  expect(tags.some((tag) => tag.startsWith('size:'))).toBe(false);
});

test('карточка: служебную задачу спринта нельзя удалить или править тегами', async ({ page }) => {
  await page.route('**/api/tasks/all**', async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    for (const task of body.tasks || []) {
      if (String(task.id || task.ID) === '101') {
        task.tags = ['bitrixflow:sprint', 'size:M'];
      }
    }
    await route.fulfill({ json: body });
  });
  await page.goto('/all-tasks');
  await settle(page);
  await page.getByRole('button', { name: 'Перевести справочники на GraphQL' }).first().click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText(/Это служебная задача спринта/)).toBeVisible();
  await expect(dialog.getByLabel('Добавить тег')).toHaveCount(0);
  await expect(dialog.getByRole('combobox', { name: 'Размер задачи' })).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: 'Начать' })).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: 'Завершить', exact: true })).toHaveCount(0);
  await expect(dialog.getByRole('combobox', { name: 'Проект', exact: true })).toBeDisabled();
  await dialog.getByRole('button', { name: 'Действия с задачей' }).click();
  await expect(page.getByRole('menuitem', { name: 'Удалить задачу' })).toHaveCount(0);
});

test('карточка: смена проекта задачи из спринта заблокирована до переноса в бэклог', async ({
  page,
}) => {
  await page.route('**/api/tasks/all**', async (route) => {
    try {
      const response = await route.fetch();
      const body = await response.json();
      for (const task of body.tasks || []) {
        if (String(task.id || task.ID) === '101') {
          task.tags = ['регрессия', 'sprint:55', 'size:M'];
        }
      }
      await route.fulfill({ json: body });
    } catch {
      // Новый запрос списка отменил предыдущий: его ответ уже не нужен.
      await route.abort().catch(() => {});
    }
  });
  const updates: Record<string, unknown>[] = [];
  await page.route('**/api/bitrix/tasks.task.update**', async (route) => {
    const fields = new URLSearchParams(route.request().postData() || '').get('fields');
    if (fields) updates.push(JSON.parse(fields));
    await route.fulfill({ json: { result: { task: { id: '101' } } } });
  });
  await page.goto('/all-tasks');
  await settle(page);
  await page.getByRole('button', { name: 'Перевести справочники на GraphQL' }).first().click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('combobox', { name: 'Проект', exact: true })).toBeDisabled();
  await expect(dialog.getByRole('button', { name: 'Открыть спринты' })).toBeVisible();
  expect(updates).toEqual([]);
  await dialog.getByRole('button', { name: 'Открыть спринты' }).click();
  await expect(page).toHaveURL(/\/sprints\?tab=backlog/);
});

test('канбан: размер виден, служебные теги не попадают в чипы', async ({ page }) => {
  await page.route('**/api/tasks/all**', async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    const items =
      body.tasks ||
      body.columns?.flatMap((column: { tasks?: unknown[] }) => column.tasks || []) ||
      [];
    for (const task of items) {
      if (String(task.id || task.ID) === '101') {
        task.tags = ['регрессия', 'sprint:55', 'size:M'];
      }
    }
    await route.fulfill({ json: body });
  });
  await page.goto('/projects/10');
  await settle(page);
  // Часы размера настраиваются, поэтому на карточке только имя размера.
  await expect(page.getByTitle('Размер задачи').first()).toHaveText('M');
  await expect(page.getByText('регрессия').first()).toBeVisible();
  await expect(page.getByText('sprint:55')).toHaveCount(0);
  await expect(page.getByText('size:M')).toHaveCount(0);
});

test('вход возвращает на страницу, с которой выкинуло', async ({ browser, baseURL }) => {
  // Без входа: newContext в тесте берёт storageState из настроек проекта.
  const context = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
  const page = await context.newPage();
  await page.goto('/analytics?from=2026-11-01&to=2026-11-30');
  await expect(page).toHaveURL(/\/login\?next=/);
  // Ссылка рендерится на сервере: раньше в ней всегда был next=/.
  await expect(page.getByRole('link', { name: 'Войти через Битрикс' })).toHaveAttribute(
    'href',
    `/api/oauth?next=${encodeURIComponent('/analytics?from=2026-11-01&to=2026-11-30')}`,
  );
  await page.getByLabel(/логин/i).fill('tester');
  await page.getByLabel(/пароль/i).fill('tester-password');
  await page.getByRole('button', { name: 'Войти' }).click();
  await expect(page).toHaveURL(/\/analytics\?from=2026-11-01&to=2026-11-30$/);
  await context.close();
});

test('все задачи: теги Bitrix в форме объекта не ломают загрузку списка', async ({ page }) => {
  await page.route('**/api/tasks/all**', async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    for (const task of body.tasks || []) {
      if (String(task.id) === '101')
        task.tags = { 1: { id: 1, title: 'Баг' }, 2: { id: 2, title: 'часы-брак' } };
    }
    await route.fulfill({ json: body });
  });
  await page.goto('/all-tasks');
  await settle(page);

  await expect(page.getByText('Перевести справочники на GraphQL')).toBeVisible();
  await expect(page.getByText('Не удалось загрузить страницу. Повторите попытку.')).toHaveCount(0);
});

test('все задачи: массовый запуск не ограничивает человека одной задачей', async ({ page }) => {
  let starts = 0;
  await page.route('**/api/bitrix/tasks.task.start', (route) => {
    starts += 1;
    return route.fulfill({ json: { result: true } });
  });
  await page.goto('/all-tasks');
  await settle(page);
  await page.getByRole('checkbox', { name: 'Выбрать задачу Описать схему подписок' }).check();
  await page.getByRole('checkbox', { name: 'Выбрать задачу Подготовить креативы' }).check();
  await choose(page, page.getByRole('combobox', { name: 'Сменить статус' }), 'in_progress');

  await expect.poll(() => starts).toBe(2);
  await expect(page.getByText('В работе может быть только одна задача на человека')).toHaveCount(0);
});

test('все задачи: группировка по проекту не двоит группу и не оставляет пустую подпись', async ({
  page,
}) => {
  await page.goto('/all-tasks');
  await settle(page);
  await page.getByRole('combobox', { name: 'Группировка' }).click();
  await page.getByRole('option', { name: 'По проекту' }).click();
  await expect(page.locator('tbody tr td[colspan]').first()).toBeVisible();
  await settle(page);
  const headers = await page.locator('tbody tr td[colspan] button').allInnerTexts();
  expect(headers.length).toBeGreaterThan(1);
  const labels = headers.map((header) => header.replace(/\s+\d+$/g, '').trim());
  expect(new Set(labels).size).toBe(labels.length);
  expect(labels.every((label) => label && label !== '—')).toBe(true);
});

test('все задачи: колонки «Спринт» и «Постановщик» переживают перезагрузку', async ({ page }) => {
  await page.goto('/all-tasks');
  await settle(page);
  await page.getByRole('button', { name: 'Поля', exact: true }).click();
  const sprint = page.getByRole('checkbox', { name: 'Спринт', exact: true });
  const creator = page.getByRole('checkbox', { name: 'Постановщик', exact: true });
  // Сервер хранит раскладку по allow-листу: раньше эти два ключа из него выпадали,
  // и колонки исчезали после любого сохранения раскладки.
  if (await sprint.isChecked()) await sprint.uncheck();
  await sprint.check();
  if (await creator.isChecked()) await creator.uncheck();
  await creator.check();
  await page.keyboard.press('Escape');
  // Раскладка сохраняется с задержкой 400 мс: без ожидания перезагрузка
  // успевает прочитать прежнюю запись.
  await page.waitForTimeout(800);
  await page.reload();
  await expect(page.getByRole('columnheader', { name: /Спринт/ })).toBeVisible();
  await expect(page.getByRole('columnheader', { name: /Постановщик/ })).toBeVisible();
});

test('все задачи: колонка «Размер» ставит размер прямо в строке', async ({ page }) => {
  await page.goto('/all-tasks');
  await page.getByRole('button', { name: 'Поля', exact: true }).click();
  await page.getByRole('checkbox', { name: 'Размер', exact: true }).check();
  await page.keyboard.press('Escape');
  const select = page.getByRole('combobox', { name: /^Размер: —/ }).first();
  await expect(select).toBeVisible();
  // Размер уходит обычным тегом `M`, без префикса `size:`, как его ставит команда руками.
  const saved = page.waitForRequest((request) => {
    const raw = request.postData();
    if (!raw) return false;
    // Прокси Битрикса шлёт форму, а не JSON.
    const field = new URLSearchParams(raw).get('fields');
    if (!field) return false;
    try {
      const tags: string[] = (JSON.parse(field) as { TAGS?: string[] }).TAGS || [];
      return tags.includes('M') && !tags.some((tag) => /^size:/i.test(tag));
    } catch {
      return false;
    }
  });
  await choose(page, select, 'M');
  await saved;
});

test('все задачи: приоритет P и тип видны сразу и работают как фильтры', async ({ page }) => {
  await page.goto('/all-tasks');
  // Колонки включены по умолчанию: приоритет P и тип стоят в таблице без «Полей».
  const row = page.getByRole('row').filter({ hasText: 'Перевести справочники на GraphQL' });
  await expect(row.getByRole('combobox', { name: /^Приоритет: P1/ })).toBeVisible();
  await expect(row.getByRole('combobox', { name: /^Тип: Баг/ })).toBeVisible();

  await page
    .getByRole('button', { name: /Фильтры/ })
    .first()
    .click();
  await page.getByRole('button', { name: 'Фильтр', exact: true }).click();
  const filterPanel = page.getByRole('dialog');
  await filterPanel.getByRole('button', { name: 'Тип', exact: true }).click();
  await filterPanel.getByRole('checkbox', { name: 'Баг', exact: true }).check();
  await page.keyboard.press('Escape');
  await expect(page.getByText('Перевести справочники на GraphQL')).toBeVisible();
  await expect(page.getByText('Свести бюджет кампании')).toHaveCount(0);
});

test('спринты: активный спринт можно остановить, завершённый вернуть', async ({ page }) => {
  const active = sprintFixture('201', 'Текущая неделя', 'active', []);
  const done = sprintFixture('199', 'Прошлая неделя', 'completed', []);
  const api = await mockSprintBoard(page, boardFixture([active, done], []));
  await page.goto('/sprints');
  await page.getByRole('button', { name: 'Стоп', exact: true }).click();
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: 'Остановить', exact: true })
    .click();
  await expect.poll(() => api.posts.length).toBe(1);
  expect(api.posts[0]).toMatchObject({ action: 'stopSprint', sprintId: '201' });
  await expect(page.getByText('Неделя остановлена')).toBeVisible();

  await openSprintTab(page, 'История');
  await page
    .getByRole('region', { name: 'История недель' })
    .locator('summary')
    .filter({ hasText: 'Прошлая неделя' })
    .click();
  await page.getByRole('button', { name: 'Вернуть из завершённых' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Вернуть', exact: true }).click();
  await expect.poll(() => api.posts.length).toBe(2);
  expect(api.posts[1]).toMatchObject({ action: 'reopenSprint', sprintId: '199' });
});

test('спринты: в истории размер и исполнитель стоят колонками друг под другом', async ({
  page,
}) => {
  const tasks = [
    sprintTask('901', 'Первая задача истории', {
      size: 'XXS',
      responsibleName: 'Анатолий Бобровский',
    }),
    sprintTask('902', 'Вторая задача истории', {
      size: 'M',
      responsibleName: 'Максим Мясищев',
    }),
    sprintTask('903', 'Третья задача истории', {
      size: 'S',
      responsibleName: 'Анатолий Бобровский',
    }),
  ];
  const done = sprintFixture('199', 'Прошлая неделя', 'completed', tasks);
  await mockSprintBoard(page, boardFixture([done], []));
  await page.goto('/sprints');
  await openSprintTab(page, 'История');
  await page
    .getByRole('region', { name: 'История недель' })
    .locator('summary')
    .filter({ hasText: 'Прошлая неделя' })
    .click();

  const columns = await page
    .getByRole('region', { name: 'История недель' })
    .locator('li button')
    .evaluateAll((buttons) =>
      buttons.map((button) => {
        const spans = [...button.querySelectorAll('span')];
        const chip = spans.find((span) => /^(XXS|XS|S|M|L|XL) - /.test(span.textContent || ''));
        const name = spans.find((span) =>
          /(Анатолий Бобровский|Максим Мясищев)/.test(span.textContent || ''),
        );
        const chipRect = chip?.getBoundingClientRect();
        const nameRect = name?.getBoundingClientRect();
        return {
          chipX: chipRect?.x,
          chipWidth: chipRect?.width,
          nameX: nameRect?.x,
        };
      }),
    );

  expect(columns).toHaveLength(3);
  for (const column of columns) {
    expect(column.chipX).toBeDefined();
    expect(column.nameX).toBeDefined();
  }
  expect(new Set(columns.map((column) => Math.round(column.chipX!)))).toEqual(
    new Set([Math.round(columns[0].chipX!)]),
  );
  expect(new Set(columns.map((column) => Math.round(column.chipWidth!)))).toEqual(
    new Set([Math.round(columns[0].chipWidth!)]),
  );
  expect(new Set(columns.map((column) => Math.round(column.nameX!)))).toEqual(
    new Set([Math.round(columns[0].nameX!)]),
  );
});

test('спринты: чужой неделей не управляют, но задачи в неё добавлять можно', async ({ page }) => {
  const active = sprintFixture('201', 'Чужая неделя', 'active', []);
  active.ownerId = '2';
  active.canManage = false;
  await mockSprintBoard(page, boardFixture([active], []));
  await page.goto('/sprints');

  const week = page.getByRole('region', { name: 'Чужая неделя' });
  await expect(week.getByText('Управлять неделей может только администратор')).toBeVisible();
  await expect(week.getByRole('button', { name: 'Стоп' })).toBeDisabled();
  await expect(week.getByRole('button', { name: 'Завершить' })).toBeDisabled();
  await expect(week.getByRole('button', { name: 'Изменить неделю' })).toBeDisabled();
  // Состав недели это работа команды, её не запираем.
  await expect(week.getByRole('button', { name: 'Добавить задачу' })).toBeEnabled();
});

test(
  'спринты: при возврате на неделю доска прокручивается к задачам',
  { tag: '@mobile' },
  async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'mobile');
    const active = sprintFixture('201', 'Текущая неделя', 'active', [
      sprintTask('301', 'Готовая задача', { status: '5', done: true, sprintId: '201' }),
    ]);
    await mockSprintBoard(page, boardFixture([active], []));
    await page.goto('/sprints?tab=backlog');
    await openSprintTab(page, 'Неделя');
    const scroller = page.locator('[data-sprint-status]').first().locator('..');
    await expect.poll(() => scroller.evaluate((element) => element.scrollLeft)).toBeGreaterThan(0);
  },
);

test('спринты: переключатель недель показывает выбранный спринт, а не все сразу', async ({
  page,
}) => {
  const active = sprintFixture('201', 'Текущая неделя', 'active', [
    sprintTask('901', 'Собрать отчёт', { size: 'M' }),
    sprintTask('902', 'Починить выгрузку', { size: 'M' }),
  ]);
  const planned = sprintFixture('202', 'Следующая неделя', 'planned', []);
  await mockSprintBoard(page, boardFixture([active, planned], []));
  await page.goto('/sprints');

  const tabs = page.getByRole('tablist', { name: 'Переключение недель' });
  await expect(tabs.getByRole('tab')).toHaveCount(2);
  await expect(tabs.getByRole('tab', { name: /Текущая неделя/ })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  // Во вкладке видно, что неделя несёт: две задачи по 18 ч.
  await expect(tabs.getByRole('tab', { name: /Текущая неделя/ })).toContainText('2 задач, 36 ч');
  // План больше ёмкости одного человека: строка плана говорит об этом прямо.
  await expect(page.getByText('План 36 ч при ёмкости 30 ч: не влезает')).toBeVisible();
  // Фильтры живут внутри вкладки и не переносятся в бэклог.
  await expect(page.getByRole('tablist', { name: 'Раздел спринтов' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Текущая неделя' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Следующая неделя' })).toHaveCount(0);

  await tabs.getByRole('tab', { name: /Следующая неделя/ }).click();
  await expect(page.getByRole('region', { name: 'Следующая неделя' })).toBeInViewport();
  await expect(page.getByRole('region', { name: 'Текущая неделя' })).toHaveCount(0);
  await expect(tabs.getByRole('tab', { name: /Следующая неделя/ })).toHaveAttribute(
    'aria-selected',
    'true',
  );
});

test('спринты: история показывает часы недели и сравнивает две недели', async ({ page }) => {
  const older = sprintFixture('301', 'Неделя 24.11', 'completed', [
    sprintTask('911', 'Собрать метрики', { size: 'L', done: false }),
  ]);
  const newer = sprintFixture('302', 'Неделя 01.12', 'completed', [
    sprintTask('912', 'Закрыть отчёт', { size: 'M', done: true, status: '5' }),
    sprintTask('913', 'Починить ленту', { size: 'S', done: true, status: '5' }),
  ]);
  newer.result = 'Закрыли отчёт и ленту';
  await mockSprintBoard(page, boardFixture([newer, older], []));
  await page.goto('/sprints');
  await openSprintTab(page, 'История');

  const history = page.getByRole('region', { name: 'История недель' });
  // В свёрнутой строке уже видно, сколько сделано из плана.
  await expect(history).toContainText('Задачи: 2 из 2');
  await expect(history).toContainText('Часы: 24 из 24');

  await history.locator('summary').filter({ hasText: 'Неделя 01.12' }).click();
  await expect(history).toContainText('Итог: Закрыли отчёт и ленту');
  await history.getByText('Сравнить недели').click();
  const table = history.getByRole('table');
  await expect(table).toBeVisible();
  await expect(table).toContainText('Показатель');
  await expect(table).toContainText('Сделано');
  await expect(table).toContainText('Разница');
  // Обе недели есть в выборе, и таблица считает по ним, а не по пустым значениям.
  await expect(table).toContainText('24');
});

test('спринты: конец недели показывается в поясе команды, а не сдвигом портала', async ({
  page,
}) => {
  const planned = sprintFixture('201', 'Неделя 07.12–13.12', 'planned');
  // Портал в +05 отдаёт конец воскресенья как понедельник 01:59; раньше это
  // превращалось в «7 дек. – 14 дек.» при названии 07.12–13.12.
  planned.dateStart = '2026-12-07T02:00:00+05:00';
  planned.dateEnd = '2026-12-14T01:59:00+05:00';
  await mockSprintBoard(page, boardFixture([planned], []));
  await page.goto('/sprints');
  await expect(page.getByText('7 дек. – 13 дек.')).toBeVisible();
});

test('спринты: задачу можно создать сразу в неделе', async ({ page }) => {
  const planned = sprintFixture('201', 'Неделя API', 'planned');
  const api = await mockSprintBoard(page, boardFixture([planned], []));
  await page.route('**/api/bitrix/tasks.task.add**', (route) =>
    route.fulfill({ json: { result: { task: { id: '999' } } } }),
  );
  await page.goto('/sprints');

  await page.getByRole('button', { name: 'Добавить задачу' }).click();
  const dialog = page.getByRole('dialog', { name: 'Задача в неделю' });
  await dialog.getByLabel('Название').fill('Новая задача недели');
  await dialog.getByRole('button', { name: 'Добавить' }).click();

  // Задача создаётся в портале и сразу получает тег спринта.
  await expect.poll(() => api.posts.length).toBe(1);
  expect(api.posts[0]).toMatchObject({ action: 'moveTask', taskId: '999', to: '201' });
  await expect(page.getByText('Задача добавлена в «Неделя API»')).toBeVisible();
});

test('спринты: вторую неделю планируют заранее, но запустить её можно только после текущей', async ({
  page,
}) => {
  const first = sprintFixture('201', 'Текущая неделя', 'active', []);
  const second = sprintFixture('202', 'Следующая неделя', 'planned', []);
  const api = await mockSprintBoard(page, boardFixture([first, second], []));
  await page.goto('/sprints');

  // Запланированная неделя открывается вкладкой: её видно и можно наполнять заранее.
  const tabs = page.getByRole('tablist', { name: 'Переключение недель' });
  await tabs.getByRole('tab', { name: /Следующая неделя/ }).click();
  await expect(page.getByRole('region', { name: 'Следующая неделя' })).toBeVisible();

  // Пока идёт текущая, запуск заблокирован: у команды один пул часов.
  await expect(page.getByRole('button', { name: 'Запустить' })).toBeDisabled();
  await expect(page.getByText('Сначала завершите текущую неделю')).toBeVisible();
  expect(api.posts).toEqual([]);

  // Текущая неделя по-прежнему открывается вкладкой и остаётся активной.
  await tabs.getByRole('tab', { name: /Текущая неделя/ }).click();
  await expect(page.getByRole('region', { name: 'Текущая неделя' })).toBeVisible();
  await expect(tabs.getByRole('tab', { name: /Текущая неделя/ })).toHaveAttribute(
    'aria-selected',
    'true',
  );
});

test('мои задачи: страницы списка листаются вперёд, а не возвращаются на первую', async ({
  page,
}) => {
  const total = 120;
  await page.route('**/api/tasks/all**', (route) => {
    const url = new URL(route.request().url());
    const number = Number(url.searchParams.get('page')) || 1;
    const limit = Number(url.searchParams.get('limit')) || 50;
    const tasks = Array.from({ length: Math.min(limit, total - (number - 1) * limit) }, (_, i) => {
      const id = (number - 1) * limit + i + 1;
      return { id: String(id), title: `Задача страницы ${id}`, status: '2', stageId: '0' };
    });
    return route.fulfill({ json: { tasks, total, page: number, nextOffset: null } });
  });
  await page.goto('/my-tasks');
  const pagination = page.getByLabel('Пагинация');
  await expect(page.getByText('Задача страницы 1', { exact: true })).toBeVisible();
  await pagination.getByRole('button', { name: 'Вперёд' }).click();
  await expect(page.getByText('Задача страницы 51', { exact: true })).toBeVisible();
  // Смена страницы уводит список в начало: первая задача новой страницы у шапки.
  const firstOnPage = await page.getByText('Задача страницы 51', { exact: true }).boundingBox();
  expect(firstOnPage?.y).toBeLessThan(400);
  await expect(page.getByText(/страница 2 из 3/)).toBeVisible();
  await pagination.getByRole('button', { name: 'Вперёд' }).click();
  await expect(page.getByText('Задача страницы 101', { exact: true })).toBeVisible();
});

test('мои задачи: таблица не создаёт второй вертикальный скролл', async ({ page }) => {
  await page.route('**/api/tasks/all**', (route) => {
    const tasks = Array.from({ length: 50 }, (_, index) => ({
      id: String(index + 1),
      title: `Задача ${index + 1}`,
      status: '2',
      stageId: '0',
    }));
    return route.fulfill({ json: { tasks, total: 50, page: 1, nextOffset: null } });
  });
  await page.goto('/my-tasks');
  await expect(page.getByText('Задача 1', { exact: true })).toBeVisible();
  const overflow = await page
    .locator('table')
    .first()
    .evaluate((table) => {
      const scroller = table.parentElement;
      return scroller ? scroller.scrollHeight - scroller.clientHeight : 0;
    });
  expect(overflow).toBeLessThanOrEqual(1);
});

test('проект: пагинация списка всегда в видимой части окна и листает страницы', async ({
  page,
}, testInfo) => {
  // На телефоне нумерация идёт обычным потоком после списка и при смене
  // страницы уезжает вверх вместе со списком: прилипания к низу там нет.
  test.skip(testInfo.project.name === 'mobile');
  const total = 120;
  await page.route('**/api/tasks/all**', (route) => {
    const url = new URL(route.request().url());
    const number = Number(url.searchParams.get('page')) || 1;
    const limit = Number(url.searchParams.get('limit')) || 50;
    const tasks = Array.from({ length: Math.min(limit, total - (number - 1) * limit) }, (_, i) => {
      const id = (number - 1) * limit + i + 1;
      return { id: String(id), title: `Задача проекта ${id}`, status: '2', stageId: '0' };
    });
    return route.fulfill({ json: { tasks, total, page: number, nextOffset: null } });
  });
  await page.goto('/projects/0?filters=all&group=none');
  const next = page.getByLabel('Пагинация').getByRole('button', { name: 'Вперёд' });
  await expect(next).toBeInViewport();
  await next.click();
  await expect(page.getByText('Задача проекта 51', { exact: true })).toBeVisible();
  await expect(next).toBeInViewport();
});

test('спринты: повтор создания недели использует тот же requestId', async ({ page }) => {
  await mockSprintBoard(page, boardFixture([], []));
  let attempts = 0;
  let firstRequestId = '';
  await page.route('**/api/sprints', async (route) => {
    const request = route.request();
    if (request.method() === 'POST') {
      const body = request.postDataJSON() as SprintPost & { requestId?: string };
      if (body.action === 'createSprint') {
        attempts += 1;
        if (attempts === 1) {
          firstRequestId = body.requestId || '';
          await route.fulfill({ status: 500, json: { message: 'Ответ потерян' } });
          return;
        }
        expect(body.requestId).toBe(firstRequestId);
        await route.fulfill({
          json: {
            ok: true,
            sprintId: '201',
            name: body.name,
            goal: body.goal,
            status: 'planned',
            dateStart: body.dateStart,
            dateEnd: body.dateEnd,
          },
        });
        return;
      }
    }
    await route.fallback();
  });
  await page.goto('/sprints');
  await page.getByRole('button', { name: 'Новая неделя', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Новая неделя' });
  await dialog.getByLabel('Название').fill('Неделя ретрая');
  await dialog.getByRole('button', { name: 'Создать', exact: true }).click();
  await expect(dialog.getByText(/Создание не подтверждено/)).toBeVisible();
  await dialog.getByRole('button', { name: 'Создать', exact: true }).click();
  await expect(page.getByText('Спринт создан')).toBeVisible();
  expect(firstRequestId).not.toBe('');
  expect(attempts).toBe(2);
});

test('спринты: GET во время POST не затирает оптимистичную правку', async ({ page }) => {
  const active = sprintFixture('201', 'Текущая неделя', 'active', [
    sprintTask('301', 'Задача для гонки', { size: 'S', sprintId: '201' }),
  ]);
  const board = boardFixture([active], []);
  await mockSprintBoard(page, board);
  await page.addInitScript(() => {
    const sources: unknown[] = [];
    (window as unknown as { __sprintEventSources: unknown[] }).__sprintEventSources = sources;
    class MockEventSource {
      onmessage: ((message: { data: string; lastEventId: string }) => void) | null = null;
      onopen: (() => void) | null = null;
      onerror: (() => void) | null = null;
      constructor() {
        sources.push(this);
      }
      close() {}
    }
    (window as unknown as { EventSource: typeof MockEventSource }).EventSource = MockEventSource;
  });
  let release = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let postStarted = false;
  let staleGets = 0;
  await page.route('**/api/sprints', async (route) => {
    const request = route.request();
    if (request.method() === 'GET') {
      staleGets += 1;
      await route.fulfill({ json: board });
      return;
    }
    const body = request.postDataJSON() as SprintPost;
    if (body.action === 'setSize') {
      postStarted = true;
      await gate;
      await route.fulfill({ json: { ok: true } });
      return;
    }
    await route.fallback();
  });
  await page.goto('/sprints');
  const size = page.getByRole('combobox', { name: 'Размер задачи Задача для гонки' });
  await choose(page, size, 'M');
  await expect.poll(() => postStarted).toBe(true);
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (window as unknown as { __sprintEventSources: unknown[] }).__sprintEventSources.length,
      ),
    )
    .toBeGreaterThan(0);
  await page.evaluate(() => {
    const sources = (
      window as unknown as {
        __sprintEventSources: Array<{
          onmessage?: (message: { data: string; lastEventId: string }) => void;
        }>;
      }
    ).__sprintEventSources;
    sources[0]?.onmessage?.({
      data: JSON.stringify({ type: 'tasks-changed' }),
      lastEventId: '1',
    });
  });
  await expect.poll(() => staleGets).toBeGreaterThan(0);
  release();
  await expect(size).toContainText('M');
  await page.waitForTimeout(300);
  await expect(size).toContainText('M');
});

test('спринты: карточка листает задачи без закрытия', async ({ page }) => {
  const active = sprintFixture('201', 'Текущая неделя', 'active', [
    sprintTask('301', 'Первая задача', { size: 'S', sprintId: '201' }),
    sprintTask('302', 'Вторая задача', { size: 'S', sprintId: '201' }),
  ]);
  await mockSprintBoard(page, boardFixture([active], []));
  await page.goto('/sprints');

  await page.getByRole('button', { name: 'Первая задача' }).first().click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toHaveAttribute('aria-modal', 'false');
  await expect(dialog).toHaveClass(/animate-slide-in-right/);
  await expect(dialog.getByText('1 из 2')).toBeVisible();
  await dialog.getByRole('button', { name: 'Следующая задача' }).click();
  await expect(dialog.getByText('2 из 2')).toBeVisible();
  await expect(dialog.getByRole('heading', { name: 'Вторая задача' })).toBeVisible();
});

test('спринты: пустой результат фильтра не выглядит как пустая доска', async ({ page }) => {
  const active = sprintFixture('201', 'Текущая неделя', 'active', [
    sprintTask('301', 'Чужая задача', {
      size: 'S',
      sprintId: '201',
      responsibleId: '2',
      responsibleName: 'Дмитрий Соколов',
    }),
  ]);
  await mockSprintBoard(page, boardFixture([active], []));
  await page.goto('/sprints');

  await page.getByRole('button', { name: 'Мои', exact: true }).click();
  await expect(page.getByText('Нет задач по фильтру')).toBeVisible();
  await page.getByRole('button', { name: 'Сбросить фильтры' }).click();
  await expect(page.getByText('Чужая задача')).toBeVisible();
});

test(
  'спринты: длинная карточка недели не перекрывает массовые действия',
  {
    tag: '@mobile',
  },
  async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'mobile');
    const active = sprintFixture(
      '201',
      'Очень длинное название недели, которое переносится на несколько строк',
      'active',
    );
    await mockSprintBoard(page, boardFixture([active], [sprintTask('301', 'Задача бэклога')]));
    await page.goto('/sprints?tab=backlog');

    const target = page.getByRole('region', { name: 'Текущая неделя', exact: true });
    await page.getByRole('region', { name: 'Бэклог' }).getByRole('checkbox').first().check();
    await expect(target).toHaveClass(/static/);
    await page.evaluate(() => window.scrollTo(0, 1200));
    const bulk = page.locator('[data-sprint-bulk]');
    await expect(bulk).toBeVisible();
    const bulkBox = await bulk.boundingBox();
    const targetBox = await target.boundingBox();
    expect(bulkBox).not.toBeNull();
    expect(targetBox).not.toBeNull();
    expect(targetBox!.y + targetBox!.height).toBeLessThanOrEqual(bulkBox!.y + 1);
  },
);

test('спринты: длинный хвост не уводит кнопку завершения за список', async ({ page }) => {
  const tasks = Array.from({ length: 30 }, (_, index) =>
    sprintTask(`${301 + index}`, `Незавершённая ${index + 1}`, {
      size: 'S',
      sprintId: '201',
    }),
  );
  const active = sprintFixture('201', 'Текущая неделя', 'active', tasks);
  await mockSprintBoard(page, boardFixture([active], []));
  await page.goto('/sprints');
  await page.getByRole('button', { name: 'Завершить', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Завершить «Текущая неделя»?' });
  const list = dialog.locator('[data-sprint-completion-list]');
  await expect(list).toBeVisible();
  const overflow = await list.evaluate((el) => el.scrollHeight - el.clientHeight);
  expect(overflow).toBeGreaterThan(0);
  await expect(dialog.getByRole('button', { name: 'Завершить неделю' })).toBeVisible();
});

test('спринты: сбой переноса после создания предлагает повтор без дубликата', async ({ page }) => {
  const active = sprintFixture('201', 'Текущая неделя', 'active');
  const api = await mockSprintBoard(page, boardFixture([active], []), { moveFailures: 1 });
  await page.route('**/api/bitrix/tasks.task.add**', (route) =>
    route.fulfill({ json: { result: { task: { id: '999' } } } }),
  );
  await page.goto('/sprints');
  await page.getByRole('button', { name: /^Добавить(?: задачу)?$/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Задача в неделю' });
  await dialog.getByLabel('Название').fill('Новая задача недели');
  await dialog.getByRole('button', { name: 'Добавить', exact: true }).click();

  await expect(page.getByText('Задача создана в бэклоге, но не добавлена в неделю')).toBeVisible();
  await page.getByRole('button', { name: 'Повторить перенос' }).click();
  await expect.poll(() => api.posts.length).toBe(2);
  expect(api.posts.every((post) => post.action === 'moveTask' && post.taskId === '999')).toBe(true);
  await expect(page.getByText('Задача добавлена в «Текущая неделя»')).toBeVisible();
});

test(
  'канбан: пустой фильтр на телефоне объясняет результат и сбрасывается',
  {
    tag: '@mobile',
  },
  async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'mobile');
    await page.goto('/projects/10');
    const search = page.getByRole('searchbox', { name: 'Поиск задач на доске' });
    await search.fill('несуществующая задача для проверки');
    await expect(page.getByText('По выбранным фильтрам ничего не найдено.')).toBeVisible();
    await page.getByRole('button', { name: 'Сбросить фильтры' }).click();
    await expect(search).toHaveValue('');
    await expect(page.getByText('Перевести справочники на GraphQL').first()).toBeVisible();
  },
);
