// Недельные спринты поверх обычных задач и тегов Bitrix24. Своей сущности и
// нативного скрама нет: сервисная задача хранит спринт, теги задач хранят состав.
import { getDb } from './mongo';
import { invalidateByPrefix } from './server-cache';
import { taskMirrorStages } from './task-mirror-query';
import { bitrixTaskTags, tagKey } from './task-tags';
import {
  SIZE_HOURS,
  SPRINT_SERVICE_TAG,
  isSprintService,
  isSprintSize,
  nextSprintDates,
  sizeFromTags,
  sprintIdFromTags,
  sprintStats,
  withSizeTag,
  withSprintTag,
  type Sprint,
  type SprintBoard,
  type SprintSize,
  type SprintTask,
} from './sprint-shared';

export type Call = (
  method: string,
  params?: Record<string, unknown>,
  mutation?: boolean,
  json?: boolean,
  v3?: boolean,
) => Promise<any>;

type SprintReadCall = (method: string, params: Record<string, any>) => Promise<any>;

export type SprintMove = { taskId: string; to: 'backlog' | string };

export type CreateSprintInput = {
  name?: string;
  goal?: string;
  responsibleId: string;
  dateStart?: string;
  dateEnd?: string;
};

export type SprintMirrorRow = {
  taskId: string;
  title: string;
  description: string;
  rawStatus: string;
  responsibleId: string;
  responsibleName: string;
  deadline: unknown;
  estimate: number;
  stageId: string;
  priorityValue: unknown;
  planStart: unknown;
  planEnd: unknown;
  bitrixTags: string[];
  isSprintTask?: boolean;
  hasSprintTag?: boolean;
};

export class SprintError extends Error {
  portalCode: string;
  status: number;
  details?: Record<string, unknown>;

  constructor(code: string, message: string, status = 400, details?: Record<string, unknown>) {
    super(message);
    this.portalCode = code;
    this.status = status;
    this.details = details;
  }
}

const SPRINT_MIRROR_FIELDS = [
  'ID',
  'TITLE',
  'DESCRIPTION',
  'STATUS',
  'RESPONSIBLE_ID',
  'RESPONSIBLE_NAME',
  'DEADLINE',
  'TIME_ESTIMATE',
  'STAGE_ID',
  'PRIORITY',
  'START_DATE_PLAN',
  'END_DATE_PLAN',
  'TAGS',
  'GROUP_ID',
  'PARENT_ID',
];

const validId = (value: unknown) => /^[1-9]\d{0,11}$/.test(String(value ?? ''));
const round = (value: number) => Math.round(value * 100) / 100;
const personId = (value: unknown) => {
  const id = String(value || '');
  return id === '0' ? '' : id;
};
const field = (task: Record<string, any>, ...keys: string[]) => {
  for (const key of keys)
    if (task?.[key] !== undefined && task[key] !== null && task[key] !== '')
      return String(task[key]);
  return '';
};
const taskIdOf = (task: Record<string, any>) => field(task, 'id', 'ID');
const taskProjectId = (task: Record<string, any>) => {
  const group = task?.group;
  if (group && !Array.isArray(group)) {
    const id = field(group, 'id', 'ID');
    if (id) return id;
  }
  return field(task, 'groupId', 'group_id', 'GROUP_ID') || '0';
};
const taskStatus = (task: Record<string, any>) => field(task, 'status', 'STATUS') || '1';
const taskTitle = (task: Record<string, any>) => field(task, 'title', 'TITLE');
const tagObject = (tags: string[]) => Object.fromEntries(tags.map((title, i) => [i, { title }]));

function sprintStatus(status: string): Sprint['status'] {
  if (status === '5') return 'completed';
  if (status === '3') return 'active';
  return 'planned';
}

function toSprintTask(row: SprintMirrorRow): SprintTask {
  const tags = Array.isArray(row.bitrixTags) ? row.bitrixTags : [];
  const size = sizeFromTags(tags);
  return {
    id: String(row.taskId),
    title: String(row.title || ''),
    description: String(row.description || ''),
    status: String(row.rawStatus || '1'),
    done: row.rawStatus === '5',
    responsibleId: personId(row.responsibleId),
    responsibleName: String(row.responsibleName || ''),
    deadline: row.deadline ? String(row.deadline) : null,
    estimateHours: round((Number(row.estimate) || 0) / 3600),
    size,
    sizeHours: size ? SIZE_HOURS[size] : 0,
    sprintId: sprintIdFromTags(tags),
    stageId: String(row.stageId || '0'),
    priority: String(row.priorityValue || '1'),
  };
}

export function buildSprintBoard(projectId: string, rows: SprintMirrorRow[]): SprintBoard {
  const serviceRows = rows.filter(
    (row) => row.isSprintTask || isSprintService(row.bitrixTags || []),
  );
  const regularRows = rows.filter(
    (row) => !(row.isSprintTask || isSprintService(row.bitrixTags || [])),
  );
  const visibleRegular = regularRows.filter(
    (row) =>
      row.rawStatus !== '5' ||
      row.hasSprintTag ||
      (row.bitrixTags || []).some(
        (tag) => !tag.startsWith('#') && tag.toLowerCase().startsWith('sprint:'),
      ),
  );
  const tasks = visibleRegular.map(toSprintTask);
  const bySprint = new Map<string, SprintTask[]>();
  for (const task of tasks) {
    if (!task.sprintId) continue;
    const list = bySprint.get(task.sprintId) || [];
    list.push(task);
    bySprint.set(task.sprintId, list);
  }

  const sprints: Sprint[] = serviceRows.map((row) => {
    const sprintTasks = bySprint.get(String(row.taskId)) || [];
    return {
      id: String(row.taskId),
      name: String(row.title || ''),
      goal: String(row.description || ''),
      status: sprintStatus(String(row.rawStatus || '1')),
      dateStart: row.planStart ? String(row.planStart) : null,
      dateEnd: row.planEnd ? String(row.planEnd) : null,
      ownerId: personId(row.responsibleId),
      ownerName: String(row.responsibleName || ''),
      tasks: sprintTasks,
      stats: sprintStats(sprintTasks),
    };
  });
  const statusOrder = { active: 0, planned: 1, completed: 2 };
  sprints.sort(
    (a, b) =>
      statusOrder[a.status] - statusOrder[b.status] ||
      String(a.dateStart || '').localeCompare(String(b.dateStart || '')) ||
      a.id.localeCompare(b.id, undefined, { numeric: true }),
  );

  const knownSprints = new Set(sprints.map((sprint) => sprint.id));
  // Удалённый спринт не должен прятать открытые задачи: тег остаётся в Битриксе,
  // но на доске такие задачи возвращаются в бэклог. Завершённые без спринта
  // остаются только в истории портала, отдельной истории в приложении у них нет.
  const backlog = tasks.filter(
    (task) => !task.done && (!task.sprintId || !knownSprints.has(task.sprintId)),
  );
  return { projectId, sprints, backlog, backlogStats: sprintStats(backlog) };
}

async function assertProject(call: Call, projectId: string) {
  const group = await call(
    'socialnetwork.api.workgroup.get',
    { params: { groupId: Number(projectId) } },
    false,
    true,
  );
  if (!group) throw new SprintError('PROJECT_NOT_FOUND', 'Проект не найден', 404);
}

async function projectRows(memberId: string, projectId: string): Promise<SprintMirrorRow[]> {
  const { db, stages } = await taskMirrorStages(memberId, { includeService: true });
  return db
    .collection('task_mirror')
    .aggregate([
      ...stages,
      {
        $match: {
          groupId: projectId,
          $or: [{ rawStatus: { $ne: '5' } }, { hasSprintTag: true }, { isSprintTask: true }],
        },
      },
      {
        $project: {
          _id: 0,
          taskId: 1,
          title: 1,
          description: 1,
          rawStatus: 1,
          responsibleId: 1,
          responsibleName: 1,
          deadline: 1,
          estimate: 1,
          stageId: 1,
          priorityValue: 1,
          planStart: 1,
          planEnd: 1,
          bitrixTags: 1,
          isSprintTask: 1,
          hasSprintTag: 1,
        },
      },
    ])
    .toArray() as unknown as SprintMirrorRow[];
}

async function fetchProjectMirror(call: Call, memberId: string, projectId: string) {
  const tasks: Record<string, any>[] = [];
  for (let start = 0; ; start += 50) {
    const result = await call(
      'tasks.task.list',
      {
        'filter[GROUP_ID]': projectId,
        ...Object.fromEntries(
          SPRINT_MIRROR_FIELDS.map((field, index) => [`select[${index}]`, field]),
        ),
        start,
      },
      false,
    );
    const page = (Array.isArray(result) ? result : result?.tasks || []) as Record<string, any>[];
    tasks.push(...page.filter(Boolean));
    if (page.length < 50) break;
  }
  if (!tasks.length) return;
  const db = await getDb();
  await db.collection('task_mirror').bulkWrite(
    tasks.map((task) => {
      const id = taskIdOf(task);
      return {
        updateOne: {
          filter: { member_id: memberId, id },
          update: {
            $set: {
              member_id: memberId,
              id,
              project_id: taskProjectId(task),
              parent_id: field(task, 'parentId', 'parent_id', 'PARENT_ID'),
              data: task,
              updated_at: new Date(),
            },
          },
          upsert: true,
        },
      };
    }),
  );
}

export async function loadSprintBoard(
  call: Call,
  memberId: string,
  projectId: string,
): Promise<SprintBoard> {
  await assertProject(call, projectId);
  let rows = await projectRows(memberId, projectId);
  // Прямой заход на вкладку спринтов не открывает /api/tasks/all, поэтому пустое
  // зеркало подгружаем сами тем же пользовательским токеном до ответа.
  if (!rows.length) {
    await fetchProjectMirror(call, memberId, projectId);
    rows = await projectRows(memberId, projectId);
  }
  return buildSprintBoard(projectId, rows);
}

async function readTask(call: SprintReadCall, taskId: string) {
  // Полный ответ не содержит TAGS, а ответ с select содержит только выбранные
  // поля. Оба чтения идут параллельно и перед любой записью тегов.
  const [fullResponse, taggedResponse] = await Promise.all([
    call('tasks.task.get', { taskId: Number(taskId) }),
    call('tasks.task.get', { taskId: Number(taskId), 'select[0]': 'ID', 'select[1]': 'TAGS' }),
  ]);
  const task = fullResponse?.task ?? fullResponse;
  const tagged = taggedResponse?.task ?? taggedResponse;
  if (!task || !taskIdOf(task))
    throw new SprintError('TASK_NOT_FOUND', `Задача ${taskId} не найдена`, 404);
  const tags = bitrixTaskTags(tagged?.tags ?? tagged?.TAGS ?? task.tags ?? task.TAGS);
  return { task: task as Record<string, any>, tags };
}

/** Служебную задачу спринта нельзя удалить обычным действием карточки. */
export async function assertSprintServiceNotDeleted(call: SprintReadCall, taskId: string) {
  const { tags } = await readTask(call, taskId);
  if (isSprintService(tags))
    throw new SprintError('SERVICE_TASK_DELETE', 'Служебную задачу спринта нельзя удалять', 409, {
      taskId,
    });
}

export async function assertSprintServiceStatusNotChanged(call: SprintReadCall, taskId: string) {
  const { tags } = await readTask(call, taskId);
  if (isSprintService(tags))
    throw new SprintError(
      'SERVICE_TASK_STATUS_CHANGE',
      'Статус служебной задачи спринта меняется только через /api/sprints',
      409,
      { taskId },
    );
}

const sprintMembership = (tags: string[]) =>
  tags
    .filter((tag) => !tag.startsWith('#') && tagKey(tag).startsWith('sprint:'))
    .map(tagKey)
    .sort();

export async function assertSafeTaskTagUpdate(
  call: SprintReadCall,
  taskId: string,
  nextTags: string[],
) {
  const { tags } = await readTask(call, taskId);
  if (isSprintService(tags))
    throw new SprintError(
      'SERVICE_TASK_TAG_UPDATE',
      'Теги служебной задачи спринта меняются только через /api/sprints',
      409,
      { taskId },
    );
  if (
    isSprintService(nextTags) ||
    sprintMembership(tags).join('\n') !== sprintMembership(nextTags).join('\n')
  )
    throw new SprintError(
      'SPRINT_TAGS_READONLY',
      'Принадлежность к спринту меняется только через /api/sprints',
      409,
      { taskId },
    );
}

export async function assertSprintProjectChange(
  call: SprintReadCall,
  taskId: string,
  nextProjectId: string,
) {
  const { task, tags } = await readTask(call, taskId);
  const currentProjectId = taskProjectId(task);
  if (isSprintService(tags)) {
    if (currentProjectId !== String(nextProjectId))
      throw new SprintError(
        'SERVICE_TASK_PROJECT_CHANGE',
        'Служебную задачу спринта нельзя переносить в другой проект',
        409,
        { taskId, fromProjectId: currentProjectId, toProjectId: String(nextProjectId) },
      );
    return;
  }
  const hasSprint = tags.some((tag) => !tag.startsWith('#') && tagKey(tag).startsWith('sprint:'));
  if (hasSprint && currentProjectId !== String(nextProjectId))
    throw new SprintError(
      'SPRINT_PROJECT_CONFLICT',
      'Задача в спринте не может быть перенесена в другой проект',
      409,
      { taskId, fromProjectId: currentProjectId, toProjectId: String(nextProjectId) },
    );
}

async function listProjectTasks(call: Call, projectId: string, status?: string) {
  const tasks: Record<string, any>[] = [];
  for (let start = 0; ; start += 50) {
    const result = await call(
      'tasks.task.list',
      {
        'filter[GROUP_ID]': projectId,
        ...(status ? { 'filter[STATUS]': status } : {}),
        'select[0]': 'ID',
        'select[1]': 'STATUS',
        'select[2]': 'TAGS',
        start,
      },
      false,
    );
    const page = (Array.isArray(result) ? result : result?.tasks || []) as Record<string, any>[];
    tasks.push(...page.filter(Boolean));
    if (page.length < 50) break;
  }
  return tasks;
}

async function mirrorTask(
  memberId: string,
  taskId: string,
  task: Record<string, any>,
  tags: string[],
) {
  const db = await getDb();
  const data = { ...task, id: taskId, tags: tagObject(tags) };
  await db.collection('task_mirror').updateOne(
    { member_id: memberId, id: taskId },
    {
      $set: {
        member_id: memberId,
        id: taskId,
        project_id: taskProjectId(data),
        parent_id: field(data, 'parentId', 'parent_id', 'PARENT_ID'),
        data,
        updated_at: new Date(),
      },
    },
    { upsert: true },
  );
}

async function saveMirror(
  memberId: string,
  taskId: string,
  task: Record<string, any>,
  tags: string[],
) {
  // /api/sprints ходит в портал напрямую и не проходит через refreshMirrorAfterMutation
  // прокси. Поэтому сразу пишем свежую задачу в зеркало и сбрасываем зависимые кэши.
  try {
    await mirrorTask(memberId, taskId, task, tags);
  } catch (error) {
    console.warn('[sprints] mirror update failed', taskId, error);
  } finally {
    invalidateByPrefix(`${memberId}:`);
  }
}

async function markProjectSummaryStale(memberId: string) {
  try {
    const db = await getDb();
    await db
      .collection('project_summary_snapshots')
      .updateOne({ member_id: memberId }, { $set: { stale: true, stale_at: new Date() } });
  } catch (error) {
    console.warn('[sprints] summary stale marker failed', error);
  }
}

export async function createSprint(
  call: Call,
  memberId: string,
  projectId: string,
  input: CreateSprintInput,
) {
  if (!validId(input.responsibleId))
    throw new SprintError('BAD_RESPONSIBLE', 'Некорректный исполнитель');
  const hasStart = Boolean(input.dateStart);
  const hasEnd = Boolean(input.dateEnd);
  if (
    hasStart !== hasEnd ||
    (hasStart &&
      (!Number.isFinite(Date.parse(input.dateStart!)) ||
        !Number.isFinite(Date.parse(input.dateEnd!)) ||
        Date.parse(input.dateEnd!) <= Date.parse(input.dateStart!)))
  )
    throw new SprintError('BAD_DATES', 'Некорректный период спринта');
  const name = (input.name || '').trim();
  if (name.length > 255) throw new SprintError('BAD_NAME', 'Название длиннее 255 символов');
  const goal = (input.goal || '').trim();
  const board = await loadSprintBoard(call, memberId, projectId);
  const dates =
    hasStart && hasEnd
      ? { dateStart: input.dateStart!, dateEnd: input.dateEnd! }
      : nextSprintDates(board.sprints);
  const title = name || `Спринт ${board.sprints.length + 1}`;
  const result = await call(
    'tasks.task.add',
    {
      fields: {
        TITLE: title,
        DESCRIPTION: goal,
        GROUP_ID: Number(projectId),
        RESPONSIBLE_ID: Number(input.responsibleId),
        TAGS: [SPRINT_SERVICE_TAG],
        START_DATE_PLAN: dates.dateStart,
        END_DATE_PLAN: dates.dateEnd,
        PRIORITY: '1',
      },
    },
    true,
    true,
  );
  const created = result?.task ?? result;
  const sprintId = taskIdOf(created || {});
  if (!sprintId) throw new SprintError('SPRINT_NOT_CREATED', 'Bitrix24 не вернул id спринта', 502);
  await saveMirror(
    memberId,
    sprintId,
    {
      ...(created && typeof created === 'object' ? created : {}),
      id: sprintId,
      title,
      description: goal,
      groupId: projectId,
      responsibleId: input.responsibleId,
      status: field(created || {}, 'status', 'STATUS') || '1',
      priority: field(created || {}, 'priority', 'PRIORITY') || '1',
      startDatePlan: dates.dateStart,
      endDatePlan: dates.dateEnd,
    },
    [SPRINT_SERVICE_TAG],
  );
  await markProjectSummaryStale(memberId);
  return {
    sprintId,
    name: title,
    goal,
    status: 'planned' as const,
    dateStart: dates.dateStart,
    dateEnd: dates.dateEnd,
  };
}

export async function startSprint(
  call: Call,
  memberId: string,
  projectId: string,
  sprintId: string,
) {
  const { task, tags } = await readTask(call, sprintId);
  if (!isSprintService(tags)) throw new SprintError('NOT_SPRINT', 'Это не задача спринта', 400);
  if (taskProjectId(task) !== projectId)
    throw new SprintError('WRONG_PROJECT', 'Спринт относится к другому проекту', 409);
  const status = taskStatus(task);
  if (status === '5') throw new SprintError('SPRINT_COMPLETED', 'Спринт уже завершён', 409);
  if (status === '3') return { sprintId, status: 'active' as const, alreadyActive: true };
  const active = (await listProjectTasks(call, projectId, '3')).find(
    (item) =>
      taskIdOf(item) !== sprintId && isSprintService(bitrixTaskTags(item.tags ?? item.TAGS)),
  );
  if (active)
    throw new SprintError('SPRINT_ALREADY_ACTIVE', 'В проекте уже есть активный спринт', 409, {
      activeSprintId: taskIdOf(active),
    });
  const result = await call('tasks.task.start', { taskId: Number(sprintId) }, true);
  if (result === false)
    throw new SprintError('SPRINT_START_FAILED', 'Не удалось запустить спринт', 502);
  await saveMirror(memberId, sprintId, { ...task, status: '3' }, tags);
  return { sprintId, status: 'active' as const };
}

export async function moveTask(
  call: Call,
  memberId: string,
  projectId: string,
  taskId: string,
  target: string,
) {
  const { task, tags } = await readTask(call, taskId);
  if (isSprintService(tags))
    throw new SprintError('NOT_REGULAR_TASK', 'Служебную задачу спринта нельзя переносить', 400);
  if (taskProjectId(task) !== projectId)
    throw new SprintError('WRONG_PROJECT', 'Задача относится к другому проекту', 409);
  const currentSprintId = sprintIdFromTags(tags);
  if (target !== 'backlog' && !validId(target))
    throw new SprintError('BAD_SPRINT', 'Некорректный спринт назначения');
  let targetName = 'Бэклог';
  if (target !== 'backlog') {
    const targetRead = await readTask(call, target);
    if (!isSprintService(targetRead.tags))
      throw new SprintError('NOT_SPRINT', 'Задача назначения не является спринтом', 400);
    if (taskProjectId(targetRead.task) !== projectId)
      throw new SprintError('WRONG_PROJECT', 'Спринт назначения относится к другому проекту', 409);
    if (taskStatus(targetRead.task) === '5')
      throw new SprintError(
        'SPRINT_COMPLETED',
        'Нельзя переносить задачи в завершённый спринт',
        409,
      );
    targetName = taskTitle(targetRead.task) || `Спринт ${target}`;
  }
  if (currentSprintId === target)
    return { taskId, sprintId: currentSprintId, historySaved: true, moved: false };

  let sourceName = 'Бэклог';
  if (currentSprintId) {
    try {
      sourceName =
        taskTitle((await readTask(call, currentSprintId)).task) || `Спринт ${currentSprintId}`;
    } catch {
      // Имя для истории не должно блокировать сам перенос.
    }
  }
  const nextTags = withSprintTag(tags, target === 'backlog' ? null : target);
  const result = await call(
    'tasks.task.update',
    { taskId: Number(taskId), fields: { TAGS: nextTags } },
    true,
    true,
  );
  if (result === false)
    throw new SprintError('TAG_UPDATE_FAILED', `Не удалось обновить теги задачи ${taskId}`, 502);
  await saveMirror(memberId, taskId, { ...task, status: taskStatus(task) }, nextTags);

  let historySaved = true;
  try {
    const sent = await call(
      'tasks.task.chat.message.send',
      { fields: { taskId: Number(taskId), text: `Перенос: ${sourceName} → ${targetName}` } },
      true,
      true,
      true,
    );
    if (sent === false || sent?.result === false) throw new Error('COMMENT_NOT_SENT');
  } catch (error) {
    historySaved = false;
    console.warn('[sprints] history comment failed', taskId, error);
  }
  return { taskId, sprintId: target === 'backlog' ? null : target, historySaved, moved: true };
}

export async function setSize(
  call: Call,
  memberId: string,
  projectId: string,
  taskId: string,
  size: SprintSize | '',
) {
  if (size !== '' && !isSprintSize(size))
    throw new SprintError('BAD_SIZE', 'Допустимы только XS, S, M и L');
  const { task, tags } = await readTask(call, taskId);
  if (isSprintService(tags))
    throw new SprintError('NOT_REGULAR_TASK', 'У служебной задачи спринта нет размера', 400);
  if (taskProjectId(task) !== projectId)
    throw new SprintError('WRONG_PROJECT', 'Задача относится к другому проекту', 409);
  const nextTags = withSizeTag(tags, size || null);
  const result = await call(
    'tasks.task.update',
    { taskId: Number(taskId), fields: { TAGS: nextTags } },
    true,
    true,
  );
  if (result === false)
    throw new SprintError('TAG_UPDATE_FAILED', `Не удалось обновить теги задачи ${taskId}`, 502);
  await saveMirror(memberId, taskId, { ...task, status: taskStatus(task) }, nextTags);
  return { taskId, size: size || null };
}

export async function completeSprint(
  call: Call,
  memberId: string,
  projectId: string,
  sprintId: string,
  moves: SprintMove[],
) {
  const { task, tags } = await readTask(call, sprintId);
  if (!isSprintService(tags)) throw new SprintError('NOT_SPRINT', 'Это не задача спринта', 400);
  if (taskProjectId(task) !== projectId)
    throw new SprintError('WRONG_PROJECT', 'Спринт относится к другому проекту', 409);
  if (taskStatus(task) !== '3')
    throw new SprintError('SPRINT_NOT_ACTIVE', 'Завершить можно только активный спринт', 409);

  const projectTasks = await listProjectTasks(call, projectId);
  const unfinished = projectTasks.filter((item) => {
    const itemTags = bitrixTaskTags(item.tags ?? item.TAGS);
    return (
      taskIdOf(item) !== sprintId &&
      !isSprintService(itemTags) &&
      taskStatus(item) !== '5' &&
      sprintIdFromTags(itemTags) === sprintId
    );
  });
  const byTask = new Map<string, SprintMove>();
  for (const move of moves) {
    if (!validId(move.taskId) || byTask.has(move.taskId))
      throw new SprintError('BAD_MOVES', 'Некорректный список переносов');
    byTask.set(move.taskId, move);
  }
  const unfinishedIds = new Set(unfinished.map(taskIdOf));
  for (const taskId of unfinishedIds)
    if (!byTask.has(taskId))
      throw new SprintError(
        'UNFINISHED_TASKS_REQUIRED',
        'Для незавершённых задач нужен назначение',
        409,
        {
          taskIds: [...unfinishedIds],
        },
      );
  for (const move of moves) {
    if (!unfinishedIds.has(move.taskId) || move.to === sprintId)
      throw new SprintError('BAD_MOVES', 'Перенос не соответствует составу спринта');
  }

  let moved = 0;
  let historySaved = true;
  for (const taskId of unfinishedIds) {
    const move = byTask.get(taskId)!;
    try {
      const result = await moveTask(call, memberId, projectId, taskId, move.to);
      moved += 1;
      historySaved = historySaved && result.historySaved;
    } catch (error) {
      if (error instanceof SprintError && error.portalCode === 'SPRINT_COMPLETED') throw error;
      throw new SprintError(
        'SPRINT_MOVE_FAILED',
        `Не удалось перенести задачу ${taskId}: ${error instanceof Error ? error.message : String(error)}`,
        409,
        { sprintId, moved, failedTaskId: taskId },
      );
    }
  }

  try {
    const result = await call('tasks.task.complete', { taskId: Number(sprintId) }, true);
    if (result === false)
      throw new SprintError('SPRINT_COMPLETE_FAILED', 'Не удалось завершить спринт', 502);
  } catch (error) {
    if (error instanceof SprintError) throw error;
    throw new SprintError(
      'SPRINT_COMPLETE_FAILED',
      `Задачи перенесены (${moved}), но спринт не завершён: ${error instanceof Error ? error.message : String(error)}`,
      502,
      { sprintId, moved },
    );
  }
  await saveMirror(memberId, sprintId, { ...task, status: '5' }, tags);
  return { sprintId, status: 'completed' as const, moved, historySaved };
}
