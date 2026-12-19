// Недельные спринты поверх обычных задач и тегов Bitrix24. Своей сущности и
// нативного скрама нет: сервисная задача хранит спринт, теги задач хранят состав.
import { getDb } from './mongo';
import { invalidateByPrefix } from './server-cache';
import { invalidateTaskMirrorVersion, taskMirrorStages } from './task-mirror-query';
import { bitrixTaskTags, tagKey } from './task-tags';
import {
  compareSprintTasks,
  hoursOfSize,
  SIZE_HOURS,
  SPRINT_GROUP_KEYWORD,
  SPRINT_SERVICE_TAG,
  isSprintService,
  isSprintServiceGroup,
  isTaskSize,
  nextSprintDates,
  sizeFromTags,
  prioFromTags,
  kindFromTags,
  isTaskPrio,
  isTaskKind,
  withPrioTag,
  withKindTag,
  sprintIdFromTags,
  sprintStats,
  withSizeTag,
  withSprintTag,
  type Sprint,
  type SprintBoard,
  type SprintOption,
  type TaskSize,
  type TaskPrio,
  type TaskKind,
  type SprintTask,
  type SizeHours,
} from './sprint-shared';
import { sizeHoursSettings } from './size-settings';
import {
  backfillSprintTasks,
  freezeSprintHours,
  frozenSprintHistory,
  markSprintTasksCarried,
  sprintHistoryTask,
} from './sprint-history';
import { saveSprintResult, sprintResults } from './sprint-results';
import {
  claimSprintCreate,
  completeSprintCreate,
  releaseSprintCreate,
  SprintCreatePendingError,
  type SprintCreateResult,
} from './sprint-create-request';
import { accessibleSprintTaskIds } from './sprint-acl';
import { withSprintLock, withTaskTagLock } from './sprint-lock';
import { hasDiscoveryStatusTag } from './discovery-shared';
import { hasRndTag } from './workflow-shared';
import { isServiceTask } from './service-tasks';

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
  requestId?: string;
  /** Хвосты предыдущей недели, которые сразу едут в создаваемую. */
  carryTaskIds?: string[];
  /** Неделя, в снимке которой надо отметить перенос. */
  carryFromSprintId?: string;
};

export type UpdateSprintInput = CreateSprintInput;

export type SprintMirrorRow = {
  taskId: string;
  title: string;
  description: string;
  rawStatus: string;
  responsibleId: string;
  responsibleName: string;
  creatorId?: string;
  creatorName?: string;
  accompliceIds?: string[];
  auditorIds?: string[];
  createdAt?: unknown;
  changedAt?: unknown;
  actual?: number;
  deadline: unknown;
  estimate: number;
  stageId: string;
  priorityValue: unknown;
  planStart: unknown;
  planEnd: unknown;
  bitrixTags: string[];
  groupId: string;
  groupName: string;
  isSprintTask?: boolean;
  isServiceTask?: boolean;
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

// Полный снимок нужен остальным спискам: урезанное холодное зеркало ломало
// сортировку по датам и фильтры до следующего фонового синка.
const SPRINT_MIRROR_SELECT = { select: ['*', 'TAGS'] };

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
// Неделю меняет только администратор. Ответственный отвечает за работу, но не за
// жизненный цикл общего плана команды.
function assertSprintAdmin(admin: boolean) {
  if (admin) return;
  throw new SprintError('SPRINT_FORBIDDEN', 'Управлять неделей может только администратор', 403);
}
const taskTitle = (task: Record<string, any>) => field(task, 'title', 'TITLE');
const tagObject = (tags: string[]) => Object.fromEntries(tags.map((title, i) => [i, { title }]));

async function responsibleMirrorFields(
  call: Call,
  task: Record<string, any>,
  responsibleId: string,
) {
  const current = task?.responsible;
  const currentPerson = current && !Array.isArray(current) ? current : null;
  const currentId = personId(
    field(currentPerson || {}, 'id', 'ID') || field(task, 'responsibleId', 'RESPONSIBLE_ID'),
  );
  const same = Boolean(responsibleId) && currentId === responsibleId;
  let responsibleName = same
    ? field(currentPerson || {}, 'name', 'NAME') ||
      field(task, 'responsibleName', 'RESPONSIBLE_NAME')
    : '';
  if (responsibleId && !same) {
    try {
      const result = await call('user.get', { 'filter[ID]': responsibleId }, false);
      const users = Array.isArray(result) ? result : [];
      const user =
        users.find((item: Record<string, any>) => field(item, 'ID', 'id') === responsibleId) ||
        (users.length === 1 ? users[0] : null);
      responsibleName = [
        field(user || {}, 'NAME', 'name'),
        field(user || {}, 'LAST_NAME', 'lastName'),
      ]
        .filter(Boolean)
        .join(' ');
    } catch (error) {
      // Задача уже обновлена: сбой справочника не должен провоцировать повтор мутации.
      console.warn('[sprints] responsible lookup failed', responsibleId, error);
    }
  }
  return {
    responsibleId,
    responsibleName,
    responsible:
      same && currentPerson
        ? { ...currentPerson, id: responsibleId, name: responsibleName }
        : { id: responsibleId, name: responsibleName },
  };
}

function sprintStatus(status: string): Sprint['status'] {
  if (status === '5') return 'completed';
  if (status === '3') return 'active';
  return 'planned';
}

function toSprintTask(row: SprintMirrorRow, hours: SizeHours = SIZE_HOURS): SprintTask {
  const tags = Array.isArray(row.bitrixTags) ? row.bitrixTags : [];
  const size = sizeFromTags(tags);
  const responsibleId = personId(row.responsibleId);
  return {
    id: String(row.taskId),
    title: String(row.title || ''),
    description: String(row.description || ''),
    status: String(row.rawStatus || '1'),
    done: row.rawStatus === '5',
    responsibleId,
    responsibleName: responsibleId ? String(row.responsibleName || '') : '',
    creatorId: personId(row.creatorId),
    creatorName: String(row.creatorName || ''),
    accompliceIds: (row.accompliceIds || []).map(String),
    auditorIds: (row.auditorIds || []).map(String),
    tags,
    createdDate: row.createdAt ? String(row.createdAt) : '',
    updatedDate: row.changedAt ? String(row.changedAt) : '',
    actualTime: round((Number(row.actual) || 0) / 3600),
    deadline: row.deadline ? String(row.deadline) : null,
    estimateHours: round((Number(row.estimate) || 0) / 3600),
    size,
    sizeHours: hoursOfSize(size, hours),
    prio: prioFromTags(tags),
    kind: kindFromTags(tags),
    sprintId: sprintIdFromTags(tags),
    stageId: String(row.stageId || '0'),
    priority: String(row.priorityValue || '1'),
    projectId: String(row.groupId || '0'),
    projectName: String(row.groupName || ''),
  };
}

export function buildSprintBoard(
  projectId: string,
  rows: SprintMirrorRow[],
  scope: SprintBoard['scope'] = 'project',
  hours: SizeHours = SIZE_HOURS,
  frozen: Map<string, SizeHours> = new Map(),
): SprintBoard {
  const serviceRows = rows.filter(
    (row) =>
      (row.isSprintTask || isSprintService(row.bitrixTags || [])) &&
      (scope === 'global' ? String(row.groupId) === projectId : true),
  );
  const regularRows = rows.filter(
    (row) =>
      !(row.isServiceTask || row.isSprintTask || isSprintService(row.bitrixTags || [])) &&
      (scope === 'project' || String(row.groupId) !== projectId),
  );
  const visibleRegular = regularRows.filter(
    (row) =>
      row.rawStatus !== '5' ||
      row.hasSprintTag ||
      (row.bitrixTags || []).some(
        (tag) => !tag.startsWith('#') && tag.toLowerCase().startsWith('sprint:'),
      ),
  );
  // Завершённые спринты считаются по карте, замороженной при завершении: иначе
  // правка часов в настройках переписывала бы уже прожитые недели.
  const tasks = visibleRegular.map((row) => {
    const tags = Array.isArray(row.bitrixTags) ? row.bitrixTags : [];
    const sprintId = sprintIdFromTags(tags);
    return toSprintTask(row, (sprintId && frozen.get(sprintId)) || hours);
  });
  const bySprint = new Map<string, SprintTask[]>();
  for (const task of tasks) {
    if (!task.sprintId || hasDiscoveryStatusTag(task.tags || []) || hasRndTag(task.tags || []))
      continue;
    const list = bySprint.get(task.sprintId) || [];
    list.push(task);
    bySprint.set(task.sprintId, list);
  }

  const sprints: Sprint[] = serviceRows.map((row) => {
    const sprintTasks = (bySprint.get(String(row.taskId)) || []).sort(compareSprintTasks);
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
  // Порядок совпадает с сортировкой бэклога по умолчанию: страница, отданная HTML-ом,
  // это первые задачи списка, а не случайные строки зеркала.
  const backlog = tasks
    .filter(
      (task) =>
        !task.done &&
        (!task.sprintId || !knownSprints.has(task.sprintId)) &&
        !(hasDiscoveryStatusTag(task.tags || []) || hasRndTag(task.tags || [])),
    )
    .sort(compareSprintTasks);
  return {
    scope,
    projectId,
    sprints,
    backlog,
    backlogStats: sprintStats(backlog),
    sizeHours: hours,
  };
}

export type SprintOverload = {
  sprintId: string;
  sprintName: string;
  ownerId: string;
  ownerName: string;
  personId: string;
  personName: string;
  hours: number;
};

/**
 * Кто сейчас перегружен в незавершённых спринтах. Считает по зеркалу целиком, без группы
 * и пользователя: событие портала знает только портал. Часы те же, что в ёмкости на экране.
 */
export function sprintOverloads(
  rows: SprintMirrorRow[],
  hours: SizeHours = SIZE_HOURS,
): SprintOverload[] {
  const isService = (row: SprintMirrorRow) =>
    row.isSprintTask || isSprintService(row.bitrixTags || []);
  const bySprint = new Map<string, SprintTask[]>();
  for (const row of rows) {
    if (
      isService(row) ||
      isServiceTask(row.bitrixTags || []) ||
      hasDiscoveryStatusTag(row.bitrixTags || []) ||
      hasRndTag(row.bitrixTags || [])
    )
      continue;
    const task = toSprintTask(row, hours);
    if (!task.sprintId) continue;
    bySprint.set(task.sprintId, [...(bySprint.get(task.sprintId) || []), task]);
  }
  return rows.filter(isService).flatMap((row) => {
    if (sprintStatus(String(row.rawStatus || '1')) === 'completed') return [];
    const sprintId = String(row.taskId);
    return sprintStats(bySprint.get(sprintId) || [])
      .people.filter((person) => person.overloaded && person.id !== 'unassigned')
      .map((person) => ({
        sprintId,
        sprintName: String(row.title || ''),
        ownerId: personId(row.responsibleId),
        ownerName: String(row.responsibleName || ''),
        personId: person.id,
        personName: person.name,
        hours: person.hours,
      }));
  });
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

const globalGroups = new Map<string, { id: string; expires: number; users: Set<string> }>();
const resolvingGroups = new Map<string, Promise<string>>();

async function resolveGlobalSprintGroup(call: Call) {
  const groups = await call('sonet_group.get', {}, false);
  const existing = (Array.isArray(groups) ? groups : []).find(isSprintServiceGroup);
  let id = existing ? field(existing, 'ID', 'id') : '';
  if (!id) {
    const created = await call(
      'sonet_group.create',
      {
        NAME: 'BitrixFlow: Спринты',
        PROJECT: 'Y',
        OPENED: 'Y',
        VISIBLE: 'Y',
        KEYWORDS: SPRINT_GROUP_KEYWORD,
      },
      true,
      true,
    );
    id = /^[1-9]\d{0,11}$/.test(String(created ?? ''))
      ? String(created)
      : field(created || {}, 'ID', 'id');
    if (!validId(id))
      throw new SprintError('SPRINT_GROUP_NOT_CREATED', 'Не удалось создать группу спринтов', 502);
  }
  return id;
}

export async function ensureGlobalSprintGroup(
  call: Call,
  userId: string,
  memberId = userId,
): Promise<string> {
  if (!validId(userId)) throw new SprintError('BAD_USER', 'Некорректный пользователь');
  const cached = globalGroups.get(memberId);
  if (cached && cached.expires > Date.now() && cached.users.has(userId)) return cached.id;
  let id: string;
  if (cached && cached.expires > Date.now()) id = cached.id;
  else {
    // Группа общая для установки: два человека не должны создать две группы параллельно.
    let resolving = resolvingGroups.get(memberId);
    if (!resolving) {
      resolving = resolveGlobalSprintGroup(call).finally(() => resolvingGroups.delete(memberId));
      resolvingGroups.set(memberId, resolving);
    }
    id = await resolving;
  }
  let isMember = false;
  try {
    const members = await call('sonet_group.user.get', { ID: id }, false);
    isMember = (Array.isArray(members) ? members : []).some(
      (member) => field(member, 'USER_ID', 'userId') === userId,
    );
  } catch (error) {
    // Публичную группу видно до вступления, а состав могут не отдавать неучастнику.
    console.warn('[sprints] group membership lookup failed', id, error);
  }
  if (!isMember) {
    const added = await call(
      'sonet_group.user.add',
      { GROUP_ID: id, USER_ID: userId, ROLE: 'USER' },
      true,
      true,
    );
    isMember = added !== false;
  }
  const current = globalGroups.get(memberId);
  globalGroups.set(memberId, {
    id,
    expires: Date.now() + 5 * 60_000,
    users: new Set([...(current?.id === id ? current.users : []), ...(isMember ? [userId] : [])]),
  });
  return id;
}

async function projectRows(
  memberId: string,
  projectId: string,
  globalGroupId?: string,
  // Общая доска читает зеркало без группового фильтра параллельно с
  // поиском служебной группы в портале: buildSprintBoard сам отсекает
  // обычные задачи служебной группы по её id, который к сборке уже известен.
  allProjects = false,
): Promise<SprintMirrorRow[]> {
  const { db, stages } = await taskMirrorStages(memberId, { includeService: true });
  const match = allProjects
    ? {
        $or: [{ rawStatus: { $ne: '5' } }, { hasSprintTag: true }, { isSprintTask: true }],
      }
    : globalGroupId
      ? {
          $and: [
            {
              $or: [{ rawStatus: { $ne: '5' } }, { hasSprintTag: true }, { isSprintTask: true }],
            },
            // В служебной групте только задачи спринтов, обычные задачи туда не входят.
            { $or: [{ groupId: { $ne: globalGroupId } }, { isSprintTask: true }] },
          ],
        }
      : {
          groupId: projectId,
          $or: [{ rawStatus: { $ne: '5' } }, { hasSprintTag: true }, { isSprintTask: true }],
        };
  return db
    .collection('task_mirror')
    .aggregate([
      ...stages,
      {
        $match: match,
      },
      { $match: { $or: [{ isServiceTask: { $ne: true } }, { isSprintTask: true }] } },
      {
        $project: {
          _id: 0,
          taskId: 1,
          title: 1,
          description: 1,
          rawStatus: 1,
          responsibleId: 1,
          responsibleName: 1,
          creatorId: 1,
          creatorName: 1,
          accompliceIds: 1,
          auditorIds: 1,
          createdAt: 1,
          changedAt: 1,
          actual: 1,
          deadline: 1,
          estimate: 1,
          stageId: 1,
          priorityValue: 1,
          planStart: 1,
          planEnd: 1,
          bitrixTags: 1,
          groupId: 1,
          groupName: 1,
          isSprintTask: 1,
          isServiceTask: 1,
          hasSprintTag: 1,
        },
      },
    ])
    .toArray() as unknown as SprintMirrorRow[];
}

/** Все служебные задачи спринтов и задачи с тегом спринта портала, без привязки к группе. */
export async function sprintMirrorRows(memberId: string): Promise<SprintMirrorRow[]> {
  const { db, stages } = await taskMirrorStages(memberId, { includeService: true });
  return db
    .collection('task_mirror')
    .aggregate([
      ...stages,
      { $match: { $or: [{ isSprintTask: true }, { hasSprintTag: true }] } },
      {
        $project: {
          _id: 0,
          taskId: 1,
          title: 1,
          rawStatus: 1,
          responsibleId: 1,
          responsibleName: 1,
          bitrixTags: 1,
          isSprintTask: 1,
          isServiceTask: 1,
          hasSprintTag: 1,
        },
      },
    ])
    .toArray() as unknown as SprintMirrorRow[];
}

async function fetchProjectMirror(call: Call, memberId: string, projectId?: string) {
  const tasks: Record<string, any>[] = [];
  const visited = new Set<number>();
  for (let start = 0; !visited.has(start);) {
    visited.add(start);
    const result = await call(
      'tasks.task.list',
      {
        ...(projectId ? { filter: { GROUP_ID: projectId } } : {}),
        ...SPRINT_MIRROR_SELECT,
        start,
      },
      false,
      true,
    );
    const page = (Array.isArray(result) ? result : result?.tasks || []) as Record<string, any>[];
    tasks.push(...page.filter(Boolean));
    if (result?.next !== undefined && result?.next !== null) {
      const next = Number(result.next);
      if (!Number.isInteger(next) || next <= start) break;
      start = next;
    } else if (page.length < 50) break;
    else start += 50;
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
  invalidateTaskMirrorVersion(memberId, true);
  const { transitionDiscoveryBackfill } = await import('./task-mirror');
  await transitionDiscoveryBackfill(memberId, tasks);
}

// Окну задачи нужен только выбор недели. Доска здесь не годится: она перебирает зеркало
// всех задач и права в портале. Проверка доступа к задачам тоже не нужна: группа
// спринтов открытая, и ensureGlobalSprintGroup добавляет в неё человека.
export async function listSprintOptions(
  call: Call,
  memberId: string,
  userId = memberId,
): Promise<SprintOption[]> {
  const groupId = await ensureGlobalSprintGroup(call, userId, memberId);
  const { db, stages } = await taskMirrorStages(memberId, { includeService: true });
  const rows = (await db
    .collection('task_mirror')
    .aggregate([
      ...stages,
      { $match: { isSprintTask: true, groupId } },
      { $project: { _id: 0, taskId: 1, title: 1, rawStatus: 1, planStart: 1 } },
    ])
    .toArray()) as unknown as Pick<
    SprintMirrorRow,
    'taskId' | 'title' | 'rawStatus' | 'planStart'
  >[];
  const statusOrder = { active: 0, planned: 1, completed: 2 };
  return rows
    .map((row) => ({
      id: String(row.taskId),
      name: String(row.title || ''),
      status: sprintStatus(String(row.rawStatus || '1')),
      start: row.planStart ? String(row.planStart) : '',
    }))
    .sort(
      (a, b) =>
        statusOrder[a.status] - statusOrder[b.status] ||
        a.start.localeCompare(b.start) ||
        a.id.localeCompare(b.id, undefined, { numeric: true }),
    )
    .map(({ id, name, status }) => ({ id, name, status }));
}

export async function loadSprintBoard(
  call: Call,
  memberId: string,
  projectId: string,
  userId = memberId,
  admin = false,
): Promise<SprintBoard> {
  const global = !projectId;
  let boardProjectId = projectId;
  let rows: SprintMirrorRow[];
  if (global) {
    // Группа спринтов и строки зеркала независимы: раньше запросы шли один
    // после другого, хотя строки для общей доски групповой фильтр не нужен.
    const [globalGroupId, firstRows] = await Promise.all([
      ensureGlobalSprintGroup(call, userId, memberId),
      projectRows(memberId, '', undefined, true),
    ]);
    boardProjectId = globalGroupId;
    rows = firstRows;
  } else {
    await assertProject(call, projectId);
    rows = await projectRows(memberId, boardProjectId);
  }
  // Прямой заход в раздел спринтов не открывает /api/tasks/all, поэтому пустое
  // зеркало подгружаем сами тем же пользовательским токеном до ответа.
  if (!rows.length) {
    await fetchProjectMirror(call, memberId, global ? undefined : projectId);
    rows = global
      ? await projectRows(memberId, boardProjectId, boardProjectId)
      : await projectRows(memberId, boardProjectId);
  }
  if (global) {
    const accessible = await accessibleSprintTaskIds(
      call,
      memberId,
      userId,
      rows.map((row) => String(row.taskId)),
    );
    rows = rows.filter((row) => accessible.has(String(row.taskId)));
  }
  const hours = await sizeHoursSettings();
  const completedIds = rows
    .filter(
      (row) =>
        (row.isSprintTask || isSprintService(row.bitrixTags || [])) &&
        sprintStatus(String(row.rawStatus || '1')) === 'completed',
    )
    .map((row) => String(row.taskId));
  const history = await frozenSprintHistory(memberId, completedIds);
  const frozen = new Map([...history].map(([id, entry]) => [id, entry.sizeHours]));
  const built = buildSprintBoard(
    boardProjectId,
    rows,
    global ? 'global' : 'project',
    hours,
    frozen,
  );
  const rowsById = new Map(rows.map((row) => [String(row.taskId), row]));
  const snapshots = new Map(built.sprints.map((sprint) => [sprint.id, sprint.tasks]));
  for (const sprint of built.sprints) {
    const entry = history.get(sprint.id);
    // Неделю могли закрыть в самом Битриксе: тогда при первом показе замерзли
    // только часы, а состав остался пустым. Дописать его надо до переноса хвостов.
    if (entry && !entry.tasks)
      await backfillSprintTasks(
        memberId,
        sprint.id,
        entry.sizeHours,
        snapshots.get(sprint.id) || [],
      );
    const snapshot = entry?.tasks;
    if (!snapshot) continue;
    const frozenHours = history.get(sprint.id)!.sizeHours;
    sprint.tasks = snapshot.flatMap((item) => {
      const row = rowsById.get(item.id);
      if (!row) return [];
      const task = toSprintTask(row, frozenHours);
      return [
        {
          ...task,
          id: item.id,
          done: item.done,
          status: item.done ? '5' : task.status,
          size: item.size,
          sizeHours: item.sizeHours,
          sprintId: sprint.id,
          carriedTo: item.carriedTo,
          currentDone: String(row.rawStatus || '') === '5',
        },
      ];
    });
    sprint.stats = sprintStats(sprint.tasks);
  }
  const results = await sprintResults(
    memberId,
    built.sprints.map((sprint) => sprint.id),
  );
  const board = {
    ...built,
    sprints: built.sprints.map((sprint) => ({
      ...sprint,
      canManage: admin,
      result: results.get(sprint.id) || '',
    })),
    sizeHours: hours,
    canCreateForOthers: admin,
  };
  // Старые завершённые спринты замораживаем при первом показе: их цифры больше не
  // поедут от правки настроек. Сегодняшние настройки и есть то, что видели.
  const missing = completedIds.filter((id) => !history.has(id));
  if (missing.length)
    await Promise.all(
      missing.map((id) => freezeSprintHours(memberId, id, hours, snapshots.get(id) || [])),
    );
  return board;
}

// «Мой спринт» на главной задач нужен только активной неделей и своими задачами.
// Полный бэклог туда не отправляем: 480 КБ на небольшой виджет дорого стоят телефону.
export async function loadMySprint(
  call: Call,
  memberId: string,
  userId = memberId,
  admin = false,
): Promise<{ sprint: Sprint | null }> {
  const groupId = await ensureGlobalSprintGroup(call, userId, memberId);
  let rows = await projectRows(memberId, groupId, groupId);
  if (!rows.length) {
    await fetchProjectMirror(call, memberId);
    rows = await projectRows(memberId, groupId, groupId);
  }
  // ACL проверяем только по кандидатам виджета: сами недели и задачи
  // текущего человека в них. Полный список строк зеркала порталу не нужен.
  const isActiveService = (row: SprintMirrorRow) =>
    (row.isSprintTask || isSprintService(row.bitrixTags || [])) &&
    sprintStatus(String(row.rawStatus || '1')) === 'active';
  const activeIds = new Set(rows.filter(isActiveService).map((row) => String(row.taskId)));
  if (!activeIds.size) return { sprint: null };
  const isMineInActive = (row: SprintMirrorRow) =>
    !(row.isSprintTask || isSprintService(row.bitrixTags || [])) &&
    !(hasDiscoveryStatusTag(row.bitrixTags || []) || hasRndTag(row.bitrixTags || [])) &&
    activeIds.has(sprintIdFromTags(row.bitrixTags || []) || '') &&
    personId(row.responsibleId) === userId;
  const accessible = await accessibleSprintTaskIds(call, memberId, userId, [
    ...activeIds,
    ...rows.filter(isMineInActive).map((row) => String(row.taskId)),
  ]);
  rows = rows.filter(
    (row) => accessible.has(String(row.taskId)) && (isActiveService(row) || isMineInActive(row)),
  );
  // Если активных недель две, берём ту же, что экран спринтов: раньше начатую.
  const active = rows
    .filter(isActiveService)
    .sort(
      (a, b) =>
        String(a.planStart || '').localeCompare(String(b.planStart || '')) ||
        String(a.taskId).localeCompare(String(b.taskId), undefined, { numeric: true }),
    )[0];
  if (!active) return { sprint: null };
  const id = String(active.taskId);
  const hours = await sizeHoursSettings();
  const tasks = rows
    .filter((row) => isMineInActive(row) && sprintIdFromTags(row.bitrixTags || []) === id)
    .map((row) => toSprintTask(row, hours))
    .sort(compareSprintTasks);
  if (!tasks.length) return { sprint: null };
  return {
    sprint: {
      id,
      name: String(active.title || ''),
      goal: String(active.description || ''),
      status: 'active',
      dateStart: active.planStart ? String(active.planStart) : null,
      dateEnd: active.planEnd ? String(active.planEnd) : null,
      ownerId: personId(active.responsibleId),
      ownerName: String(active.responsibleName || ''),
      tasks,
      stats: sprintStats(tasks),
      canManage: admin,
    },
  };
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

export async function assertSprintServiceUpdateAllowed(
  call: SprintReadCall,
  taskId: string,
  admin: boolean,
) {
  const { tags } = await readTask(call, taskId);
  if (isSprintService(tags) && !admin)
    throw new SprintError(
      'SERVICE_TASK_UPDATE_FORBIDDEN',
      'Служебную задачу спринта может менять только администратор',
      403,
      { taskId },
    );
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
  // Тот же инвариант, что у setSize: размер можно поставить и общим редактором тегов.
  if (sizeFromTags(nextTags) === 'XL' && sprintMembership(nextTags).length)
    throw new SprintError(
      'XL_IN_SPRINT',
      'XL нельзя поставить задаче из спринта: верните её в бэклог и разбейте',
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

async function listProjectTasks(call: Call, projectId?: string, status?: string) {
  const tasks: Record<string, any>[] = [];
  const visited = new Set<number>();
  for (let start = 0; !visited.has(start);) {
    visited.add(start);
    const result = await call(
      'tasks.task.list',
      {
        ...(projectId ? { 'filter[GROUP_ID]': projectId } : {}),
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
    if (result?.next !== undefined && result?.next !== null) {
      const next = Number(result.next);
      if (!Number.isInteger(next) || next <= start) break;
      start = next;
    } else if (page.length < 50) break;
    else start += 50;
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
  invalidateTaskMirrorVersion(memberId, true);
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

async function sprintProject(call: Call, memberId: string, userId: string, projectId: string) {
  return projectId
    ? { projectId, global: false }
    : { projectId: await ensureGlobalSprintGroup(call, userId, memberId), global: true };
}

export async function createSprint(
  call: Call,
  memberId: string,
  projectId: string,
  input: CreateSprintInput,
  userId = memberId,
  admin = false,
) {
  assertSprintAdmin(admin);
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
  const target = await sprintProject(call, memberId, userId, projectId);
  let saved: SprintCreateResult | null;
  try {
    saved = await claimSprintCreate(memberId, input.requestId);
  } catch (error) {
    if (error instanceof SprintCreatePendingError)
      throw new SprintError(
        'SPRINT_CREATE_PENDING',
        'Создание недели ещё не подтверждено. Перечитайте доску и повторите тот же запрос.',
        409,
      );
    throw error;
  }
  if (saved) return saved;
  let portalStarted = false;
  try {
    const board = await loadSprintBoard(call, memberId, projectId, userId);
    const dates =
      hasStart && hasEnd
        ? { dateStart: input.dateStart!, dateEnd: input.dateEnd! }
        : nextSprintDates(board.sprints);
    const title = name || `Спринт ${board.sprints.length + 1}`;
    portalStarted = true;
    const result = await call(
      'tasks.task.add',
      {
        fields: {
          TITLE: title,
          DESCRIPTION: goal,
          GROUP_ID: Number(target.projectId),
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
    if (!sprintId)
      throw new SprintError('SPRINT_NOT_CREATED', 'Bitrix24 не вернул id спринта', 502);
    // Хвосты прошлой недели едут сразу в созданную. Каждый перенос это отдельная
    // мутация портала, поэтому сбой одного не отменяет создание и не мешает rest.
    const carryIds = [...new Set((input.carryTaskIds || []).map(String))]
      .filter(validId)
      .slice(0, 200);
    const carried: string[] = [];
    const carryFailed: string[] = [];
    for (const taskId of carryIds) {
      try {
        const moved = await moveTask(call, memberId, projectId, taskId, sprintId, userId);
        if (moved?.moved) carried.push(taskId);
      } catch (error) {
        carryFailed.push(taskId);
        console.warn('[sprints] carry task failed', taskId, error);
      }
    }
    if (carried.length && validId(input.carryFromSprintId)) {
      try {
        await markSprintTasksCarried(memberId, input.carryFromSprintId!, carried, sprintId);
      } catch (error) {
        console.warn('[sprints] carry marker failed', input.carryFromSprintId, error);
      }
    }
    const response: SprintCreateResult = {
      sprintId,
      name: title,
      goal,
      status: 'planned',
      dateStart: dates.dateStart,
      dateEnd: dates.dateEnd,
      carried,
      carryFailed,
    };
    await completeSprintCreate(memberId, input.requestId, response);
    await saveMirror(
      memberId,
      sprintId,
      {
        ...(created && typeof created === 'object' ? created : {}),
        id: sprintId,
        title,
        description: goal,
        groupId: target.projectId,
        ...(target.global ? { group: { id: target.projectId, name: 'BitrixFlow: Спринты' } } : {}),
        responsibleId: input.responsibleId,
        status: field(created || {}, 'status', 'STATUS') || '1',
        priority: field(created || {}, 'priority', 'PRIORITY') || '1',
        startDatePlan: dates.dateStart,
        endDatePlan: dates.dateEnd,
      },
      [SPRINT_SERVICE_TAG],
    );
    await markProjectSummaryStale(memberId);
    return response;
  } catch (error) {
    if (!portalStarted) await releaseSprintCreate(memberId, input.requestId);
    throw error;
  }
}

export async function updateSprint(
  call: Call,
  memberId: string,
  projectId: string,
  sprintId: string,
  input: UpdateSprintInput,
  userId = memberId,
  admin = false,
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
  if (!name) throw new SprintError('BAD_NAME', 'Введите название спринта');
  if (name.length > 255) throw new SprintError('BAD_NAME', 'Название длиннее 255 символов');
  const goal = (input.goal || '').trim();
  const target = await sprintProject(call, memberId, userId, projectId);
  const { task, tags } = await readTask(call, sprintId);
  if (!isSprintService(tags)) throw new SprintError('NOT_SPRINT', 'Это не задача спринта', 400);
  if (taskProjectId(task) !== target.projectId)
    throw new SprintError('WRONG_PROJECT', 'Спринт относится к другому проекту', 409);
  assertSprintAdmin(admin);
  const status = taskStatus(task);
  if (status === '5') throw new SprintError('SPRINT_COMPLETED', 'Спринт уже завершён', 409);
  const dateStart = hasStart ? input.dateStart! : field(task, 'startDatePlan', 'START_DATE_PLAN');
  const dateEnd = hasStart ? input.dateEnd! : field(task, 'endDatePlan', 'END_DATE_PLAN');
  const result = await call(
    'tasks.task.update',
    {
      taskId: Number(sprintId),
      fields: {
        TITLE: name,
        DESCRIPTION: goal,
        RESPONSIBLE_ID: Number(input.responsibleId),
        START_DATE_PLAN: dateStart,
        END_DATE_PLAN: dateEnd,
      },
    },
    true,
    true,
  );
  if (result === false)
    throw new SprintError('SPRINT_UPDATE_FAILED', 'Не удалось обновить спринт', 502);
  const responsible = await responsibleMirrorFields(call, task, input.responsibleId);
  await saveMirror(
    memberId,
    sprintId,
    {
      ...task,
      ...responsible,
      id: sprintId,
      title: name,
      description: goal,
      status,
      startDatePlan: dateStart,
      endDatePlan: dateEnd,
    },
    tags,
  );
  return {
    sprintId,
    name,
    goal,
    status: sprintStatus(status),
    responsibleId: input.responsibleId,
    dateStart: dateStart || null,
    dateEnd: dateEnd || null,
  };
}

async function startSprintUnlocked(
  call: Call,
  memberId: string,
  projectId: string,
  sprintId: string,
  userId = memberId,
  admin = false,
) {
  const target = await sprintProject(call, memberId, userId, projectId);
  const { task, tags } = await readTask(call, sprintId);
  if (!isSprintService(tags)) throw new SprintError('NOT_SPRINT', 'Это не задача спринта', 400);
  if (taskProjectId(task) !== target.projectId)
    throw new SprintError('WRONG_PROJECT', 'Спринт относится к другому проекту', 409);
  assertSprintAdmin(admin);
  const status = taskStatus(task);
  if (status === '5') throw new SprintError('SPRINT_COMPLETED', 'Спринт уже завершён', 409);
  if (status === '3') return { sprintId, status: 'active' as const, alreadyActive: true };
  // Команда одна и пул часов общий: два активных спринта означали бы двойные
  // обещания на неделю. Будущие недели планируются заранее и ждут своей очереди.
  const active = (await listProjectTasks(call, target.projectId, '3')).find(
    (item) =>
      taskIdOf(item) !== sprintId && isSprintService(bitrixTaskTags(item.tags ?? item.TAGS)),
  );
  if (active)
    throw new SprintError('SPRINT_ALREADY_ACTIVE', 'Уже есть активный спринт', 409, {
      activeSprintId: taskIdOf(active),
    });
  const result = await call('tasks.task.start', { taskId: Number(sprintId) }, true);
  if (result === false)
    throw new SprintError('SPRINT_START_FAILED', 'Не удалось запустить спринт', 502);
  await saveMirror(memberId, sprintId, { ...task, status: '3' }, tags);
  return { sprintId, status: 'active' as const };
}

export async function startSprint(
  call: Call,
  memberId: string,
  projectId: string,
  sprintId: string,
  userId = memberId,
  admin = false,
) {
  return withSprintLock(memberId, projectId, () =>
    startSprintUnlocked(call, memberId, projectId, sprintId, userId, admin),
  );
}

async function stopSprintUnlocked(
  call: Call,
  memberId: string,
  projectId: string,
  sprintId: string,
  userId = memberId,
  admin = false,
) {
  const target = await sprintProject(call, memberId, userId, projectId);
  const { task, tags } = await readTask(call, sprintId);
  if (!isSprintService(tags)) throw new SprintError('NOT_SPRINT', 'Это не задача спринта', 400);
  if (taskProjectId(task) !== target.projectId)
    throw new SprintError('WRONG_PROJECT', 'Спринт относится к другому проекту', 409);
  assertSprintAdmin(admin);
  const status = taskStatus(task);
  if (status === '5') throw new SprintError('SPRINT_COMPLETED', 'Спринт уже завершён', 409);
  if (status !== '3') return { sprintId, status: 'planned' as const, alreadyStopped: true };
  // Остановка это откат запуска: задачи остаются в спринте, он снова ждёт запуска.
  const result = await call('tasks.task.pause', { taskId: Number(sprintId) }, true);
  if (result === false)
    throw new SprintError('SPRINT_STOP_FAILED', 'Не удалось остановить спринт', 502);
  await saveMirror(memberId, sprintId, { ...task, status: '2' }, tags);
  return { sprintId, status: 'planned' as const };
}

export async function stopSprint(
  call: Call,
  memberId: string,
  projectId: string,
  sprintId: string,
  userId = memberId,
  admin = false,
) {
  return withSprintLock(memberId, projectId, () =>
    stopSprintUnlocked(call, memberId, projectId, sprintId, userId, admin),
  );
}

async function reopenSprintUnlocked(
  call: Call,
  memberId: string,
  projectId: string,
  sprintId: string,
  userId = memberId,
  admin = false,
) {
  const target = await sprintProject(call, memberId, userId, projectId);
  const { task, tags } = await readTask(call, sprintId);
  if (!isSprintService(tags)) throw new SprintError('NOT_SPRINT', 'Это не задача спринта', 400);
  if (taskProjectId(task) !== target.projectId)
    throw new SprintError('WRONG_PROJECT', 'Спринт относится к другому проекту', 409);
  assertSprintAdmin(admin);
  if (taskStatus(task) !== '5')
    throw new SprintError('SPRINT_NOT_COMPLETED', 'Спринт не завершён', 409);
  // Возврат восстанавливает исходный состав завершённой недели. Если задача удалена
  // или её уже нельзя вернуть, спринт всё равно открывается, а остаток виден в ответе.
  const result = await call('tasks.task.renew', { taskId: Number(sprintId) }, true);
  if (result === false)
    throw new SprintError('SPRINT_REOPEN_FAILED', 'Не удалось вернуть спринт', 502);
  await saveMirror(memberId, sprintId, { ...task, status: '2' }, tags);
  const history = await frozenSprintHistory(memberId, [sprintId]);
  const snapshot = history.get(sprintId)?.tasks || [];
  let restored = 0;
  const restoreFailed: string[] = [];
  for (const item of snapshot) {
    try {
      const current = await readTask(call, item.id);
      if (sprintIdFromTags(current.tags) === sprintId) continue;
      await moveTaskUnlocked(call, memberId, projectId, item.id, sprintId, userId);
      restored += 1;
    } catch (error) {
      console.warn('[sprints] reopen restore failed', item.id, error);
      restoreFailed.push(item.id);
    }
  }
  return { sprintId, status: 'planned' as const, restored, restoreFailed };
}

export async function reopenSprint(
  call: Call,
  memberId: string,
  projectId: string,
  sprintId: string,
  userId = memberId,
  admin = false,
) {
  return withSprintLock(memberId, projectId, () =>
    reopenSprintUnlocked(call, memberId, projectId, sprintId, userId, admin),
  );
}

async function moveTaskUnlocked(
  call: Call,
  memberId: string,
  projectId: string,
  taskId: string,
  target: string,
  userId = memberId,
  expectedSprintId?: string | null,
) {
  return withTaskTagLock(memberId, taskId, () =>
    moveTaskUnlockedInner(call, memberId, projectId, taskId, target, userId, expectedSprintId),
  );
}

async function moveTaskUnlockedInner(
  call: Call,
  memberId: string,
  projectId: string,
  taskId: string,
  target: string,
  userId = memberId,
  expectedSprintId?: string | null,
) {
  const { task, tags } = await readTask(call, taskId);
  if (isServiceTask(tags))
    throw new SprintError(
      'NOT_REGULAR_TASK',
      'Служебную задачу спринта или релиза нельзя переносить',
      400,
    );
  if (target !== 'backlog' && (hasDiscoveryStatusTag(tags) || hasRndTag(tags)))
    throw new SprintError(
      'DISCOVERY_IN_SPRINT',
      'Задача из Discovery сначала должна пройти DoR и перейти в Delivery Backlog',
      409,
    );
  if (target !== 'backlog' && sizeFromTags(tags) === 'XL')
    throw new SprintError(
      'XL_NOT_PLANNABLE',
      'XL в спринт не попадает: разбейте задачу или поставьте размер меньше',
      409,
    );
  const global = !projectId;
  const targetProjectId = global
    ? await ensureGlobalSprintGroup(call, userId, memberId)
    : projectId;
  if (global ? taskProjectId(task) === targetProjectId : taskProjectId(task) !== projectId)
    throw new SprintError('WRONG_PROJECT', 'Задача относится к другому проекту', 409);
  const currentSprintId = sprintIdFromTags(tags);
  if (expectedSprintId !== undefined && (currentSprintId || null) !== expectedSprintId)
    throw new SprintError(
      'SPRINT_MEMBERSHIP_CHANGED',
      'Состав спринта изменился, доска перечитана',
      409,
      { taskId, expectedSprintId, currentSprintId: currentSprintId || null },
    );
  if (target !== 'backlog' && !validId(target))
    throw new SprintError('BAD_SPRINT', 'Некорректный спринт назначения');
  let targetName = 'Бэклог';
  if (target !== 'backlog') {
    const targetRead = await readTask(call, target);
    if (!isSprintService(targetRead.tags))
      throw new SprintError('NOT_SPRINT', 'Задача назначения не является спринтом', 400);
    if (taskProjectId(targetRead.task) !== targetProjectId)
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
  let sourceCompleted = false;
  if (currentSprintId) {
    try {
      const source = await readTask(call, currentSprintId);
      sourceName = taskTitle(source.task) || `Спринт ${currentSprintId}`;
      sourceCompleted = taskStatus(source.task) === '5';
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
  // Задачу унесли из уже закрытой недели после факта: старая история должна
  // показать, что хвост больше не там, даже если это не диалог создания.
  if (sourceCompleted && currentSprintId) {
    try {
      await markSprintTasksCarried(
        memberId,
        currentSprintId,
        [taskId],
        target === 'backlog' ? 'backlog' : target,
      );
    } catch (error) {
      console.warn('[sprints] carry marker failed', currentSprintId, taskId, error);
    }
  }
  return { taskId, sprintId: target === 'backlog' ? null : target, historySaved, moved: true };
}

export async function moveTask(
  call: Call,
  memberId: string,
  projectId: string,
  taskId: string,
  target: string,
  userId = memberId,
) {
  return withSprintLock(memberId, projectId, () =>
    moveTaskUnlocked(call, memberId, projectId, taskId, target, userId),
  );
}

export async function setAssignee(
  call: Call,
  memberId: string,
  projectId: string,
  taskId: string,
  responsibleId: string,
) {
  if (responsibleId !== '' && !validId(responsibleId))
    throw new SprintError('BAD_RESPONSIBLE', 'Некорректный исполнитель');
  const { task, tags } = await readTask(call, taskId);
  if (isServiceTask(tags))
    throw new SprintError(
      'NOT_REGULAR_TASK',
      'У служебной задачи спринта или релиза нет исполнителя',
      400,
    );
  const global = !projectId;
  if (!global && taskProjectId(task) !== projectId)
    throw new SprintError('WRONG_PROJECT', 'Задача относится к другому проекту', 409);
  const result = await call(
    'tasks.task.update',
    {
      taskId: Number(taskId),
      fields: { RESPONSIBLE_ID: responsibleId ? Number(responsibleId) : 0 },
    },
    true,
    true,
  );
  if (result === false)
    throw new SprintError(
      'ASSIGNEE_UPDATE_FAILED',
      `Не удалось обновить исполнителя задачи ${taskId}`,
      502,
    );
  const responsible = await responsibleMirrorFields(call, task, responsibleId);
  await saveMirror(
    memberId,
    taskId,
    { ...task, ...responsible, id: taskId, status: taskStatus(task) },
    tags,
  );
  return { taskId, responsibleId };
}

export async function setDeadline(
  call: Call,
  memberId: string,
  projectId: string,
  taskId: string,
  day: string,
) {
  if (day !== '' && !/^\d{4}-\d{2}-\d{2}$/.test(day))
    throw new SprintError('BAD_DEADLINE', 'Некорректный срок');
  const { task, tags } = await readTask(call, taskId);
  if (isServiceTask(tags))
    throw new SprintError(
      'NOT_REGULAR_TASK',
      'У служебной задачи спринта или релиза нет срока',
      400,
    );
  if (projectId && taskProjectId(task) !== projectId)
    throw new SprintError('WRONG_PROJECT', 'Задача относится к другому проекту', 409);
  // Дату выбирают без времени: оставляем время, которое уже стояло у задачи, иначе конец
  // рабочего дня по Москве, чтобы срок не проваливался на вчера из-за часового пояса.
  const old = String(task.deadline || '');
  const time = /T(\d{2}:\d{2}:\d{2})/.exec(old)?.[1] || '19:00:00';
  const deadline = day ? `${day}T${time}+03:00` : '';
  const result = await call(
    'tasks.task.update',
    { taskId: Number(taskId), fields: { DEADLINE: deadline } },
    true,
    true,
  );
  if (result === false)
    throw new SprintError(
      'DEADLINE_UPDATE_FAILED',
      `Не удалось обновить срок задачи ${taskId}`,
      502,
    );
  await saveMirror(
    memberId,
    taskId,
    { ...task, id: taskId, deadline: deadline || null, status: taskStatus(task) },
    tags,
  );
  return { taskId, deadline: deadline || null };
}

export async function setMeta(
  call: Call,
  memberId: string,
  projectId: string,
  taskId: string,
  kind: 'prio' | 'type',
  value: string,
) {
  return withTaskTagLock(memberId, taskId, () =>
    setMetaInner(call, memberId, projectId, taskId, kind, value),
  );
}

async function setMetaInner(
  call: Call,
  memberId: string,
  projectId: string,
  taskId: string,
  kind: 'prio' | 'type',
  value: string,
) {
  const valid = kind === 'prio' ? isTaskPrio(value) : isTaskKind(value);
  if (value !== '' && !valid) throw new SprintError('BAD_META', 'Недопустимое значение');
  const { task, tags } = await readTask(call, taskId);
  if (isServiceTask(tags))
    throw new SprintError(
      'NOT_REGULAR_TASK',
      'У служебной задачи спринта или релиза нет такого поля',
      400,
    );
  if (projectId && taskProjectId(task) !== projectId)
    throw new SprintError('WRONG_PROJECT', 'Задача относится к другому проекту', 409);
  const nextTags =
    kind === 'prio'
      ? withPrioTag(tags, (value || null) as TaskPrio | null)
      : withKindTag(tags, (value || null) as TaskKind | null);
  const result = await call(
    'tasks.task.update',
    { taskId: Number(taskId), fields: { TAGS: nextTags } },
    true,
    true,
  );
  if (result === false)
    throw new SprintError('TAG_UPDATE_FAILED', `Не удалось обновить теги задачи ${taskId}`, 502);
  await saveMirror(memberId, taskId, { ...task, status: taskStatus(task) }, nextTags);
  return { taskId, kind, value: value || null };
}

export async function setSize(
  call: Call,
  memberId: string,
  projectId: string,
  taskId: string,
  size: TaskSize | '',
) {
  return withTaskTagLock(memberId, taskId, () =>
    setSizeInner(call, memberId, projectId, taskId, size),
  );
}

async function setSizeInner(
  call: Call,
  memberId: string,
  projectId: string,
  taskId: string,
  size: TaskSize | '',
) {
  if (size !== '' && !isTaskSize(size))
    throw new SprintError('BAD_SIZE', 'Допустимы только XS, S, M, L и XL');
  const { task, tags } = await readTask(call, taskId);
  if (isServiceTask(tags))
    throw new SprintError(
      'NOT_REGULAR_TASK',
      'У служебной задачи спринта или релиза нет размера',
      400,
    );
  // Инвариант: в спринте нет XL. Задачу сначала возвращают в бэклог или разбивают.
  if (size === 'XL' && sprintIdFromTags(tags))
    throw new SprintError(
      'XL_IN_SPRINT',
      'XL нельзя поставить задаче из спринта: верните её в бэклог и разбейте',
      409,
    );
  const global = !projectId;
  if (!global && taskProjectId(task) !== projectId)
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

async function completeSprintUnlocked(
  call: Call,
  memberId: string,
  projectId: string,
  sprintId: string,
  moves: SprintMove[],
  userId = memberId,
  admin = false,
  summary = '',
) {
  const target = await sprintProject(call, memberId, userId, projectId);
  const { task, tags } = await readTask(call, sprintId);
  if (!isSprintService(tags)) throw new SprintError('NOT_SPRINT', 'Это не задача спринта', 400);
  if (taskProjectId(task) !== target.projectId)
    throw new SprintError('WRONG_PROJECT', 'Спринт относится к другому проекту', 409);
  assertSprintAdmin(admin);
  if (taskStatus(task) !== '3')
    throw new SprintError('SPRINT_NOT_ACTIVE', 'Завершить можно только активный спринт', 409);

  const global = !projectId;
  const hours = await sizeHoursSettings();
  const projectTasks = await listProjectTasks(call, global ? undefined : projectId);
  const members = projectTasks.filter((item) => {
    const itemTags = bitrixTaskTags(item.tags ?? item.TAGS);
    return (
      taskIdOf(item) !== sprintId &&
      !isServiceTask(itemTags) &&
      !(hasDiscoveryStatusTag(itemTags) || hasRndTag(itemTags)) &&
      sprintIdFromTags(itemTags) === sprintId &&
      (!global || taskProjectId(item) !== target.projectId)
    );
  });
  const unfinished = members.filter((item) => taskStatus(item) !== '5');
  const originalTasks = members.map((item) =>
    sprintHistoryTask(item, bitrixTaskTags(item.tags ?? item.TAGS), hours),
  );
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
      const result = await moveTaskUnlocked(
        call,
        memberId,
        projectId,
        taskId,
        move.to,
        userId,
        sprintId,
      );
      moved += 1;
      historySaved = historySaved && result.historySaved;
    } catch (error) {
      if (
        error instanceof SprintError &&
        (error.portalCode === 'SPRINT_COMPLETED' ||
          error.portalCode === 'SPRINT_MEMBERSHIP_CHANGED')
      )
        throw error;
      throw new SprintError(
        'SPRINT_MOVE_FAILED',
        `Не удалось перенести задачу ${taskId}: ${error instanceof Error ? error.message : String(error)}`,
        409,
        { sprintId, moved, failedTaskId: taskId },
      );
    }
  }

  const remaining = (await listProjectTasks(call, global ? undefined : projectId)).filter(
    (item) => {
      const itemTags = bitrixTaskTags(item.tags ?? item.TAGS);
      return (
        taskIdOf(item) !== sprintId &&
        !isServiceTask(itemTags) &&
        !(hasDiscoveryStatusTag(itemTags) || hasRndTag(itemTags)) &&
        taskStatus(item) !== '5' &&
        sprintIdFromTags(itemTags) === sprintId &&
        (!global || taskProjectId(item) !== target.projectId)
      );
    },
  );
  if (remaining.length)
    throw new SprintError(
      'SPRINT_MEMBERSHIP_CHANGED',
      'В спринт добавили новые задачи, завершение отменено',
      409,
      { sprintId, moved, taskIds: remaining.map(taskIdOf) },
    );
  const latest = await readTask(call, sprintId);
  if (taskStatus(latest.task) !== '3')
    throw new SprintError('SPRINT_NOT_ACTIVE', 'Спринт больше не активен', 409);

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
  // Итог недели остаётся и в истории, и комментарием к служебной задаче:
  // история читает его из Mongo, команда видит в портале.
  let commentSaved = true;
  await saveSprintResult(memberId, sprintId, summary);
  if (summary.trim()) {
    commentSaved = await call(
      'task.commentitem.add',
      { TASKID: Number(sprintId), FIELDS: { POST_MESSAGE: summary.trim().slice(0, 2000) } },
      true,
    ).then(
      (result) => result !== false,
      () => false,
    );
  }
  // История спринта фиксируется здесь: часы размеров дальше могут поменяться.
  await freezeSprintHours(memberId, sprintId, hours, originalTasks, true);
  return { sprintId, status: 'completed' as const, moved, historySaved, commentSaved };
}

export async function completeSprint(
  call: Call,
  memberId: string,
  projectId: string,
  sprintId: string,
  moves: SprintMove[],
  userId = memberId,
  admin = false,
  summary = '',
) {
  return withSprintLock(memberId, projectId, () =>
    completeSprintUnlocked(call, memberId, projectId, sprintId, moves, userId, admin, summary),
  );
}
