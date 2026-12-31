import { test, expect, type Page } from './fixtures';
import { MongoClient } from 'mongodb';

const title = (prefix: string) => `${prefix} ${Date.now()}`;

// Созданные задачи живут в зеркале общей базы потока и попадают в снимки
// чужих тестов (списки, тёмная тема): сносим их после каждого теста файла.
test.afterEach(async ({ testDb }) => {
  const client = new MongoClient(process.env.TEST_MONGO_URL || 'mongodb://127.0.0.1:27018');
  try {
    const pattern =
      /^(R&D поток|R&D карточка|DoD поток|Delivery из пустого|Delivery задача|Возврат в Discovery) /;
    const db = client.db(testDb);
    await db.collection('task_mirror').deleteMany({ 'data.title': pattern });
    await db.collection('tasks').deleteMany({ title: pattern });
  } finally {
    await client.close();
  }
});

async function createFromUi(page: Page, name: string, deadline = '') {
  await page.getByRole('button', { name: 'Новая задача', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Новая задача' });
  await dialog.getByLabel('Название').fill(name);
  await dialog.getByLabel('Описание').fill('Требования и критерии приёмки для проверки workflow');
  await dialog.getByLabel('Проект').click();
  await page.getByRole('option', { name: 'Разработка API v2' }).click();
  await dialog.getByLabel('Исполнитель').click();
  await page.getByRole('option', { name: 'Анна Кузнецова' }).click();
  await dialog.getByLabel('Тип задачи').click();
  await page.getByRole('option', { name: 'Фича' }).click();
  await dialog.getByLabel('Приоритет').click();
  await page.getByRole('option', { name: 'P1' }).click();
  await dialog.getByLabel('Размер задачи').click();
  await page.getByRole('option', { name: 'M', exact: true }).click();
  if (deadline) await dialog.getByLabel('Дедлайн').fill(deadline);
  await dialog.getByRole('button', { name: 'Создать' }).click();
  await expect(dialog).toBeHidden();
}

test('workflow: R&D от постановки через все колонки до Delivery и DoD', async ({
  page,
  request,
}) => {
  // Задача проходит все шесть колонок с полями каждого этапа: обычных 60 секунд мало.
  test.slow();
  const name = title('R&D поток');
  await page.goto('/rnd');
  await page.getByRole('button', { name: 'Новая задача', exact: true }).click();
  const form = page.getByRole('dialog', { name: 'Новая задача R&D' });
  // Инициатор заполняет постановку без статьи: в каждом поле подсказка из неё.
  await expect(form.getByLabel('Зачем')).toHaveAttribute('placeholder', /Откуда взялось/);
  await expect(form.getByLabel('Что решим по ответу')).toHaveAttribute(
    'placeholder',
    /Что будем делать при разных исходах/,
  );
  await expect(form.getByLabel('Ограничения')).toHaveAttribute('placeholder', /Где и на чём/);
  await expect(form.getByLabel('Контекст')).toHaveAttribute('placeholder', /Ссылки на прошлые/);
  await form.getByLabel('Название').fill(name);
  await form.getByLabel('Источник исследования').click();
  await page.getByRole('option', { name: 'Продукт' }).click();
  await form.getByLabel('Зачем').fill('У систем клиента нет API, сотрудник всё делает руками');
  await form.getByLabel('Что решим по ответу').fill('Работает — делаем, нет — откладываем');
  await form.getByLabel('Ограничения').fill('Закрытый контур, только модели банка');
  await form.getByLabel('Проект').click();
  await page.getByRole('option', { name: 'Разработка API v2' }).click();
  await form.getByRole('button', { name: 'Поставить в очередь' }).click();
  await expect(form).toBeHidden();

  const card = page.getByRole('button', { name: new RegExp(name) });
  await expect(page.getByRole('region', { name: 'Очередь' }).getByText(name)).toBeVisible();
  // Без дизайна в «Подтверждение» не пустит: открывается карточка, чтобы было что заполнить.
  await card.dragTo(page.getByRole('region', { name: 'Подтверждение' }));

  const dialog = page.getByRole('dialog');
  const rnd = dialog.getByRole('region', { name: 'R&D' });
  await expect(rnd).toBeVisible();
  await expect(page).toHaveURL(/\/rnd\?task=/);
  await page.reload();
  await expect(rnd).toBeVisible();
  await expect(rnd.getByLabel('Инициатор')).toContainText('Анна Кузнецова');
  await rnd.getByRole('button', { name: 'Взять в дизайн' }).click();

  await expect(rnd.getByRole('button', { name: 'На подтверждение' })).toBeVisible();
  await expect(rnd.getByLabel('Гипотезы')).toHaveCount(0);
  await rnd.getByLabel('Вид задачи').click();
  await page.getByRole('option', { name: 'Проверка', exact: true }).click();
  await rnd.getByLabel('Тип вопроса').click();
  await page.getByRole('option', { name: 'Можно ли (реализуемость)' }).click();
  await expect(rnd.getByLabel('Гипотезы')).toHaveAttribute('placeholder', /если сделать A/);
  const question = `${name}: проходит ли агент сценарий в контуре?`;
  await rnd.getByLabel('Вопрос исследования').fill(question);
  await rnd.getByLabel('Что уже известно').fill('Есть два открытых фреймворка');
  await rnd.getByLabel('Гипотезы').fill('Агент проходит сценарий в 8 из 10 прогонов');
  await rnd.getByLabel('Порог успеха').fill('80% прогонов');
  await rnd.getByLabel('Порог остановки').fill('меньше 50%');
  await rnd.getByLabel('Лимит, часов').fill('8');
  await rnd.getByLabel('Отчёт', { exact: true }).check();
  await rnd.getByLabel('Контрольная точка').fill('Браузер поднимается без интернета');
  await rnd.getByRole('button', { name: 'На подтверждение' }).click();

  // Инициатор (текущий пользователь) подтверждает, только после этого R&D начинает.
  const confirm = rnd.getByRole('button', { name: 'Подтверждаю вопрос и порог' });
  await expect(confirm).toBeVisible();
  await expect(rnd.getByRole('button', { name: 'Начать исследование' })).toBeDisabled();
  await confirm.click();
  await expect(rnd.getByText('Инициатор подтвердил вопрос и порог успеха')).toBeVisible();
  await rnd.getByRole('button', { name: 'Сделать названием' }).click();
  await expect(dialog.getByText(question).first()).toBeVisible();
  await rnd.getByRole('button', { name: 'Начать исследование' }).click();

  await expect(rnd.getByRole('button', { name: 'На приёмку' })).toBeVisible();
  await rnd.getByLabel(/^Ответ( \*)?$/).fill('Да, 9 из 10 прогонов');
  await rnd.getByLabel(/^Уверенность( \*)?$/).click();
  await page.getByRole('option', { name: 'Высокая', exact: true }).click();
  await rnd.getByLabel('Рекомендация').click();
  await page.getByRole('option', { name: 'В Requirements' }).click();
  await rnd.getByLabel('Оценка реализации').fill('Две недели');
  await rnd.getByLabel('Итог по гипотезам').fill('Подтверждена: 9 из 10');
  await rnd.getByLabel('Материалы').fill('https://example.com/report');
  await rnd.getByLabel('Ограничения и риски').fill('Не проверяли на Windows');
  await rnd.getByRole('button', { name: 'На приёмку' }).click();

  await expect(rnd.getByRole('button', { name: 'Применить решение' })).toBeVisible();
  await expect(dialog.getByText(/\[RND_WHY\]/)).toHaveCount(0);
  await rnd.getByLabel('Решение по R&D').click();
  await page.getByRole('option', { name: 'Передать в Delivery' }).click();
  await expect(rnd.getByText(/Для передачи в Delivery не хватает:/)).toBeVisible();
  await rnd.getByLabel('Решение по R&D').click();
  await page.getByRole('option', { name: 'В Requirements' }).click();
  await rnd.getByRole('button', { name: 'Применить решение' }).click();
  await expect(dialog.getByRole('combobox', { name: 'Статус Discovery' })).toContainText(
    'Requirements',
  );
  await expect(dialog.getByText(/\[RND_WHY\]/)).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: 'Изменить: Описание' })).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Закрыть задачу' }).click();

  await page.goto('/discovery');
  await page.getByLabel('Поиск в Discovery').fill(name);
  const requirements = page.getByRole('region', { name: 'Requirements' });
  await expect(requirements.getByText(name)).toBeVisible();
});

// DoR и DoD проверяются на обычной задаче Discovery: у задачи из формы R&D нет типа,
// приоритета, размера и текста требований, их добавляют уже после исследования.
test('workflow: Discovery DoR и DoD до «Готово»', async ({ page, request }) => {
  const name = title('DoD поток');
  await page.goto('/discovery');
  await createFromUi(page, name);
  await page.getByLabel('Поиск в Discovery').fill(name);
  const initiative = page.getByRole('region', { name: 'Инициатива' });
  await expect(initiative.getByText(name)).toBeVisible();
  await initiative.getByRole('button', { name: `Открыть задачу ${name}` }).click();
  const dialog = page.getByRole('dialog');
  const discovery = dialog.getByRole('region', { name: 'Discovery' });
  await discovery.getByLabel('Критерии приёмки сформированы').click();
  await expect(discovery.getByLabel('Критерии приёмки сформированы')).toBeChecked();
  await discovery.getByLabel('Зависимости проверены').click();
  await expect(discovery.getByLabel('Зависимости проверены')).toBeChecked();
  await discovery.getByLabel('Блокирующие вопросы закрыты').click();
  await expect(discovery.getByLabel('Блокирующие вопросы закрыты')).toBeChecked();
  await discovery.getByLabel('Статус Discovery').click();
  await page.getByRole('option', { name: 'Готово в разработку' }).click();

  const workflow = dialog.getByRole('region', { name: 'Workflow' });
  await expect(workflow).toBeVisible();
  await expect(
    workflow.getByText('Перед статусом «Готово» нужны проверки и приёмка результата'),
  ).toBeVisible();
  const taskLabel = await dialog
    .getByText(/^#\d+$/)
    .first()
    .innerText();
  const taskId = taskLabel.replace('#', '');
  expect(taskId).toMatch(/^\d+$/);
  await workflow.getByLabel('Проверки и тестирование выполнены').click();
  await expect(workflow.getByLabel('Проверки и тестирование выполнены')).toBeChecked();
  await workflow.getByLabel('Результат принят').click();
  await expect(workflow.getByLabel('Результат принят')).toBeChecked();
  const completed = await request.post('/api/bitrix/tasks.task.complete', { form: { taskId } });
  expect(completed.ok()).toBeTruthy();
  await page.goto(`/all-tasks?task=${taskId}`);
  await expect(dialog.getByText('Готово', { exact: true })).toBeVisible();
});

test('workflow: R&D доска показывает ёмкость, архив, решения и недостающие поля', async ({
  page,
}) => {
  const now = new Date().toISOString();
  const old = new Date(Date.now() - 45 * 24 * 60 * 60 * 1000).toISOString();
  const base = {
    description: '',
    status: '2',
    priority: '1',
    groupId: '10',
    responsibleId: '1',
    responsibleName: 'Анна Кузнецова',
    tags: ['discovery:rnd', 'P1', 'M', 'Фича'],
    discoveryStatus: 'rnd',
    rndInitiatorId: '1',
    rndAcceptorId: '2',
  };
  const tasks = [
    {
      ...base,
      id: '501',
      title: 'Активное исследование',
      changedDate: now,
      rndState: 'active',
      rndLimit: 35,
    },
    {
      ...base,
      id: '502',
      title: 'Свежее завершённое',
      changedDate: now,
      rndState: 'done',
      rndLimit: 10,
      rndDecision: 'delivery',
    },
    {
      ...base,
      id: '503',
      title: 'Архивное закрытое',
      changedDate: old,
      rndState: 'done',
      rndLimit: 6,
      rndDecision: 'closed',
    },
  ];
  await page.route('**/api/tasks/all?**', (route) =>
    route.fulfill({ json: { tasks, total: tasks.length } }),
  );
  await page.goto('/rnd');
  await expect(page.getByText(/R&D: 35 из 30 ч/)).toBeVisible();
  await expect(page.getByText(/Перегруз: .*35 ч/)).toBeVisible();
  await expect(page.getByText(/Не заполнено: \d+/).first()).toHaveAttribute(
    'title',
    /Источник исследования, Зачем/,
  );

  const done = page.getByRole('region', { name: 'Завершено' });
  await expect(done.getByText('Свежее завершённое')).toBeVisible();
  await expect(done.getByText('Передать в Delivery').first()).toBeVisible();
  await expect(done.getByText('Архивное закрытое')).toHaveCount(0);
  await done.getByRole('button', { name: 'Показать архив (1)' }).click();
  await expect(done.getByText('Закрыть исследование').first()).toBeVisible();
  await expect(done.getByText('Архивное закрытое')).toBeVisible();

  await page.getByRole('combobox', { name: 'Решение в завершённых' }).click();
  await page.getByRole('option', { name: 'Закрыть исследование' }).click();
  await expect(done.getByText('Свежее завершённое')).toHaveCount(0);
  await expect(done.getByText('Архивное закрытое')).toBeVisible();
});

test('workflow: пустой Delivery создаёт задачу без Discovery', async ({ page }) => {
  const name = title('Delivery из пустого');
  await page.goto('/delivery');
  await page.getByPlaceholder('Поиск задач…').fill('нет такой задачи');
  const create = page.getByRole('button', { name: 'Новая задача', exact: true });
  await expect(create).toHaveCount(1);
  await create.click();
  const dialog = page.getByRole('dialog', { name: 'Новая задача' });
  await dialog.getByLabel('Название').fill(name);
  await dialog.getByLabel('Проект').click();
  await page.getByRole('option', { name: 'Разработка API v2' }).click();
  await dialog.getByLabel('Исполнитель').click();
  await page.getByRole('option', { name: 'Анна Кузнецова' }).click();
  await dialog.getByRole('button', { name: 'Создать' }).click();
  await expect(dialog).toBeHidden();
  await page.getByPlaceholder('Поиск задач…').fill(name);
  await expect(page.getByRole('button', { name, exact: true })).toBeVisible();
});

test('workflow: задача из Delivery остаётся в Delivery после перезагрузки', async ({ page }) => {
  const name = title('Delivery задача');
  await page.goto('/delivery');
  await createFromUi(page, name);
  await expect(page.getByRole('button', { name, exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('button', { name, exact: true })).toBeVisible();
});

test(
  'workflow: R&D, Delivery и Roadmap открываются на телефоне',
  { tag: '@mobile' },
  async ({ page }) => {
    for (const [path, heading] of [
      ['/rnd', 'R&D'],
      ['/delivery', 'Delivery Board'],
      ['/roadmap', 'Roadmap'],
    ] as const) {
      await page.goto(path);
      await expect(page.getByRole('heading', { name: heading, level: 1 })).toBeVisible();
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      expect(overflow).toBeLessThanOrEqual(1);
    }
  },
);

test('карточка R&D: поля вместо описания, старый текст свёрнут', async ({ page, request }) => {
  // Задача, переведённая в R&D тегом, приносит старое описание рядом с секциями R&D.
  const name = title('R&D карточка');
  const why = 'Повторяющуюся работу пользователь каждый раз делает в чате заново. '.repeat(6);
  const response = await request.post('/api/bitrix/tasks.task.add', {
    form: {
      skipDiscovery: '1',
      fields: JSON.stringify({
        TITLE: name,
        DESCRIPTION: [
          'Старое описание до перевода в R&D',
          `[B]Зачем[/B]\n[RND_WHY]${why.trim()}[/RND_WHY]`,
          '[B]Что решим по ответу[/B]\n[RND_DECIDE]Работает — делаем, нет — откладываем[/RND_DECIDE]',
          '[B]Ограничения[/B]\n[RND_CONSTRAINTS]Закрытый контур банка[/RND_CONSTRAINTS]',
        ].join('\n\n'),
        GROUP_ID: '10',
        RESPONSIBLE_ID: '1',
        TAGS: ['discovery:rnd', 'rnd:state:queue', 'rnd:source:product'],
      }),
    },
  });
  expect(response.ok()).toBeTruthy();
  const created = await response.json();
  const taskId = String(created?.task?.id || created?.result?.task?.id || created?.id || '');
  expect(taskId).toMatch(/^\d+$/);

  await page.goto(`/rnd?task=${taskId}`);
  const dialog = page.getByRole('dialog');
  const rnd = dialog.getByRole('region', { name: 'R&D' });
  await expect(rnd).toBeVisible();
  // Поля R&D занимают место описания в широкой колонке, а не треть окна в «Деталях».
  await expect(dialog.getByRole('heading', { name: 'Описание', exact: true })).toHaveCount(0);
  const [rndBox, dialogBox] = await Promise.all([rnd.boundingBox(), dialog.boundingBox()]);
  expect(rndBox!.width).toBeGreaterThan(dialogBox!.width / 2);
  // Длинный текст виден целиком: поле растёт по содержимому, без своей прокрутки.
  const whyField = rnd.getByLabel('Зачем');
  await expect(whyField).toHaveValue(why.trim());
  expect(await whyField.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
  // Старый текст не теряется, но и не дублирует поля: он свёрнут под ними.
  const original = dialog.getByText('Старое описание до перевода в R&D');
  await expect(original).toBeHidden();
  await dialog.getByText('Исходное описание', { exact: true }).click();
  await expect(original).toBeVisible();
});

test('workflow: флаги, возврат в Discovery, клиент и Roadmap', async ({ page, request }) => {
  const name = title('Возврат в Discovery');
  const response = await request.post('/api/bitrix/tasks.task.add', {
    form: {
      skipDiscovery: '1',
      fields: JSON.stringify({
        TITLE: name,
        DESCRIPTION: 'Готовая задача для проверки возврата',
        GROUP_ID: '10',
        RESPONSIBLE_ID: '1',
        PRIORITY: '1',
        DEADLINE: '2026-12-20T19:00:00+03:00',
        TAGS: ['flow:delivery', 'P1', 'Фича', 'M'],
      }),
    },
  });
  expect(response.ok()).toBeTruthy();
  const created = await response.json();
  const taskId = String(created?.task?.id || created?.result?.task?.id || created?.id || '');
  expect(taskId).toMatch(/^\d+$/);

  await page.goto(`/all-tasks?task=${taskId}`);
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  const workflow = dialog.getByRole('region', { name: 'Workflow' });
  await expect(workflow).toBeVisible();
  // Чекбоксы стоят по левому краю колонки: иначе justify-center лейбла
  // центрирует каждый ряд от длины его подписи, и квадратики плывут.
  const workflowBoxes = await Promise.all(
    [
      'Черновик',
      'Блокировка',
      'Организационное закрытие',
      'Проверки и тестирование выполнены',
      'Документация обновлена',
      'Результат принят',
    ].map((label) => workflow.getByLabel(label, { exact: true }).boundingBox()),
  );
  expect(workflowBoxes.every(Boolean)).toBe(true);
  expect(new Set(workflowBoxes.map((box) => Math.round(box!.x)))).toEqual(
    new Set([Math.round(workflowBoxes[0]!.x)]),
  );
  await workflow.getByLabel('Черновик', { exact: true }).click();
  await expect(workflow.getByLabel('Черновик', { exact: true })).toBeChecked();
  await workflow.getByLabel('Блокировка', { exact: true }).click();
  await expect(workflow.getByLabel('Блокировка', { exact: true })).toBeChecked();
  await expect(workflow.getByText('Черновик', { exact: true }).first()).toBeVisible();
  await expect(workflow.getByText('Блокировка', { exact: true }).first()).toBeVisible();
  await workflow.getByLabel('Черновик', { exact: true }).click();
  await expect(workflow.getByLabel('Черновик', { exact: true })).not.toBeChecked();
  await workflow.getByLabel('Блокировка', { exact: true }).click();
  await expect(workflow.getByLabel('Блокировка', { exact: true })).not.toBeChecked();
  await workflow.getByLabel('Причина возврата в Discovery').fill('Нужно уточнить требования');
  await workflow.getByRole('button', { name: 'Вернуть в Discovery' }).click();
  await expect(dialog.getByRole('combobox', { name: 'Статус Discovery' })).toContainText(
    'Инициатива',
  );
  await dialog.getByRole('button', { name: 'Закрыть задачу' }).click();

  await page.goto('/all-tasks');
  await page.getByPlaceholder('Поиск задач…').fill(name);
  await page.getByRole('button', { name: 'Фильтры', exact: true }).click();
  await page.getByRole('button', { name: 'Фильтр', exact: true }).click();
  await page.getByRole('button', { name: 'Клиент', exact: true }).click();
  await page.getByRole('checkbox', { name: 'БСПБ', exact: true }).click();
  await expect(page.getByRole('checkbox', { name: 'БСПБ', exact: true })).toBeChecked();
  await page.keyboard.press('Escape');
  await expect(page.getByText(name)).toBeVisible();

  await page.goto('/roadmap');
  await expect(page.getByRole('button', { name, exact: true })).toBeVisible();

  await page.goto(`/all-tasks?task=${taskId}`);
  await expect(dialog).toBeVisible();
  await workflow.getByLabel('Организационное закрытие', { exact: true }).click();
  await expect(workflow.getByLabel('Организационное закрытие', { exact: true })).toBeChecked();
  await workflow.getByRole('button', { name: 'Закрыть организационно' }).click();
  await expect(dialog.getByText('Готово', { exact: true })).toBeVisible();
});
