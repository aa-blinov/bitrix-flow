// Batched server-side fetch of tasks across all member's projects.
// На холодном старте: читает MongoDB → для проектов без кэша параллельно
// фетчит из Битрикса → пишет обратно → возвращает. На прогретом кэше —
// моментальный read без обращения к Битриксу.

import { NextRequest, NextResponse } from 'next/server';
import { usableAvatar } from '@/lib/utils';
import { getAuthorizedMemberId } from '@/lib/authorized-member';
import { sessionCookie } from '@/lib/session';
import { getDb } from '@/lib/mongo';
import { mergedCollection, taskMirrorStages } from '@/lib/task-mirror-query';
import { escapeRegex, mongoHashtagMatch } from '@/lib/task-tags';
import { rankTasks, searchTokens } from '@/lib/task-search';
import { parseBoardColumns } from '@/lib/board-columns';
import { postBitrixJson } from '@/lib/bitrix-request';
import { fetchProjectStagesServer } from '@/lib/project-stages-server';
import { boardStageQueries, coveredStageIds, REST_STAGES_COLUMN } from '@/lib/kanban-stage-queries';
import { DISCOVERY_STAGES } from '@/lib/discovery-shared';
import { RND_STATES } from '@/lib/workflow-shared';
export const dynamic = 'force-dynamic';

// Bootstrap и fallback могут одновременно обнаружить пустое зеркало. Полный
// backfill должен быть один на участника, иначе медленный холодный старт
// дважды обходит весь портал и дважды пишет те же задачи.
const coldStarts = new Map<string, Promise<boolean>>();

// The Mongo mirror holds full Bitrix task payloads (checklists, group/user objects,
// action maps, etc.). The grid only needs this compact shape; task details are
// fetched when the user opens a card.
function toTaskListItem(task: any, board = false) {
  const fullDescription = task.description || task.DESCRIPTION || '';
  return {
    id: String(task.id ?? task.ID),
    title: task.title || task.TITLE || '',
    // Карточка доски описание не печатает — только иконка «есть описание» и
    // хэштеги в начале текста. Полный текст на 400 карточек bootstrap-ответа
    // весил сотни килобайт и ехал ради неиспользуемых байтов.
    description: board ? fullDescription.slice(0, 500) : fullDescription,
    status: String(task.status ?? task.STATUS ?? '1'),
    subStatus: String(task.subStatus ?? task.SUB_STATUS ?? ''),
    priority: String(task.priority ?? task.PRIORITY ?? '1'),
    createdDate: task.createdDate || task.CREATED_DATE || '',
    changedDate: task.changedDate || task.CHANGED_DATE || '',
    deadline: task.deadline || task.DEADLINE || undefined,
    // Плановые даты нужны Ганту: без них полоса строится от создания до срока.
    startDatePlan: task.startDatePlan || task.START_DATE_PLAN || undefined,
    endDatePlan: task.endDatePlan || task.END_DATE_PLAN || undefined,
    timeEstimate: Number(task.timeEstimate ?? task.TIME_ESTIMATE) || 0,
    timeSpentInLogs: Number(task.timeSpentInLogs ?? task.TIME_SPENT_IN_LOGS) || 0,
    groupId: String(task.group?.id || task.groupId || task.GROUP_ID || '0'),
    groupName: task.group?.name || task.groupName || task.GROUP_NAME || '',
    client: task.client || '',
    responsibleId: String(task.responsible?.id || task.responsibleId || task.RESPONSIBLE_ID || ''),
    responsibleName: task.responsible?.name || task.responsibleName || task.RESPONSIBLE_NAME || '',
    responsibleIcon: usableAvatar(task.responsible?.icon || task.responsibleIcon),
    creatorId: String(
      task.creator?.id || task.creatorId || task.createdBy || task.CREATED_BY || '',
    ),
    creatorName: task.creator?.name || task.creatorName || '',
    commentsCount: Number(task.commentsCount ?? task.COMMENTS_COUNT) || 0,
    parentId: task.parentId || task.PARENT_ID || undefined,
    stageId: task.stageId || task.STAGE_ID || '0',
    chatId: task.chatId || task.CHAT_ID || undefined,
    accompliceIds: (task.accomplices || task.ACCOMPLICES || []).map(String),
    // Штатные теги нужны карточкам списка и доски, а не только фильтру.
    tags: task.tags || task.TAGS || undefined,
    auditorIds: (task.auditors || task.AUDITORS || []).map(String),
    groupKey: task.__group !== undefined ? String(task.__group) : undefined,
    sprintId: task.sprintId ? String(task.sprintId) : undefined,
    sprintName: task.sprintName ? String(task.sprintName) : undefined,
    sprintStatus: task.sprintStatus ? String(task.sprintStatus) : undefined,
    releaseId: task.releaseId ? String(task.releaseId) : undefined,
    releaseName: task.releaseName ? String(task.releaseName) : undefined,
    releaseStatus: task.releaseStatus ? String(task.releaseStatus) : undefined,
    discoveryStatus: task.discoveryStatus || undefined,
    discoveryChecks: task.discoveryChecks || undefined,
    rndState: task.rndState || (task.discoveryStatus === 'rnd' ? 'queue' : undefined),
    rndSource: task.rndSource || undefined,
    rndLimit: task.rndLimit ?? undefined,
    rndInitiatorId: task.rndInitiatorId || undefined,
    rndAcceptorId: task.rndAcceptorId || undefined,
    rndDecision: task.rndDecision || undefined,
    isDeliveryTask: Boolean(task.isDeliveryTask),
    isDraftTask: Boolean(task.isDraftTask),
    isBlockedTask: Boolean(task.isBlockedTask),
    isOrganizationalTask: Boolean(task.isOrganizationalTask),
    dodChecks: task.dodChecks || undefined,
    storyPoints: Number(task.storyPoints ?? task.story_points) || undefined,
  };
}

// Спринт задачи: имя и статус служебной задачи лежат в той же склеенной коллекции,
// поэтому берём их одним $lookup, а не отдельным запросом на каждую строку.
function sprintStages(memberId: string) {
  return [
    {
      $lookup: {
        from: mergedCollection(memberId),
        localField: 'sprintId',
        foreignField: 'taskId',
        as: '__sprint',
        pipeline: [{ $project: { title: 1, rawStatus: 1 } }],
      },
    },
    {
      $set: {
        sprintName: { $ifNull: [{ $first: '$__sprint.title' }, ''] },
        sprintStatus: { $ifNull: [{ $first: '$__sprint.rawStatus' }, ''] },
      },
    },
    { $unset: '__sprint' },
  ] as Record<string, unknown>[];
}

function releaseStages(memberId: string) {
  return [
    {
      $lookup: {
        from: mergedCollection(memberId),
        localField: 'releaseId',
        foreignField: 'taskId',
        as: '__release',
        pipeline: [{ $project: { title: 1, rawStatus: 1 } }],
      },
    },
    {
      $set: {
        releaseName: { $ifNull: [{ $first: '$__release.title' }, null] },
        releaseStatus: { $ifNull: [{ $first: '$__release.rawStatus' }, ''] },
      },
    },
    { $unset: '__release' },
  ] as Record<string, unknown>[];
}

// Клиент живёт в реестре проектов, а не в задаче. JOIN делаем на каждом запросе,
// чтобы смена клиента не требовала пересборки зеркала задач.
function clientStage() {
  return [
    {
      $lookup: {
        from: 'project_status',
        localField: 'groupId',
        foreignField: 'projectId',
        as: '__client',
      },
    },
    { $set: { client: { $ifNull: [{ $first: '$__client.client' }, ''] } } },
    { $unset: '__client' },
  ] as Record<string, unknown>[];
}

// $replaceWith: '$data' теряет поля, посчитанные по пути (спринт, релиз, группа), поэтому
// возвращаем задачу вместе с ними.
function taskWithExtras(extra: Record<string, unknown> = {}) {
  return {
    $replaceWith: {
      $mergeObjects: [
        '$data',
        {
          sprintId: '$sprintId',
          sprintName: '$sprintName',
          sprintStatus: '$sprintStatus',
          releaseId: '$releaseId',
          releaseName: '$releaseName',
          releaseStatus: '$releaseStatus',
          discoveryStatus: '$discoveryStatus',
          discoveryChecks: '$discoveryChecks',
          rndState: '$rndState',
          rndSource: '$rndSource',
          rndLimit: '$rndLimit',
          rndInitiatorId: '$rndInitiatorId',
          rndAcceptorId: '$rndAcceptorId',
          rndDecision: '$rndDecision',
          isDeliveryTask: '$isDeliveryTask',
          isDraftTask: '$isDraftTask',
          isBlockedTask: '$isBlockedTask',
          isOrganizationalTask: '$isOrganizationalTask',
          dodChecks: '$dodChecks',
          client: '$client',
          ...extra,
        },
      ],
    },
  };
}

// Ключ, подпись и порядок группы для серверной группировки. Порядок — число:
// «Не назначен» и «Без проекта» уходят в конец, сроки идут от горящих к далёким.
function groupingStages(groupBy: string, today: Date) {
  const day = (offset: number) => new Date(today.getTime() + offset * 86400000);
  const noProject = { $in: [{ $ifNull: ['$groupId', '0'] }, ['0', '', null]] };
  if (groupBy === 'project') {
    return {
      fields: {
        groupKey: { $ifNull: ['$groupId', '0'] },
        groupLabel: { $cond: [noProject, 'Без проекта', { $ifNull: ['$groupName', ''] }] },
        groupOrder: { $cond: [noProject, 1, 0] },
      },
    };
  }
  if (groupBy === 'client') {
    const noClient = { $in: [{ $ifNull: ['$client', ''] }, ['', null]] };
    return {
      fields: {
        groupKey: { $ifNull: ['$client', ''] },
        groupLabel: { $cond: [noClient, 'Без клиента', '$client'] },
        groupOrder: { $cond: [noClient, 1, 0] },
      },
    };
  }
  if (groupBy === 'assignee') {
    const none = { $in: [{ $ifNull: ['$responsibleId', ''] }, ['', '0', null]] };
    return {
      fields: {
        groupKey: { $ifNull: ['$responsibleId', ''] },
        groupLabel: { $cond: [none, 'Не назначен', { $ifNull: ['$responsibleName', ''] }] },
        groupOrder: { $cond: [none, 1, 0] },
      },
    };
  }
  if (groupBy === 'stage') {
    // Фазы у каждого проекта свои: «Новые» одного проекта — не «Новые» другого.
    return {
      fields: {
        groupKey: {
          $concat: [{ $toString: { $ifNull: ['$groupId', '0'] } }, '|', { $toString: '$stageId' }],
        },
        groupLabel: { $cond: [noProject, 'Без проекта', { $ifNull: ['$groupName', ''] }] },
        groupOrder: { $cond: [noProject, 1, 0] },
      },
    };
  }
  if (groupBy === 'release') {
    return {
      fields: {
        groupKey: { $ifNull: ['$releaseId', 'none'] },
        groupLabel: {
          $cond: [
            { $eq: ['$releaseId', null] },
            'Без релиза',
            {
              $cond: [
                { $in: ['$releaseName', [null, '']] },
                { $concat: ['#', { $toString: '$releaseId' }] },
                '$releaseName',
              ],
            },
          ],
        },
        groupOrder: { $cond: [{ $eq: ['$releaseId', null] }, 1, 0] },
      },
    };
  }
  if (groupBy === 'deadline') {
    const buckets: Array<[string, string, unknown]> = [
      ['done', 'Закрытые', { $eq: ['$rawStatus', '5'] }],
      ['none', 'Без срока', { $eq: ['$deadlineDate', null] }],
      ['overdue', 'Просрочено', { $lt: ['$deadlineDate', day(0)] }],
      ['today', 'Сегодня', { $lt: ['$deadlineDate', day(1)] }],
      ['tomorrow', 'Завтра', { $lt: ['$deadlineDate', day(2)] }],
      ['week', 'На неделе', { $lt: ['$deadlineDate', day(8)] }],
    ];
    const order: Record<string, number> = {
      overdue: 0,
      today: 1,
      tomorrow: 2,
      week: 3,
      later: 4,
      none: 5,
      done: 6,
    };
    const pick = (index: 0 | 1 | 2, fallback: unknown) => ({
      $switch: {
        branches: buckets.map((bucket) => ({
          case: bucket[2],
          then: index === 2 ? order[bucket[0]] : bucket[index],
        })),
        default: fallback,
      },
    });
    return {
      fields: {
        groupKey: pick(0, 'later'),
        // Подпись одинаковая у группы, поэтому для сортировки хватает порядка.
        groupLabel: pick(1, 'Позже'),
        groupOrder: pick(2, order.later),
      },
    };
  }
  return null;
}

export async function GET(req: NextRequest) {
  const memberId = await getAuthorizedMemberId(req.cookies.get(sessionCookie.name)?.value);
  if (!memberId) {
    return NextResponse.json({ error: 'AUTHENTICATION_REQUIRED' }, { status: 401 });
  }
  // Если для авторизованного member_id нет ни Bitrix-токена, ни синхронизированных
  // задач — это инвалидированное состояние. Очищаем его и отдаём пустой список,
  // чтобы клиент не видел залежавшиеся данные из старого token.
  const db0 = await getDb();
  const token = await db0
    .collection('user_tokens')
    .findOne({ member_id: memberId }, { projection: { _id: 1, domain: 1, access_token: 1 } });
  if (!token?.access_token || !token.domain) {
    await db0.collection('task_mirror').deleteMany({ member_id: memberId });
    await db0.collection('projects').deleteMany({ member_id: memberId });
    await db0.collection('tasks').deleteMany({ member_id: memberId });
    return NextResponse.json({ tasks: [] });
  }

  const db = await getDb();
  const hasMirroredTasks = Boolean(
    await db.collection('task_mirror').findOne({ member_id: memberId }, { projection: { _id: 1 } }),
  );
  const requestedPage = Math.max(1, Number(req.nextUrl.searchParams.get('page')) || 0);
  const limit = Math.min(100, Math.max(1, Number(req.nextUrl.searchParams.get('limit')) || 50));
  const offset = req.nextUrl.searchParams.has('page')
    ? (requestedPage - 1) * limit
    : Math.max(0, Number(req.nextUrl.searchParams.get('offset')) || 0);
  // Длинная строка поиска — это полный скан зеркала регэкспом: режем ввод,
  // иначе один запрос способен занять базу надолго.
  const query = (req.nextUrl.searchParams.get('query')?.trim() || '').slice(0, 200);
  const status = req.nextUrl.searchParams.get('status') || 'all';
  const assigneeId = req.nextUrl.searchParams.get('assigneeId') || 'all';
  const projectId = req.nextUrl.searchParams.get('projectId') || 'all';
  const releaseId = req.nextUrl.searchParams.get('releaseId') || 'all';
  const stageId = req.nextUrl.searchParams.get('stageId') || 'all';
  const creatorId = req.nextUrl.searchParams.get('creatorId') || 'all';
  const accompliceId = req.nextUrl.searchParams.get('accompliceId') || 'all';
  const auditorId = req.nextUrl.searchParams.get('auditorId') || 'all';
  // Срок отдельным полем: раньше «просрочено» и «без дедлайна» жили внутри
  // статуса, поэтому «в работе и просрочено» выбрать было нельзя.
  const deadlineFilter = req.nextUrl.searchParams.get('deadline') || 'all';
  const createdWithin = req.nextUrl.searchParams.get('created') || 'all';
  const changedWithin = req.nextUrl.searchParams.get('changed') || 'all';
  // Переработка: по факту потрачено больше, чем планировали.
  const overrun = req.nextUrl.searchParams.get('overrun') === 'true';
  const taskKind = req.nextUrl.searchParams.get('kind') || 'all';
  const priority = req.nextUrl.searchParams.get('priority') || 'all';
  const prio = req.nextUrl.searchParams.get('prio') || 'all';
  const taskType = req.nextUrl.searchParams.get('taskType') || 'all';
  const size = req.nextUrl.searchParams.get('size') || 'all';
  const discovery = req.nextUrl.searchParams.get('discovery') === '1';
  const discoveryStatus = req.nextUrl.searchParams.get('discoveryStatus') || 'all';
  const delivery = req.nextUrl.searchParams.get('delivery') === '1';
  const rndState = req.nextUrl.searchParams.get('rndState') || 'all';
  const rndSource = req.nextUrl.searchParams.get('rndSource') || 'all';
  const client = req.nextUrl.searchParams.get('client') || 'all';
  const flag = req.nextUrl.searchParams.get('flag') || 'all';
  const includeDiscoveryConflicts =
    req.nextUrl.searchParams.get('includeDiscoveryConflicts') === '1';
  const hasDeadline = req.nextUrl.searchParams.get('hasDeadline') === 'true';
  const hideDone = req.nextUrl.searchParams.get('hideDone') === 'true';
  const unassigned = req.nextUrl.searchParams.get('unassigned') === 'true';
  const deadlineDay = req.nextUrl.searchParams.get('deadlineDay');
  const tag = req.nextUrl.searchParams.get('tag') || 'all';
  const sortKey = req.nextUrl.searchParams.get('sortKey') || 'updated';
  const sortDirection = req.nextUrl.searchParams.get('sortDirection') === 'asc' ? 1 : -1;
  const requestedSorts = (req.nextUrl.searchParams.get('sorts') || '')
    .split(',')
    .map((value) => value.split(':'))
    .filter(([key, direction]) => key && (direction === 'asc' || direction === 'desc'));
  const escapedQuery = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const tomorrow = new Date(today);
  tomorrow.setDate(tomorrow.getDate() + 2);
  const weekEnd = new Date(today);
  weekEnd.setDate(weekEnd.getDate() + 8);

  const filter: Record<string, any> = {};
  // Поиск с ранжированием (страница поиска): Mongo отбирает кандидатов широко, каждое слово
  // запроса должно встретиться хоть где-то, а строгое совпадение и порядок считает rankTasks.
  const rank = req.nextUrl.searchParams.get('rank') === 'true' && searchTokens(query).length > 0;
  if (query && rank) {
    filter.$and = searchTokens(query).map((token) => {
      const pattern = { $regex: token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' };
      return {
        $or: [
          { taskId: pattern },
          { title: pattern },
          { description: pattern },
          { groupName: pattern },
          { responsibleName: pattern },
        ],
      };
    });
  } else if (query) {
    filter.$or = [
      { taskId: { $regex: escapedQuery, $options: 'i' } },
      { title: { $regex: escapedQuery, $options: 'i' } },
      { description: { $regex: escapedQuery, $options: 'i' } },
      { groupName: { $regex: escapedQuery, $options: 'i' } },
      { responsibleName: { $regex: escapedQuery, $options: 'i' } },
    ];
  }
  // Значения приходят списком через запятую: в Asana одно поле фильтруется
  // сразу по нескольким значениям, и это самый частый сценарий (двое коллег,
  // пара проектов, несколько тегов).
  const many = (value: string) =>
    value
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean)
      // Разумный предел на мультивыбор: столько значений не бывает в UI, а
      // $in на тысячи элементов — уже отказ в обслуживании.
      .slice(0, 100);

  const oneOf = (value: string) => {
    const ids = many(value);
    return ids.length > 1 ? { $in: ids } : ids[0];
  };
  if (assigneeId !== 'all') {
    // «Не назначен» соседствует с обычными исполнителями в одном мультивыборе,
    // поэтому разбираем его отдельной веткой $or, а не отдельным параметром.
    const ids = many(assigneeId);
    const named = ids.filter((id) => id !== 'none');
    if (ids.includes('none')) {
      const clauses: Record<string, unknown>[] = [{ responsibleId: { $in: ['', '0'] } }];
      if (named.length) clauses.push({ responsibleId: { $in: named } });
      filter.$and = [...(filter.$and || []), { $or: clauses }];
    } else if (named.length) {
      filter.responsibleId = named.length > 1 ? { $in: named } : named[0];
    }
  }
  if (unassigned) filter.responsibleId = { $in: ['', '0'] };
  if (projectId !== 'all') filter.groupId = oneOf(projectId);
  if (releaseId === 'none') filter.releaseId = null;
  else if (releaseId !== 'all') {
    if (!/^\d{1,12}$/.test(releaseId))
      return NextResponse.json({ error: 'BAD_RELEASE_ID' }, { status: 400 });
    filter.releaseId = releaseId;
  }
  if (stageId !== 'all') filter.stageId = oneOf(stageId);
  // Стадии вне списка фаз проекта: task.stages.get может не отдать фазы (нет
  // прав), и тогда задачи с такими stageId не попадали ни в одну колонку.
  // excludeStageIds запрашивает всё, чего нет в известных фазах.
  const excludeStageIds = req.nextUrl.searchParams.get('excludeStageIds') || '';
  if (excludeStageIds) {
    filter.stageId = { $nin: many(excludeStageIds) };
  }
  if (creatorId !== 'all') filter.creatorId = oneOf(creatorId);
  if (accompliceId !== 'all') filter.accompliceIds = { $in: many(accompliceId) };
  if (auditorId !== 'all') filter.auditorIds = { $in: many(auditorId) };
  if (priority === 'high') filter.priorityValue = { $in: ['2', 2, '3', 3, '4', 4] };
  else if (priority === 'normal') filter.priorityValue = { $in: ['1', 1] };
  else if (priority === 'low') filter.priorityValue = { $in: ['0', 0] };
  if (hasDeadline) {
    filter.$and = [...(filter.$and || []), { deadline: { $exists: true, $nin: [null, ''] } }];
  }
  // Один разбор срока на два параметра: status (старые ссылки из календаря
  // нагрузки и уведомлений) и deadline (поле фильтра).
  const deadlineConditions = (value: string): Record<string, unknown>[] => {
    if (value === 'none') return [{ deadlineDate: null }, { rawStatus: { $ne: '5' } }];
    if (value === 'has') return [{ deadlineDate: { $ne: null } }];
    const expr =
      value === 'overdue'
        ? { $lt: ['$deadlineDate', today] }
        : value === 'attention'
          ? { $lt: ['$deadlineDate', tomorrow] }
          : value === 'week'
            ? { $and: [{ $gte: ['$deadlineDate', today] }, { $lt: ['$deadlineDate', weekEnd] }] }
            : null;
    if (!expr) return [];
    return [{ rawStatus: { $ne: '5' } }, { deadlineDate: { $ne: null } }, { $expr: expr }];
  };
  if (deadlineFilter !== 'all') {
    filter.$and = [...(filter.$and || []), ...deadlineConditions(deadlineFilter)];
  }
  // Периоды считаем от начала сегодняшнего дня: «за неделю» — это семь полных
  // дней плюс текущий, а не «минус 168 часов от сейчас».
  const sinceDays: Record<string, number> = { today: 0, week: 7, month: 30 };
  const periodStart = (value: string) => {
    if (!(value in sinceDays)) return null;
    const start = new Date(today);
    start.setDate(start.getDate() - sinceDays[value]);
    return start;
  };
  const createdFrom = periodStart(createdWithin);
  if (createdFrom) filter.$and = [...(filter.$and || []), { createdAt: { $gte: createdFrom } }];
  const changedFrom = periodStart(changedWithin);
  if (changedFrom) filter.$and = [...(filter.$and || []), { changedAt: { $gte: changedFrom } }];
  if (overrun) {
    filter.$and = [
      ...(filter.$and || []),
      {
        $expr: {
          $and: [{ $gt: ['$estimate', 0] }, { $gt: ['$actual', '$estimate'] }],
        },
      },
    ];
  }
  if (taskKind === 'subtask' || taskKind === 'root') {
    // Корневая задача у Битрикса — parentId «0», пусто или отсутствует.
    const isRoot = { $in: [{ $ifNull: ['$parent', '0'] }, ['0', 0, '', null]] };
    filter.$and = [
      ...(filter.$and || []),
      { $expr: taskKind === 'root' ? isRoot : { $not: isRoot } },
    ];
  }
  if (hideDone) filter.rawStatus = { $ne: '5' };
  if (status === 'active') filter.rawStatus = { $ne: '5' };
  else if (status === 'new') filter.rawStatus = { $in: ['1', '2'] };
  else if (['in_progress', 'testing', 'done', 'deferred'].includes(status)) {
    filter.rawStatus = { in_progress: '3', testing: '4', done: '5', deferred: '6' }[status];
  } else if (status === 'no_deadline') {
    filter.$and = [...(filter.$and || []), ...deadlineConditions('none')];
  } else if (['overdue', 'attention', 'week'].includes(status)) {
    filter.$and = [...(filter.$and || []), ...deadlineConditions(status)];
  }
  if (hideDone && status === 'done') {
    filter.$and = [...(filter.$and || []), { rawStatus: { $ne: '5' } }];
  }
  if (discovery) {
    filter.isDiscoveryTask = true;
    filter.rawStatus = { $ne: '5' };
  }
  if (includeDiscoveryConflicts && discoveryStatus !== 'initiative')
    return NextResponse.json({ error: 'BAD_DISCOVERY_CONFLICT_SCOPE' }, { status: 400 });
  if (discoveryStatus !== 'all') {
    if (discoveryStatus === 'none') filter.discoveryStatus = null;
    else if (DISCOVERY_STAGES.some((stage) => stage.id === discoveryStatus)) {
      if (includeDiscoveryConflicts)
        filter.$and = [
          ...(filter.$and || []),
          { $or: [{ discoveryStatus }, { isDiscoveryTask: true, discoveryStatus: null }] },
        ];
      else filter.discoveryStatus = discoveryStatus;
    } else return NextResponse.json({ error: 'BAD_DISCOVERY_STATUS' }, { status: 400 });
  }
  if (delivery) {
    filter.$and = [
      ...(filter.$and || []),
      { $or: [{ isDeliveryTask: true }, { isDiscoveryTask: false }] },
    ];
  }
  if (rndState !== 'all') {
    if (!(RND_STATES as readonly string[]).includes(rndState))
      return NextResponse.json({ error: 'BAD_RND_STATE' }, { status: 400 });
    filter.rndState = rndState;
  }
  if (rndSource !== 'all') {
    if (!['product', 'market', 'tech'].includes(rndSource))
      return NextResponse.json({ error: 'BAD_RND_SOURCE' }, { status: 400 });
    filter.rndSource = rndSource;
  }
  if (client !== 'all') {
    if (client === 'none')
      filter.$and = [
        ...(filter.$and || []),
        { $expr: { $in: [{ $ifNull: ['$client', ''] }, ['', null]] } },
      ];
    else filter.client = client;
  }
  if (flag !== 'all') {
    const field =
      flag === 'draft'
        ? 'isDraftTask'
        : flag === 'blocked'
          ? 'isBlockedTask'
          : flag === 'organizational'
            ? 'isOrganizationalTask'
            : null;
    if (!field) return NextResponse.json({ error: 'BAD_FLOW_FLAG' }, { status: 400 });
    filter[field] = true;
  }
  // Теги живут в тексте задачи, а не отдельным полем, поэтому фильтруем
  // выражением по названию и описанию — тем же разбором, что и в UI.
  // Приоритет P и тип работы считает пайплайн из тегов; «none» это задачи без значения.
  for (const [field, value] of [
    ['prio', prio],
    ['taskType', taskType],
    ['size', size],
  ] as const) {
    if (value === 'all') continue;
    const picked = many(value);
    const named = picked.filter((item) => item !== 'none');
    const clauses: Record<string, unknown>[] = [];
    if (picked.includes('none')) clauses.push({ [field]: null });
    if (named.length) clauses.push({ [field]: { $in: named } });
    if (clauses.length) filter.$and = [...(filter.$and || []), { $or: clauses }];
  }
  if (tag !== 'all') {
    const tags = many(tag);
    filter.$and = [
      ...(filter.$and || []),
      {
        $or: tags.flatMap((one) => [
          // Штатный тег задачи. Сравниваем регэкспом с опцией i, а не через
          // $toLower: он не приводит кириллицу, из-за чего «Спринт 2» никогда
          // не совпадал с выбранным в фильтре значением.
          {
            $expr: {
              $anyElementTrue: {
                $map: {
                  input: { $ifNull: ['$bitrixTags', []] },
                  as: 'name',
                  in: {
                    $regexMatch: {
                      input: { $ifNull: ['$$name', ''] },
                      regex: `^${escapeRegex(one)}$`,
                      options: 'i',
                    },
                  },
                },
              },
            },
          },
          // …либо #хэштег в названии или описании.
          {
            $expr: {
              $regexMatch: {
                input: {
                  $concat: [
                    ' ',
                    { $ifNull: ['$title', ''] },
                    ' ',
                    { $ifNull: ['$description', ''] },
                  ],
                },
                regex: mongoHashtagMatch(one),
                options: 'i',
              },
            },
          },
        ]),
      },
    ];
  }
  if (deadlineDay) {
    const dayStart = new Date(`${deadlineDay}T00:00:00`);
    const dayEnd = new Date(dayStart);
    dayEnd.setDate(dayEnd.getDate() + 1);
    if (!Number.isNaN(dayStart.getTime())) {
      filter.$and = [...(filter.$and || []), { deadlineDate: { $gte: dayStart, $lt: dayEnd } }];
    }
  }
  const sortField: Record<string, string> = {
    title: 'title',
    project: 'groupName',
    stage: 'stageId',
    sprint: 'sprintName',
    release: 'releaseName',
    assignee: 'responsibleName',
    creator: 'creatorName',
    priority: 'priorityValue',
    deadline: 'deadlineDate',
    estimate: 'estimate',
    actual: 'actual',
    updated: 'changedDate',
    description: 'description',
    created: 'createdDate',
    comments: 'comments',
    parent: 'parent',
    prio: 'prio',
    taskType: 'taskType',
    discoveryStatus: 'discoveryStatus',
    size: 'size',
    tags: 'bitrixTags',
    storyPoints: 'storyPoints',
  };
  // Задачи без срока и без приоритета — в конце при любом направлении: Mongo
  // ставит null первым при сортировке по возрастанию, и «ближайшие дедлайны»
  // начинались с пустых строк, а сортировка по приоритету выводила наверх
  // задачи без тега P1..P3, которых большинство.
  const emptyLastFlags: Record<string, string> = {
    deadlineDate: 'noDeadline',
    prio: 'noPrio',
    releaseName: 'noRelease',
  };
  const sortEntries: Array<[string, number]> = requestedSorts.length
    ? requestedSorts.map(([key, direction]) => [
        sortField[key] || 'changedDate',
        direction === 'asc' ? 1 : -1,
      ])
    : [[sortField[sortKey] || 'changedDate', sortDirection]];
  const emptyLastFields = Object.fromEntries(
    sortEntries
      .filter(([field]) => emptyLastFlags[field])
      .map(([field]) => [emptyLastFlags[field], { $cond: [{ $eq: [`$${field}`, null] }, 1, 0] }]),
  );
  const emptyLastStages = Object.keys(emptyLastFields).length
    ? [{ $addFields: emptyLastFields }]
    : [];
  const sort = Object.fromEntries(
    sortEntries
      .flatMap((entry) =>
        emptyLastFlags[entry[0]] ? [[emptyLastFlags[entry[0]], 1], entry] : [entry],
      )
      .concat([['taskId', -1]]),
  );

  // task_mirror — полный серверный снимок задач, обновляемый событиями Bitrix24.
  // Не ходим в Bitrix24 из HTTP-ответа: один отсутствующий проект раньше
  // превращал открытие «Все задачи» в десятки запросов и HTTP 500.
  // Merge the durable mirror with fresher background-sync records inside MongoDB.
  // Pagination happens after de-duplication, so the app never transfers the full task set.
  const { stages } = await taskMirrorStages(memberId);
  // Канбан просит все колонки одним запросом. Раньше каждая колонка отдельно
  // повторяла авторизацию, подсчёт версии зеркала и HTTP-round-trip.
  const board = req.nextUrl.searchParams.get('board') === '1';
  const bootstrap = board && req.nextUrl.searchParams.get('bootstrap') === '1';
  if (bootstrap && !/^\d{1,12}$/.test(projectId))
    return NextResponse.json({ error: 'BAD_PROJECT_ID' }, { status: 400 });
  let boardStages: Awaited<ReturnType<typeof fetchProjectStagesServer>> = [];
  let boardColumns = board ? parseBoardColumns(req.nextUrl.searchParams.get('columns')) : [];
  if (bootstrap) {
    // Клиенту не нужно ждать отдельный task.stages.get, чтобы начать загрузку доски.
    // Сервер берёт стадии из кэша и сразу собирает колонки; клиент получит их вместе с задачами.
    boardStages = await fetchProjectStagesServer(memberId, projectId).catch(() => []);
    const covered = coveredStageIds(boardStages);
    boardColumns = [
      ...boardStageQueries(boardStages).map((column) => ({
        id: column.columnId,
        stageId: column.query,
      })),
      ...(covered ? [{ id: REST_STAGES_COLUMN, excludeStageIds: covered.join(',') }] : []),
    ];
  }
  if (bootstrap && !boardColumns.length)
    return NextResponse.json({ columns: [], stages: boardStages });
  if (boardColumns.length && hasMirroredTasks) {
    // Имена спринта/релиза и клиент нужны возвращаемым строкам, если только
    // сортировка по sprintName/releaseName или фильтр по клиенту не требуют
    // их до $match. Иначе lookup платится по всем задачам колонки/проекта
    // ради 50 строк страницы (замер на проде: 432 мс против 95 мс за 2 колонки).
    const boardSortNeedsNames = sortEntries.some(
      ([field]) => field === 'sprintName' || field === 'releaseName',
    );
    const clientBeforeFacet = client !== 'all';
    const facet: Record<string, Array<Record<string, unknown>>> = {};
    for (const [index, column] of boardColumns.entries()) {
      const columnFilter: Record<string, unknown> = { ...filter };
      if (column.stageId) columnFilter.stageId = oneOf(column.stageId);
      else if (column.excludeStageIds)
        columnFilter.stageId = { $nin: many(column.excludeStageIds) };
      else if (column.discoveryStage) {
        if (column.includeDiscoveryConflicts)
          columnFilter.$and = [
            ...((columnFilter.$and as Record<string, unknown>[]) || []),
            {
              $or: [
                { discoveryStatus: column.discoveryStage },
                { isDiscoveryTask: true, discoveryStatus: null },
              ],
            },
          ];
        else columnFilter.discoveryStatus = column.discoveryStage;
      } else if (column.includeDiscoveryConflicts) {
        columnFilter.isDiscoveryTask = true;
        columnFilter.discoveryStatus = null;
      }
      const matched = [{ $match: columnFilter }];
      // Спринт, релиз и клиент нужны только возвращаемым задачам: lookup до
      // $match по проекту джойнил всё зеркало (1.6 с на проде против 0.07 с
      // без него). $count lookup не нужен вовсе.
      facet[`c${index}_tasks`] = boardSortNeedsNames
        ? [
            ...matched,
            ...sprintStages(memberId),
            ...releaseStages(memberId),
            ...emptyLastStages,
            { $sort: sort },
            { $limit: limit },
            ...(clientBeforeFacet ? [] : clientStage()),
            taskWithExtras(),
          ]
        : [
            ...matched,
            ...emptyLastStages,
            { $sort: sort },
            { $limit: limit },
            ...(clientBeforeFacet ? [] : clientStage()),
            ...sprintStages(memberId),
            ...releaseStages(memberId),
            taskWithExtras(),
          ];
      facet[`c${index}_total`] = [...matched, { $count: 'value' }];
    }
    const result = await db
      .collection('task_mirror')
      .aggregate(
        [
          ...stages,
          // Клиент до $facet нужен только фильтру по клиенту; без него lookup
          // выполняется внутри колонок после лимита — см. facet выше.
          ...(clientBeforeFacet ? clientStage() : []),
          { $facet: facet },
        ],
        { allowDiskUse: true },
      )
      .next();
    const columns = boardColumns.map((column, index) => {
      const tasks = result?.[`c${index}_tasks`] || [];
      const total = result?.[`c${index}_total`]?.[0]?.value || 0;
      return {
        id: column.id,
        tasks: tasks.map((task: any) => toTaskListItem(task, true)),
        total,
        nextOffset: limit < total ? limit : null,
      };
    });
    return NextResponse.json({ columns, ...(bootstrap ? { stages: boardStages } : {}) });
  }
  // Группировка на сервере: сортируем сначала по ключу группы, поэтому группы
  // идут подряд через страницы, а итоги считаются по всему списку. Раньше грид
  // группировал только загруженные 50 задач, и «Иван (12)» значило «12 на этой
  // странице».
  const groupBy = req.nextUrl.searchParams.get('groupBy') || 'none';
  const grouping = groupingStages(groupBy, today);
  if (query && rank) {
    // Кандидатов берём с запасом и свежими вперёд: при равном весе выше остаётся более свежая.
    const candidates = await db
      .collection('task_mirror')
      .aggregate(
        [
          ...stages,
          ...clientStage(),
          { $match: filter },
          ...sprintStages(memberId),
          ...releaseStages(memberId),
          { $sort: sort },
          { $limit: 600 },
          taskWithExtras(),
        ],
        { allowDiskUse: true },
      )
      .toArray();
    const ranked = rankTasks(
      candidates.map((task: any) => toTaskListItem(task)),
      query,
    );
    return NextResponse.json({
      tasks: ranked.slice(offset, offset + limit),
      ancestors: [],
      total: ranked.length,
      nextOffset: offset + limit < ranked.length ? offset + limit : null,
      page: requestedPage,
    });
  }
  // Имена спринта и релиза нужны только строкам страницы, если сортировка и
  // группировка их не требуют для порядка и подписей групп. Иначе lookup
  // платился по всему совпадению до лимита — по тысячам задач ради 50 строк.
  const needsNamesBeforeSort =
    sortEntries.some(([field]) => field === 'sprintName' || field === 'releaseName') ||
    groupBy === 'release';
  // Клиент нужен до $match только фильтру по клиенту и группировке по нему;
  // иначе его lookup тоже выполняется после лимита страницы.
  const clientBeforeMatch = client !== 'all' || groupBy === 'client';
  const page = await db
    .collection('task_mirror')
    .aggregate(
      [
        ...stages,
        ...(clientBeforeMatch ? clientStage() : []),
        { $match: filter },
        ...(needsNamesBeforeSort ? [...sprintStages(memberId), ...releaseStages(memberId)] : []),
        ...emptyLastStages,
        ...(grouping ? [{ $addFields: grouping.fields }] : []),
        // Одна задача без имени проекта иначе рвала группу на две: пустая подпись
        // сортировалась раньше имени, и та же группа возвращалась ниже. Выравниваем
        // подпись по всей группе до сортировки.
        ...(grouping
          ? [
              {
                $setWindowFields: {
                  partitionBy: '$groupKey',
                  output: { groupLabel: { $max: '$groupLabel' } },
                },
              },
            ]
          : []),
        { $sort: grouping ? { groupOrder: 1, groupLabel: 1, groupKey: 1, ...sort } : sort },
        {
          $facet: {
            tasks: [
              { $skip: offset },
              { $limit: limit },
              ...(clientBeforeMatch ? [] : clientStage()),
              ...(needsNamesBeforeSort
                ? []
                : [...sprintStages(memberId), ...releaseStages(memberId)]),
              grouping ? taskWithExtras({ __group: '$groupKey' }) : taskWithExtras(),
            ],
            total: [{ $count: 'value' }],
            ...(grouping
              ? {
                  groups: [
                    {
                      $group: {
                        _id: '$groupKey',
                        // Не $first: пустой groupName у одной задачи (бывает у только что
                        // созданной) перебивал имя проекта у всей группы.
                        label: { $max: '$groupLabel' },
                        order: { $first: '$groupOrder' },
                        count: { $sum: 1 },
                      },
                    },
                    { $sort: { order: 1, label: 1, _id: 1 } },
                  ],
                }
              : {}),
          },
        },
      ],
      { allowDiskUse: true },
    )
    .next();
  const mirroredTasks = page?.tasks || [];
  const total = page?.total?.[0]?.value || 0;
  const groups = grouping
    ? (page?.groups || []).map((group: { _id: string; label: string; count: number }) => ({
        key: String(group._id ?? ''),
        label: String(group.label || ''),
        count: group.count,
      }))
    : undefined;

  // Для группировки «Иерархия задач»: родитель найденной подзадачи может не
  // попасть на страницу, и без него ветка выглядела бы плоской. Дотягиваем
  // предков по цепочке — глубина в Битриксе небольшая, но цикл ограничиваем.
  const ancestors: any[] = [];
  if (req.nextUrl.searchParams.get('hierarchy') === 'true' && mirroredTasks.length) {
    const known = new Set<string>(mirroredTasks.map((task: any) => String(task.id ?? task.ID)));
    const parentOf = (task: any) => {
      const parent = String(task.parentId ?? task.PARENT_ID ?? '0');
      return parent && parent !== '0' ? parent : null;
    };
    let wanted: string[] = mirroredTasks
      .map(parentOf)
      .filter((id: string | null): id is string => Boolean(id));
    for (let depth = 0; depth < 5 && wanted.length; depth += 1) {
      const missing = [...new Set(wanted)].filter((id) => !known.has(id));
      if (!missing.length) break;
      const batch = await db
        .collection('task_mirror')
        .aggregate([
          ...stages,
          ...clientStage(),
          { $match: { taskId: { $in: missing } } },
          ...sprintStages(memberId),
          ...releaseStages(memberId),
          taskWithExtras(),
        ])
        .toArray();
      if (!batch.length) break;
      for (const task of batch) known.add(String(task.id ?? task.ID));
      ancestors.push(...batch);
      wanted = batch.map(parentOf).filter((id: string | null): id is string => Boolean(id));
    }
  }

  if (total === 0 && !hasMirroredTasks) {
    let coldStart = coldStarts.get(memberId);
    if (!coldStart) {
      // Пока этот запрос ждал стадии, другой мог уже заполнить зеркало и
      // удалить запись из single-flight. Перечитываем факт, а не свой старый флаг.
      const filled = await db
        .collection('task_mirror')
        .findOne({ member_id: memberId }, { projection: { _id: 1 } });
      if (filled) return GET(req);
      coldStart = coldStarts.get(memberId);
    }
    if (!coldStart) {
      coldStart = (async () => {
        const allTasks: any[] = [];
        let start = 0;
        const visited = new Set<number>();
        while (!visited.has(start)) {
          visited.add(start);
          const response = await postBitrixJson(
            `https://${token.domain}/rest/tasks.task.list?auth=${token.access_token}`,
            { order: { ID: 'DESC' }, select: ['*', 'TAGS'], start },
            true,
          );
          if (response.error) throw new Error(`${response.error}: ${response.error_description}`);
          const tasks = response.result?.tasks || [];
          allTasks.push(...tasks);
          if (response.next === undefined || response.next === null) break;
          start = Number(response.next);
        }
        if (allTasks.length) {
          await db.collection('task_mirror').bulkWrite(
            allTasks.map((task) => ({
              updateOne: {
                filter: { member_id: memberId, id: String(task.id) },
                update: {
                  $set: {
                    member_id: memberId,
                    id: String(task.id),
                    data: task,
                    updated_at: new Date(),
                  },
                },
                upsert: true,
              },
            })),
          );
          const { transitionDiscoveryBackfill } = await import('@/lib/task-mirror');
          await transitionDiscoveryBackfill(memberId, allTasks);
        }
        return allTasks.length > 0;
      })();
      coldStarts.set(memberId, coldStart);
    }
    try {
      const hasTasks = await coldStart;
      if (!hasTasks) {
        if (bootstrap)
          return NextResponse.json({
            columns: boardColumns.map((column) => ({
              id: column.id,
              tasks: [],
              total: 0,
              nextOffset: null,
            })),
            stages: boardStages,
          });
        return NextResponse.json({ tasks: [], total: 0, nextOffset: null, page: requestedPage });
      }
      return await GET(req);
    } finally {
      if (coldStarts.get(memberId) === coldStart) coldStarts.delete(memberId);
    }
  }

  return NextResponse.json({
    tasks: mirroredTasks.map((task: any) => toTaskListItem(task)),
    ancestors: ancestors.map((task: any) => toTaskListItem(task)),
    total,
    groups,
    nextOffset: offset + limit < total ? offset + limit : null,
    page: requestedPage,
  });
}
