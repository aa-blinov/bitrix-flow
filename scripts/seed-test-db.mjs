// Данные для UI-тестов: фиксированный набор задач и проектов в отдельной базе.
// Скриншоты сравниваются попиксельно, поэтому всё должно быть детерминированным —
// никаких «сегодня» и случайных id.
import { MongoClient } from 'mongodb';

const url = process.env.MONGO_URL || process.env.TEST_MONGO_URL || 'mongodb://127.0.0.1:27018';
// UI-тесты идут в несколько потоков, у каждого свой сервер и своя база (правило имён в
// tests/workers.ts): общие данные потоки портили бы друг другу. Явный MONGO_DB сеет одну.
const workers = Math.max(1, Number(process.env.UI_WORKERS) || 2);
const dbNames = process.env.MONGO_DB
  ? [process.env.MONGO_DB]
  : Array.from({ length: workers }, (_, i) =>
      i ? `bitrix_kanban_test_${i}` : 'bitrix_kanban_test',
    );
const MEMBER_ID = 'test-member';

// Дата отсчёта: все сроки задаются относительно неё, чтобы «просрочено» и
// «на неделе» не зависели от дня прогона.
const BASE = new Date('2026-03-02T09:00:00.000Z');
const day = (offset) => new Date(BASE.getTime() + offset * 86400000).toISOString();

const USERS = [
  { id: '1', name: 'Анна Кузнецова' },
  { id: '2', name: 'Дмитрий Соколов' },
  { id: '3', name: 'Мария Орлова' },
];

const PROJECTS = [
  { id: '10', name: 'Разработка API v2' },
  { id: '11', name: 'Маркетинг Q4' },
  { id: '12', name: 'Внутренний бэклог' },
];

const TASKS = [
  ['101', 'Перевести справочники на GraphQL', '10', '1', '2', -6, 3, 28800, 25200],
  ['102', 'Описать схему подписок', '10', '2', '1', -2, 2, 14400, 3600],
  ['103', 'Согласовать лимиты запросов', '10', '3', '5', 4, 1, 7200, 0],
  ['104', 'Свести бюджет кампании', '11', '1', '3', -1, 2, 10800, 12600],
  ['105', 'Подготовить креативы', '11', '2', '2', 6, 1, 18000, 0],
  ['106', 'Почистить очередь техдолга', '12', '3', '5', null, 1, 0, 0],
  ['107', 'Обновить зависимости', '12', '1', '1', 9, 2, 5400, 1800],
  ['108', 'Разобрать входящие обращения', '11', '3', '3', null, 2, 3600, 900],
];

const task = ([
  id,
  title,
  groupId,
  responsibleId,
  status,
  deadlineOffset,
  priority,
  estimate,
  spent,
]) => ({
  id,
  title,
  description: `Описание задачи ${id}`,
  status: String(status),
  priority: String(priority),
  createdDate: day(-20),
  changedDate: day(-1),
  deadline: deadlineOffset === null ? '' : day(deadlineOffset),
  timeEstimate: String(estimate),
  timeSpentInLogs: String(spent),
  // REST отдаёт исполнителя и плоским полем, и объектом; отчёты Контроля читают плоское,
  // и без него в тестах у каждой задачи выходило «Без ответственного».
  responsibleId,
  createdBy: '1',
  responsible: { id: responsibleId, name: USERS.find((user) => user.id === responsibleId).name },
  creator: { id: '1', name: 'Анна Кузнецова' },
  group: { id: groupId, name: PROJECTS.find((project) => project.id === groupId).name },
  // Стадии совпадают с мок-доской проекта, иначе колонки канбана пустые.
  stageId:
    {
      10: { 101: '100', 102: '101', 103: '100' },
      11: { 104: '111', 105: '110', 108: '110' },
      12: { 106: '120', 107: '121' },
    }[groupId]?.[id] || '0',
  accomplices: [],
  auditors: [],
  commentsCount: '0',
  parentId: id === '103' ? '101' : '0',
  // Классы часов для аналитики; у проекта 12 тегов нет, его часы нераспределены.
  tags: [
    ...({ 10: ['часы-коммерция'], 11: ['часы-пресейл'] }[groupId] || []),
    // Приоритет P и тип работы: две задачи с значениями, остальные без.
    ...({ 101: ['P1', 'Баг'], 104: ['P2', 'Фича'] }[id] || []),
  ],
});

const client = new MongoClient(url);
await client.connect();
for (const dbName of dbNames) {
  const db = client.db(dbName);

  for (const name of [
    'task_mirror',
    'task_mirror_meta',
    'tasks',
    'projects',
    'user_tokens',
    'sessions',
    'notifications',
    'events_stream',
    'cache',
    'workload_time_task',
    // Агрегат и статус факта времени не пересобирались и оставались от прошлого
    // локального прогона: мобильный эталон нагрузки ловил чужую отметку «Данные на».
    'workload_time_aggregate',
    'workload_time_status',
    'project_status',
    'project_status_history',
    'project_class_periods',
    'release_create_requests',
    // Дашборды создают сами тесты: без очистки они копились от прогона к прогону.
    'dashboards',
    'deadline_changes',
    'app_settings',
  ]) {
    await db.collection(name).deleteMany({});
  }

  await db.collection('user_tokens').insertOne({
    member_id: MEMBER_ID,
    domain: 'mock.bitrix24.ru',
    access_token: 'test-access-token',
    refresh_token: 'test-refresh-token',
    application_token: 'test-app-token',
    installed_at: new Date(),
    updated_at: new Date(),
  });

  await db.collection('projects').insertMany(
    PROJECTS.map((project) => ({
      member_id: MEMBER_ID,
      id: project.id,
      data: { ID: project.id, NAME: project.name, NUMBER_OF_MEMBERS: '3' },
      cachedAt: new Date(),
    })),
  );

  await db.collection('task_mirror').insertMany(
    TASKS.map((row) => ({
      member_id: MEMBER_ID,
      id: row[0],
      data: task(row),
      updated_at: new Date(),
    })),
  );

  // У коллекции TTL на 30 дней: уведомления с датами от BASE (март 2026) Mongo
  // удалял в первую же минуту после сида, и тест ленты был флаки. Берём ту же
  // раскладку по дням, но от даты в будущем; в снимках даты замаскированы.
  const NOTIFY_BASE = new Date('2099-03-02T09:00:00.000Z');
  const notifyDay = (offset) => new Date(NOTIFY_BASE.getTime() + offset * 86400000).toISOString();
  await db.collection('notifications').insertMany([
    {
      member_id: MEMBER_ID,
      id: 'n1',
      type: 'task_added',
      title: 'Новая задача',
      message: 'Перевести справочники на GraphQL',
      taskId: '101',
      projectId: '10',
      // Лента личная: адресат это тестовый пользователь 1.
      userIds: ['1'],
      created_at: new Date(notifyDay(-1)),
    },
    {
      member_id: MEMBER_ID,
      id: 'n2',
      type: 'comment_added',
      title: 'Комментарий',
      message: 'Уточните лимиты, пожалуйста',
      taskId: '103',
      projectId: '10',
      userIds: ['1'],
      created_at: new Date(notifyDay(-2)),
    },
  ]);

  // Списания для аналитики часов: две недели вокруг BASE. Задачи проекта 12 без тега
  // класса, чтобы была видна корзина «нераспределено».
  const LOGS = [
    ['2026-02-23', '101', '1', '2026-02-24', 6],
    ['2026-02-23', '102', '2', '2026-02-25', 3],
    ['2026-02-23', '104', '1', '2026-02-26', 4],
    ['2026-03-02', '101', '2', '2026-03-02', 5],
    ['2026-03-02', '103', '3', '2026-03-03', 2],
    ['2026-03-02', '105', '2', '2026-03-04', 3.5],
    ['2026-03-02', '106', '3', '2026-03-05', 1.5],
    ['2026-03-02', '107', '1', '2026-03-06', 2],
    // Списание удалённой задачи: портал его хранит, а аналитика считать не должна.
    ['2026-03-02', '999', '1', '2026-03-06', 10],
  ];
  await db.collection('workload_time_task').insertMany(
    ['2026-02-23', '2026-03-02'].map((start) => ({
      member_id: MEMBER_ID,
      start,
      task_id: '__global__',
      entries: LOGS.filter((log) => log[0] === start).map(([, taskId, userId, dayKey, hours]) => ({
        userId,
        day: dayKey,
        seconds: hours * 3600,
        taskId,
      })),
      // Сбор в 02:00 по Москве, как у ночного шедулера: экран показывает это время.
      updated_at: new Date('2026-03-08T23:00:00Z'),
    })),
  );

  // Статусы проектов прода: две заполненные записи и один пустой проект,
  // чтобы в таблице были и ссылка на редактирование, и без пустых мест всё не выглядело.
  await db.collection('project_status').insertMany([
    {
      projectId: '10',
      client: 'БСПБ',
      status: 'В работе',
      goal: 'Перевести публичный API на GraphQL',
      state: 'Схема подписок согласована, лимиты в проверке',
      step: 'Согласовать лимиты запросов',
      stepDeadline: new Date('2026-03-20T00:00:00.000Z'),
      risk: 'Задержка согласования лимитов у банка',
      ownerId: '1',
      updatedAt: new Date('2026-03-02T09:00:00.000Z'),
    },
    {
      projectId: '11',
      client: 'Додо Пицца',
      status: 'Под угрозой',
      goal: 'Запустить осеннюю кампанию без сдвига сроков',
      state: 'Креативы утверждены, бюджет на согласовании',
      step: 'Свести бюджет кампании',
      stepDeadline: new Date('2026-03-19T00:00:00.000Z'),
      risk: 'Бюджет не согласован, сроки под угрозой',
      ownerId: '3',
      updatedAt: new Date('2026-03-02T09:00:00.000Z'),
    },
  ]);

  // Таймлайн правок статуса: две записи, чтобы окно истории не было пустым.
  await db.collection('project_status_history').insertMany([
    {
      projectId: '10',
      memberId: '1',
      changes: [{ field: 'Статус', from: 'Не оформлен', to: 'В работе' }],
      at: new Date('2026-02-24T09:00:00.000Z'),
    },
    {
      projectId: '11',
      memberId: '3',
      changes: [{ field: 'Статус', from: 'В работе', to: 'Под угрозой' }],
      at: new Date('2026-02-27T09:00:00.000Z'),
    },
  ]);

  console.log(`[seed] база ${dbName}: задач ${TASKS.length}, проектов ${PROJECTS.length}`);
}
await client.close();
