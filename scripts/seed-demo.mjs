// Демо-портал с плотными данными: на восьми задачах UI-тестов перегруженных экранов не
// видно. Задачи, спринты и релизы создаются через API поднятого мок-сервера (его память
// нужна проверке доступа спринтов), а статусы, время и списания дописываются в базу.
//
//   MOCK_B24=1 MONGO_DB=bitrix_kanban_demo PORT=3130 ... node .next/standalone/server.js
//   DEMO_URL=http://127.0.0.1:3130 node scripts/seed-demo.mjs
//
// Память мока живёт до перезапуска сервера: после рестарта сид запускается заново.
import { MongoClient } from 'mongodb';

const URL_ = process.env.DEMO_URL || 'http://127.0.0.1:3130';
const DB = process.env.MONGO_DB || 'bitrix_kanban_demo';
if (!/_(demo|test)/.test(DB)) throw new Error(`Сид чистит базу, ${DB} не похожа на тестовую`);
const MEMBER = 'test-member';
const DAY = 86400000;
const NOW = new Date();
const at = (days, hour = 18) => {
  const date = new Date(NOW.getTime() + days * DAY);
  date.setUTCHours(hour - 3, 0, 0, 0);
  return date;
};
const iso = (days, hour) => at(days, hour).toISOString();
const ymd = (date) => date.toISOString().slice(0, 10);
const monday = (weeks) => {
  const shift = (NOW.getUTCDay() + 6) % 7;
  return at(-shift + weeks * 7, 3);
};

const USERS = [
  'Анна Кузнецова',
  'Дмитрий Соколов',
  'Мария Орлова',
  'Илья Беляев',
  'Екатерина Морозова',
];
const PROJECTS = {
  10: ['Разработка API v2', 'часы-коммерция', ['100', '101', '102', '103']],
  11: ['Маркетинг Q4', 'часы-пресейл', ['110', '111', '112', '113']],
  12: ['Внутренний бэклог', '', ['120', '121', '122']],
  13: ['Инфраструктура', 'часы-внутреннее', []],
  14: ['Мобильное приложение', 'часы-коммерция', []],
  15: ['Аналитика', 'часы-коммерция', []],
  16: ['Документация', 'часы-внутреннее', []],
  17: ['Дизайн-система', '', []],
  18: ['Безопасность', 'часы-брак', []],
  19: ['Поддержка', 'часы-коммерция', []],
};
const VERBS = [
  'Согласовать',
  'Перенести',
  'Починить',
  'Ускорить',
  'Описать',
  'Проверить',
  'Внедрить',
  'Обновить',
];
const OBJECTS = [
  'выгрузку отчётов для банка',
  'авторизацию по одноразовому коду в личном кабинете клиента',
  'импорт справочников',
  'очередь уведомлений',
  'форму заявки',
  'лимиты публичного API и сообщения об их превышении для партнёров',
  'мониторинг фоновых задач',
  'карточку клиента',
  'расчёт скидок',
  'поиск по архиву обращений',
  'печатные формы договоров',
];
const KINDS = ['Фича', 'Баг', 'Техдолг'];
const SIZES = ['XS', 'S', 'S', 'M', 'M', 'L'];

const client = new MongoClient(process.env.MONGO_URL || 'mongodb://127.0.0.1:27018');
await client.connect();
const db = client.db(DB);
for (const { name } of await db.listCollections().toArray())
  if (!['app_users', 'users'].includes(name)) await db.collection(name).deleteMany({});
await db.collection('user_tokens').insertOne({
  member_id: MEMBER,
  domain: 'mock.bitrix24.ru',
  access_token: 'test-access-token',
  refresh_token: 'test-refresh-token',
  application_token: 'test-app-token',
  installed_at: NOW,
  updated_at: NOW,
});

const login = await fetch(`${URL_}/api/auth/login`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', origin: URL_ },
  body: JSON.stringify({ username: 'tester', password: 'tester-password' }),
});
if (!login.ok) throw new Error(`Вход: ${login.status} ${await login.text()}`);
const cookie = login.headers
  .getSetCookie()
  .map((value) => value.split(';')[0])
  .join('; ');

async function api(path, body, form = false) {
  const response = await fetch(`${URL_}${path}`, {
    method: 'POST',
    headers: {
      cookie,
      origin: URL_,
      'x-member-id': MEMBER,
      'content-type': form ? 'application/x-www-form-urlencoded' : 'application/json',
    },
    body: form ? new URLSearchParams(body) : JSON.stringify(body),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`${path} ${response.status}: ${text.slice(0, 300)}`);
  return JSON.parse(text);
}

const overlays = [];
async function addTask(task) {
  const { result } = await api(
    '/api/bitrix/tasks.task.add',
    {
      fields: JSON.stringify({
        TITLE: task.title,
        DESCRIPTION: task.description || '',
        GROUP_ID: task.group,
        RESPONSIBLE_ID: task.user,
        PRIORITY: task.priority || '1',
        TIME_ESTIMATE: String((task.estimate || 0) * 3600),
        DEADLINE: task.deadline || null,
        STAGE_ID: task.stage || '0',
        TAGS: task.tags || [],
        START_DATE_PLAN: task.start || null,
        END_DATE_PLAN: task.end || null,
      }),
    },
    true,
  );
  const id = String(result.task.id);
  overlays.push({ ...task, id });
  return id;
}

const week = async (name, weeks, goal) =>
  (
    await api('/api/sprints', {
      action: 'createSprint',
      name,
      goal,
      responsibleId: '1',
      dateStart: monday(weeks).toISOString(),
      dateEnd: new Date(monday(weeks + 1).getTime() - 1000).toISOString(),
      requestId: `demo-week-${weeks}-${Date.now()}`,
    })
  ).sprintId;
const sprints = {
  past: await week('Неделя 52', -1, 'Закрыть хвосты и подготовить релиз'),
  now: await week('Неделя 1', 0, 'Выкатить личный кабинет банку и закрыть критичные баги'),
  next: await week('Неделя 2', 1, 'Подготовить мобильный релиз'),
};
const release = async (name, from, to, goal) =>
  (
    await api('/api/releases', {
      action: 'createRelease',
      name,
      goal,
      responsibleId: '2',
      dateStart: iso(from),
      dateEnd: iso(to),
      requestId: `demo-release-${name}-${Date.now()}`,
    })
  ).releaseId;
const releases = [
  await release('Личный кабинет 2.4', -10, 6, 'Вход по коду и новые отчёты'),
  await release('Мобильное приложение 1.8', -2, 20, 'Офлайн-режим'),
  await release('API v2', 14, 45, 'Публичный GraphQL'),
];

const projectIds = Object.keys(PROJECTS);
for (let i = 0; i < 170; i++) {
  // Первые два проекта заметно больше остальных, как на живом портале.
  const group = i % 3 ? projectIds[i % 10] : projectIds[(i / 3) % 3];
  const [, hours, stages] = PROJECTS[group];
  const status = ['2', '3', '2', '5', '3', '4', '2', '5'][(i + (i >> 3)) % 8];
  const offset = ((i * 7) % 40) - 14;
  const size = SIZES[i % 6];
  const tags = [
    ...(i % 9 ? [`P${1 + ((i * 5) % 3)}`] : []),
    ...(i % 7 ? [KINDS[i % 3]] : []),
    ...(i % 5 ? [size] : []),
    ...(hours ? [hours] : []),
    ...(i % 6 === 0 ? ['клиент:БСПБ'] : []),
    ...(i % 13 === 0 ? ['срочно', 'интеграция'] : []),
    ...(i % 4 === 0 ? [`release:${releases[(i / 4) % 3]}`] : []),
    ...(i % 17 === 0 ? ['flow:blocked'] : []),
  ];
  const slot = i % 8;
  if (slot < 4) tags.push(`sprint:${sprints[slot === 3 ? 'next' : slot === 2 ? 'past' : 'now']}`);
  await addTask({
    title: `${VERBS[i % 8]} ${OBJECTS[(i * 3) % 11]}`,
    description: `Нужно ${VERBS[i % 8].toLowerCase()} ${OBJECTS[(i * 3) % 11]}.\n\n[B]Готово, когда[/B]\n[LIST]\n[*]сценарий проходит на тестовом стенде\n[*]заказчик подтвердил результат\n[/LIST]`,
    group,
    user: String(1 + ((i * 7) % 5)),
    status,
    priority: i % 6 ? '1' : '2',
    estimate: [3, 6, 6, 18, 18, 30][i % 6],
    spent: (i * 5) % 22,
    deadline: i % 6 === 5 ? null : iso(offset),
    start: iso(offset - 6),
    end: iso(offset),
    stage: status === '5' ? stages.at(-1) : stages[i % Math.max(1, stages.length - 1)],
    created: iso(-60 + (i % 50)),
    closed: status === '5' ? iso(-(i % 28)) : null,
    comments: (i * 3) % 14,
    tags,
  });
}

const DISCOVERY = ['initiative', 'requirements', 'uiux', 'ready', 'initiative'];
for (let i = 0; i < 24; i++)
  await addTask({
    title: `${['Подсказки при вводе адреса', 'Личный кабинет партнёра', 'Сводка по расходам отдела', 'Повтор заказа одним нажатием', 'Согласование договоров без почты и ручной сверки версий'][i % 5]}, этап ${1 + Math.floor(i / 5)}`,
    description: 'Клиент просит сократить ручной ввод. Проверяем ценность и объём.',
    group: projectIds[i % 6],
    user: String(1 + (i % 5)),
    status: '2',
    deadline: i % 3 ? iso(5 + i) : null,
    created: iso(-30 + i),
    tags: [
      `discovery:${DISCOVERY[i % 5]}`,
      `P${1 + (i % 3)}`,
      'Фича',
      ...(i % 2 ? ['dor:acceptance'] : []),
      ...(i % 4 === 1 ? ['dor:dependencies', 'S'] : []),
    ],
  });

const RND = ['queue', 'design', 'confirm', 'active', 'review', 'done', 'parked'];
const section = (marker, label, text) => `[B]${label}[/B]\n[${marker}]${text}[/${marker}]`;
for (let i = 0; i < 24; i++) {
  const state = RND[i % 7];
  const early = i % 7 === 0;
  await addTask({
    title: `${['Можно ли распознавать накладные с фото', 'Сравнить движки поиска по документам', 'Хватит ли малой модели для ответов поддержки', 'Как снизить стоимость расшифровки звонков'][i % 4]}, заход ${1 + Math.floor(i / 4)}`,
    description: [
      section('RND_WHY', 'Зачем', 'Ручной разбор занимает два часа в день у трёх сотрудников.'),
      section('RND_DECIDE', 'Что решим по ответу', 'Запускать разработку или остаться на ручном.'),
      section('RND_CONSTRAINTS', 'Ограничения', 'Данные не выходят за контур клиента.'),
      ...(early
        ? []
        : [
            section('RND_QUESTION', 'Вопрос исследования', 'Достигнем ли точности 95 процентов?'),
            section('RND_KNOWN', 'Что уже известно', 'Готовый сервис дал 88 процентов.'),
            section('RND_HYPOTHESES', 'Гипотезы', 'Дообучение даст прирост.'),
            section('RND_MEASURE', 'Как меряем', 'На 500 размеченных накладных.'),
            section('RND_SUCCESS', 'Порог успеха', 'Точность от 95 процентов.'),
            section('RND_STOP', 'Порог остановки', 'Меньше 90 после двух попыток.'),
          ]),
    ].join('\n\n'),
    group: projectIds[i % 5],
    user: String(1 + (i % 5)),
    status: state === 'done' ? '5' : state === 'active' ? '3' : '2',
    estimate: 24,
    spent: (i * 3) % 24,
    deadline: iso(i - 4),
    created: iso(-40 + i),
    closed: state === 'done' ? iso(-3) : null,
    tags: [
      ...(state === 'done' ? [] : ['discovery:rnd']),
      `rnd:state:${state}`,
      `rnd:source:${['product', 'market', 'tech'][i % 3]}`,
      'rnd:initiator:1',
      'rnd:acceptor:2',
      ...(early
        ? []
        : ['rnd:limit:24', 'rnd:kind:check', 'rnd:qtype:quality', 'rnd:deliver:report']),
      ...(['active', 'review', 'done'].includes(state) ? ['rnd:confirmed'] : []),
      `P${1 + (i % 3)}`,
    ],
  });
}

await api('/api/sprints', { action: 'startSprint', sprintId: sprints.now });
await api('/api/releases', { action: 'startRelease', releaseId: releases[0] });

// Мок не хранит статус, время и даты обычных задач, а имена приходят от портала.
await db.collection('task_mirror').bulkWrite(
  overlays.map((task) => ({
    updateOne: {
      filter: { member_id: MEMBER, id: task.id },
      update: {
        $set: {
          'data.status': task.status,
          'data.createdDate': task.created,
          'data.changedDate': task.closed || iso(-(Number(task.id) % 25)),
          'data.closedDate': task.closed || null,
          'data.timeSpentInLogs': String((task.spent || 0) * 3600),
          'data.commentsCount': String(task.comments || 0),
          'data.responsible': { id: task.user, name: USERS[task.user - 1] },
          'data.creator': { id: '1', name: USERS[0] },
          'data.createdBy': '1',
          'data.group': { id: task.group, name: PROJECTS[task.group][0] },
          'data.parentId': '0',
        },
      },
    },
  })),
);
// Прошлую неделю закрываем прямо в базе: для мока все её задачи открыты, и завершение
// через API потребовало бы увезти из неё весь состав.
await db
  .collection('task_mirror')
  .updateOne({ member_id: MEMBER, id: String(sprints.past) }, { $set: { 'data.status': '5' } });
await db.collection('projects').insertMany(
  projectIds.map((id, i) => ({
    member_id: MEMBER,
    id,
    data: { ID: id, NAME: PROJECTS[id][0], NUMBER_OF_MEMBERS: String(2 + (i % 6)) },
    cachedAt: NOW,
  })),
);

const work = overlays.filter((task) => task.spent);
await db.collection('workload_time_task').insertMany(
  Array.from({ length: 9 }, (_, index) => {
    const start = monday(index - 8);
    return {
      member_id: MEMBER,
      start: ymd(new Date(start.getTime() + 3 * 3600000)),
      task_id: '__global__',
      entries: Array.from({ length: 55 }, (_, i) => ({
        userId: String(1 + (i % 5)),
        day: ymd(new Date(start.getTime() + (Math.floor(i / 5) % 5) * DAY + 6 * 3600000)),
        seconds: (2 + ((i * 7 + index) % 5)) * 3600,
        taskId: work[(i * 11 + index * 5) % work.length].id,
      })).filter((entry) => entry.day <= ymd(NOW)),
      updated_at: NOW,
    };
  }),
);

const STATUSES = ['В работе', 'Под угрозой', 'Ждёт договора', 'В работе', 'Готово', 'Не оформлен'];
await db.collection('project_status').insertMany(
  projectIds.slice(0, 8).map((projectId, i) => ({
    projectId,
    client: ['БСПБ', 'Додо Пицца', 'Ромашка', 'Внутренний', 'Северсталь'][i % 5],
    status: STATUSES[i % 6],
    goal: 'Запустить личный кабинет для корпоративных клиентов без остановки текущего сервиса',
    state: 'Основной сценарий готов, идёт приёмка с заказчиком и сбор замечаний',
    step: 'Показать сборку и согласовать список правок',
    stepDeadline: at(i * 3 - 5),
    risk: i % 3 ? 'Заказчик не выделил людей на приёмку, срок может сдвинуться' : '',
    ownerId: String(1 + (i % 5)),
    wiki: 'https://example.com/wiki',
    folder: 'https://example.com/folder',
    chat: i % 2 ? 'https://example.com/chat' : '',
    updatedAt: at(-i * 2),
  })),
);
await db.collection('notifications').insertMany(
  overlays.slice(0, 45).map((task, i) => ({
    member_id: MEMBER,
    id: `demo-${i}`,
    type: ['task_updated', 'comment_added', 'task_added'][i % 3],
    title: ['Задача изменена', 'Комментарий', 'Новая задача'][i % 3],
    message: i % 3 === 1 ? 'Проверил на стенде, осталось два замечания по тексту' : task.title,
    taskId: task.id,
    projectId: task.group,
    userIds: ['1'],
    created_at: new Date(NOW.getTime() - i * 5 * 3600000),
  })),
);
await db.collection('deadline_changes').insertMany(
  overlays
    .filter((task) => task.deadline)
    .slice(0, 60)
    .map((task, i) => ({
      member_id: MEMBER,
      messageId: `demo-${i}`,
      taskId: overlays[i % 25].id,
      actorId: String(1 + (i % 5)),
      kind: i % 9 ? 'moved' : 'removed',
      deadline: i % 9 ? task.deadline : '',
      at: at(-(i % 40)),
    })),
);
const widget = (id, title, metric, by, view, wide = false) => ({
  id,
  title,
  metric,
  by,
  view,
  projectId: '',
  userId: '',
  wide,
});
await db.collection('dashboards').insertOne({
  memberId: MEMBER,
  id: 'demo',
  name: 'Команда за месяц',
  description: 'Успеваем ли мы и на что уходит время',
  widgets: [
    widget('w1', 'Открыто', 'open', 'none', 'number'),
    widget('w2', 'Просрочено', 'overdue', 'none', 'number'),
    widget('w3', 'В срок', 'onTime', 'none', 'number'),
    widget('w4', 'Закрыто по неделям', 'closed', 'week', 'columns', true),
    widget('w5', 'Часы по проектам', 'hours', 'project', 'bars'),
    widget('w6', 'Просрочка по людям', 'overdue', 'user', 'bars'),
    widget('w7', 'Открытые по проектам', 'open', 'project', 'table', true),
  ],
  version: 1,
  createdAt: NOW,
  updatedAt: NOW,
});
console.log(`[demo] ${DB}: задач ${overlays.length}, спринты`, sprints, 'релизы', releases);
await client.close();
