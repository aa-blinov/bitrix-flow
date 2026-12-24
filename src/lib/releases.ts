import { createHash } from 'node:crypto';
import { getDb } from './mongo';
import { invalidateByPrefix } from './server-cache';
import { invalidateTaskMirrorVersion, taskMirrorStages } from './task-mirror-query';
import { saveTaskMirror } from './task-mirror';
import { bx24OAuth } from './oauth-client';
import { isMockEnabled } from './mock-b24';
import { bitrixTaskTags, tagKey } from './task-tags';
import {
  RELEASE_GROUP_KEYWORD,
  RELEASE_GROUP_NAME,
  RELEASE_SERVICE_TAG,
  isReleaseService,
  isReleaseServiceGroup,
  releaseIdFromTags,
  releaseStats,
  releaseStatus,
  withReleaseTag,
  type Release,
  type ReleaseBoard,
  type ReleaseTask,
} from './release-shared';
import { hoursOfSize, SIZE_HOURS, sizeFromTags, type SizeHours } from './sprint-shared';
import { sizeHoursSettings } from './size-settings';
import { accessibleSprintTaskIds } from './sprint-acl';
import { withSprintLock, withTaskTagLock } from './sprint-lock';
import { hasDiscoveryStatusTag } from './discovery-shared';
import { hasRndTag } from './workflow-shared';
import { isServiceTask } from './service-tasks';
import {
  claimReleaseCreate,
  completeReleaseCreate,
  releaseReleaseCreate,
  ReleaseCreatePendingError,
  type ReleaseCreateResult,
} from './release-create-request';
import type { Call as SprintCall } from './sprints';

export type Call = SprintCall;

export class ReleaseError extends Error {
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

export type CreateReleaseInput = {
  name?: string;
  goal?: string;
  responsibleId: string;
  dateStart?: string | null;
  dateEnd?: string | null;
  requestId?: string;
};

export type UpdateReleaseInput = CreateReleaseInput;

type ReleaseMirrorRow = {
  taskId: string;
  title: string;
  description: string;
  rawStatus: string;
  responsibleId: string;
  responsibleName: string;
  createdAt?: unknown;
  changedAt?: unknown;
  actual?: number;
  deadline: unknown;
  estimate: number;
  stageId: string;
  bitrixTags: string[];
  groupId: string;
  groupName: string;
  planStart: unknown;
  planEnd: unknown;
  isReleaseTask?: boolean;
  isServiceTask?: boolean;
  hasReleaseTag?: boolean;
};

const validId = (value: unknown) => /^[1-9]\d{0,11}$/.test(String(value ?? ''));
const requestTag = (requestId: string) =>
  `bitrixflow:release-request:${createHash('sha256').update(requestId).digest('hex')}`;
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
  if (group && !Array.isArray(group)) return field(group, 'id', 'ID') || '0';
  return field(task, 'groupId', 'GROUP_ID') || '0';
};
const taskStatus = (task: Record<string, any>) => field(task, 'status', 'STATUS') || '1';
const round = (value: number) => Math.round(value * 100) / 100;

function assertReleaseAdmin(admin: boolean) {
  if (admin) return;
  throw new ReleaseError('RELEASE_FORBIDDEN', 'Управлять релизом может только администратор', 403);
}

function validateInput(input: CreateReleaseInput) {
  if (!validId(input.responsibleId))
    throw new ReleaseError('BAD_RESPONSIBLE', 'Некорректный ответственный');
  const hasStart =
    input.dateStart !== undefined && input.dateStart !== null && input.dateStart !== '';
  const hasEnd = input.dateEnd !== undefined && input.dateEnd !== null && input.dateEnd !== '';
  if (
    hasStart !== hasEnd ||
    (hasStart &&
      (!Number.isFinite(Date.parse(input.dateStart!)) ||
        !Number.isFinite(Date.parse(input.dateEnd!)) ||
        Date.parse(input.dateEnd!) <= Date.parse(input.dateStart!)))
  )
    throw new ReleaseError('BAD_DATES', 'Некорректный период релиза');
  const name = (input.name || '').trim();
  if (name.length > 255) throw new ReleaseError('BAD_NAME', 'Название длиннее 255 символов');
  const goal = (input.goal || '').trim();
  if (goal.length > 10_000) throw new ReleaseError('BAD_GOAL', 'Описание слишком длинное');
  return { name, goal, hasStart, hasEnd };
}

async function readTask(call: Call, taskId: string) {
  const [full, tagged] = await Promise.all([
    call('tasks.task.get', { taskId: Number(taskId) }),
    call('tasks.task.get', { taskId: Number(taskId), 'select[0]': 'ID', 'select[1]': 'TAGS' }),
  ]);
  const task = full?.task ?? full;
  const selected = tagged?.task ?? tagged;
  if (!task || !taskIdOf(task))
    throw new ReleaseError('TASK_NOT_FOUND', `Задача ${taskId} не найдена`, 404);
  const tags = bitrixTaskTags(selected?.tags ?? selected?.TAGS ?? task.tags ?? task.TAGS);
  return { task: task as Record<string, any>, tags };
}

async function assertReleaseTask(
  call: Call,
  memberId: string,
  task: Record<string, any>,
  tags: string[],
) {
  const groupId = await findReleaseGroup(call, memberId);
  if (!isReleaseService(tags) || !groupId || taskProjectId(task) !== groupId)
    throw new ReleaseError('NOT_RELEASE', 'Это не задача релиза', 400);
}

async function saveMirror(
  memberId: string,
  taskId: string,
  task: Record<string, any>,
  tags: string[],
) {
  try {
    await saveTaskMirror(memberId, { ...task, id: taskId, tags });
  } catch (error) {
    console.warn('[releases] mirror update failed', taskId, error);
  } finally {
    invalidateByPrefix(`${memberId}:`);
  }
}

const resolvingGroups = new Map<string, Promise<string>>();

async function findReleaseGroup(call: Call, memberId: string) {
  const visited = new Set<number>();
  for (let start = 0; !visited.has(start);) {
    visited.add(start);
    const groups = await call('sonet_group.get', { start }, false);
    const page = Array.isArray(groups) ? groups : [];
    const existing = page.find(isReleaseServiceGroup);
    if (existing) {
      const id = field(existing, 'ID', 'id');
      if (id) return id;
    }
    const next = groups?.next;
    if (next !== undefined && next !== null) {
      const parsed = Number(next);
      if (!Number.isInteger(parsed) || parsed <= start)
        throw new ReleaseError(
          'BAD_PAGINATION',
          'Bitrix24 вернул некорректную пагинацию групп',
          502,
        );
      start = parsed;
    } else if (page.length < 50) break;
    else start += 50;
  }
  return '';
}

async function ensureReleaseMember(call: Call, groupId: string, userId: string) {
  const members = await call('sonet_group.user.get', { ID: groupId }, false);
  const list = Array.isArray(members) ? members : [];
  if (list.some((member) => field(member, 'USER_ID', 'userId') === userId)) return;
  const added = await call(
    'sonet_group.user.add',
    { GROUP_ID: Number(groupId), USER_ID: Number(userId), ROLE: 'A' },
    true,
  );
  if (added === false)
    throw new ReleaseError(
      'RELEASE_MEMBER_FAILED',
      'Не удалось добавить пользователя в группу релизов',
      502,
    );
}

async function ensureReleaseGroup(call: Call, memberId: string, userId: string) {
  const found = await findReleaseGroup(call, memberId);
  if (found) {
    await ensureReleaseMember(call, found, userId);
    return found;
  }
  const running = resolvingGroups.get(memberId);
  if (running) return running;
  const resolve = (async () => {
    const created = await call(
      'sonet_group.create',
      {
        NAME: RELEASE_GROUP_NAME,
        KEYWORDS: RELEASE_GROUP_KEYWORD,
        PROJECT: 'Y',
        VISIBLE: 'Y',
        OPENED: 'Y',
      },
      true,
    );
    const id = String(created?.ID ?? created?.id ?? created ?? '');
    if (!id)
      throw new ReleaseError('RELEASE_GROUP_FAILED', 'Не удалось создать группу релизов', 502);
    await ensureReleaseMember(call, id, userId);
    return id;
  })();
  resolvingGroups.set(memberId, resolve);
  try {
    return await resolve;
  } finally {
    resolvingGroups.delete(memberId);
  }
}

async function fillReleaseMirror(call: Call, memberId: string) {
  const db = await getDb();
  const meta = db.collection<{ _id: string; release_ready?: boolean; release_ready_at?: Date }>(
    'task_mirror_meta',
  );
  if (await meta.findOne({ _id: memberId, release_ready: true })) return;
  const tasks: Record<string, any>[] = [];
  const visited = new Set<number>();
  const snapshotCall: Call = isMockEnabled()
    ? call
    : (method, params = {}, mutation = false, json = false, v3 = false) =>
        bx24OAuth(memberId, method, params, { parallel: !mutation, json, v3 });
  for (let start = 0; !visited.has(start);) {
    visited.add(start);
    const result = await snapshotCall(
      'tasks.task.list',
      { select: ['*', 'TAGS'], start },
      false,
      true,
    );
    const page = (Array.isArray(result) ? result : result?.tasks || []) as Record<string, any>[];
    tasks.push(...page.filter(Boolean));
    if (result?.next !== undefined && result?.next !== null) {
      const next = Number(result.next);
      if (!Number.isInteger(next) || next <= start)
        throw new ReleaseError('BAD_PAGINATION', 'Bitrix24 вернул некорректную пагинацию', 502);
      start = next;
    } else if (page.length < 50) break;
    else start += 50;
  }
  if (tasks.length) {
    try {
      await db.collection('task_mirror').bulkWrite(
        tasks.map((task) => ({
          updateOne: {
            // MongoDB запрещает $expr в фильтре upsert (код 224) на каждой записи:
            // раньше из-за этого бэкфилл падал всегда, release_ready не ставился,
            // а /api/releases и /api/releases?options=1 каждый раз перекачивали портал
            // и отдавали 502. Ключ upsert — только member_id + id, как в спринтах.
            filter: {
              member_id: memberId,
              id: taskIdOf(task),
            },
            update: {
              $set: {
                member_id: memberId,
                id: taskIdOf(task),
                project_id: taskProjectId(task),
                data: task,
                updated_at: new Date(),
              },
            },
            upsert: true,
          },
        })),
        { ordered: false },
      );
    } catch (error) {
      // Параллельная запись успела вставить строку с тем же ключом — оставляем её.
      if ((error as { code?: number })?.code !== 11000) throw error;
    }
    invalidateTaskMirrorVersion(memberId);
    const { transitionDiscoveryBackfill } = await import('./task-mirror');
    await transitionDiscoveryBackfill(memberId, tasks);
  }
  await meta.updateOne(
    { _id: memberId },
    { $set: { release_ready: true, release_ready_at: new Date() } },
    { upsert: true },
  );
}

function toReleaseTask(row: ReleaseMirrorRow, hours: SizeHours, client: string): ReleaseTask {
  const tags = Array.isArray(row.bitrixTags) ? row.bitrixTags : [];
  const size = sizeFromTags(tags);
  return {
    id: String(row.taskId),
    title: String(row.title || ''),
    done: row.rawStatus === '5',
    sizeHours: hoursOfSize(size, hours),
    responsibleId: personId(row.responsibleId),
    responsibleName: personId(row.responsibleId) ? String(row.responsibleName || '') : '',
    projectId: String(row.groupId || '0'),
    client,
  };
}

export async function listReleaseOptions(call: Call, memberId: string) {
  const groupId = await findReleaseGroup(call, memberId);
  if (!groupId) return [];
  if (!isMockEnabled()) await fillReleaseMirror(call, memberId);
  const { db, stages } = await taskMirrorStages(memberId, { includeService: true });
  const rows = await db
    .collection('task_mirror')
    .aggregate([
      ...stages,
      { $match: { isReleaseTask: true, groupId } },
      { $project: { _id: 0, taskId: 1, title: 1, rawStatus: 1 } },
      // Одноимённые релизы иначе менялись местами в выпадающем списке.
      { $sort: { title: 1, taskId: 1 } },
    ])
    .toArray();
  return rows.map((row) => ({
    id: String(row.taskId),
    name: String(row.title || ''),
    status: releaseStatus(String(row.rawStatus || '1')),
  }));
}

export async function loadReleaseBoard(
  call: Call,
  memberId: string,
  userId = memberId,
  admin = false,
): Promise<ReleaseBoard> {
  const groupId = await findReleaseGroup(call, memberId);
  if (!groupId) return { releases: [], canManage: admin };
  if (!isMockEnabled()) await fillReleaseMirror(call, memberId);
  const { db, stages } = await taskMirrorStages(memberId, { includeService: true });
  const rows = (await db
    .collection('task_mirror')
    .aggregate([
      ...stages,
      { $match: { $or: [{ isReleaseTask: true }, { hasReleaseTag: true }] } },
      {
        $project: {
          _id: 0,
          taskId: 1,
          title: 1,
          description: 1,
          rawStatus: 1,
          responsibleId: 1,
          responsibleName: 1,
          actual: 1,
          deadline: 1,
          estimate: 1,
          bitrixTags: 1,
          groupId: 1,
          groupName: 1,
          planStart: 1,
          planEnd: 1,
          isReleaseTask: 1,
          isServiceTask: 1,
          hasReleaseTag: 1,
        },
      },
    ])
    .toArray()) as unknown as ReleaseMirrorRow[];
  const allowed = await accessibleSprintTaskIds(
    call,
    memberId,
    userId,
    rows.map((row) => String(row.taskId)),
  );
  const statuses = await db.collection('project_status').find({}).toArray();
  const clients = new Map(statuses.map((row) => [String(row.projectId), String(row.client || '')]));
  const hours = await sizeHoursSettings();
  const serviceRows = rows.filter(
    (row) => row.isReleaseTask || isReleaseService(row.bitrixTags || []),
  );
  const regularRows = rows.filter(
    (row) =>
      !(row.isServiceTask || row.isReleaseTask || isReleaseService(row.bitrixTags || [])) &&
      !hasDiscoveryStatusTag(row.bitrixTags || []) &&
      !hasRndTag(row.bitrixTags || []) &&
      (!allowed || allowed.has(String(row.taskId))),
  );
  const byRelease = new Map<string, ReleaseTask[]>();
  for (const row of regularRows) {
    const id = releaseIdFromTags(row.bitrixTags || []);
    if (!id) continue;
    const task = toReleaseTask(row, hours, clients.get(String(row.groupId)) || '');
    byRelease.set(id, [...(byRelease.get(id) || []), task]);
  }
  const releases: Release[] = serviceRows
    .filter((row) => String(row.groupId) === groupId)
    .map((row) => ({
      id: String(row.taskId),
      name: String(row.title || ''),
      goal: String(row.description || ''),
      status: releaseStatus(String(row.rawStatus || '1')),
      dateStart: row.planStart ? String(row.planStart) : null,
      dateEnd: row.planEnd ? String(row.planEnd) : null,
      ownerId: personId(row.responsibleId),
      ownerName: personId(row.responsibleId) ? String(row.responsibleName || '') : '',
      stats: releaseStats(byRelease.get(String(row.taskId)) || []),
      canManage: admin,
    }));
  const order = { active: 0, planned: 1, completed: 2 };
  releases.sort(
    (a, b) =>
      order[a.status] - order[b.status] ||
      String(a.dateStart || '').localeCompare(String(b.dateStart || '')) ||
      a.id.localeCompare(b.id, undefined, { numeric: true }),
  );
  return { releases, canManage: admin };
}

async function recoverReleaseCreate(call: Call, memberId: string, requestId: string) {
  const marker = requestTag(requestId);
  const tasks = await listProjectTasks(call);
  const found = tasks.find((task) => {
    const tags = bitrixTaskTags(task.tags ?? task.TAGS);
    return isReleaseService(tags) && tags.some((tag) => tagKey(tag) === marker);
  });
  if (!found) return null;
  const { task, tags } = await readTask(call, taskIdOf(found));
  const response: ReleaseCreateResult = {
    releaseId: taskIdOf(task),
    name: field(task, 'title', 'TITLE'),
    goal: field(task, 'description', 'DESCRIPTION'),
    status: releaseStatus(taskStatus(task)),
    dateStart: field(task, 'startDatePlan', 'START_DATE_PLAN') || null,
    dateEnd: field(task, 'endDatePlan', 'END_DATE_PLAN') || null,
  };
  await saveMirror(memberId, response.releaseId, task, tags);
  await completeReleaseCreate(memberId, requestId, response);
  return response;
}

export async function createRelease(
  call: Call,
  memberId: string,
  input: CreateReleaseInput,
  userId = memberId,
  admin = false,
) {
  assertReleaseAdmin(admin);
  const { name, goal, hasStart, hasEnd } = validateInput(input);
  return withSprintLock(memberId, 'release:global', async () => {
    let saved: ReleaseCreateResult | null;
    try {
      saved = await claimReleaseCreate(memberId, input.requestId);
    } catch (error) {
      if (error instanceof ReleaseCreatePendingError) {
        const recovered = input.requestId
          ? await recoverReleaseCreate(call, memberId, input.requestId)
          : null;
        if (recovered) return recovered;
        if (error.stale && input.requestId) {
          await releaseReleaseCreate(memberId, input.requestId);
          saved = null;
        } else {
          throw new ReleaseError(
            'RELEASE_CREATE_PENDING',
            'Создание релиза ещё не подтверждено. Перечитайте список и повторите тот же запрос.',
            409,
          );
        }
      } else {
        throw error;
      }
    }
    if (saved) return saved;
    const groupId = await ensureReleaseGroup(call, memberId, userId);
    const dateStart = hasStart ? input.dateStart! : '';
    const dateEnd = hasStart ? input.dateEnd! : '';
    const title = name || `Релиз ${Date.now()}`;
    let portalStarted = false;
    try {
      portalStarted = true;
      const result = await call(
        'tasks.task.add',
        {
          fields: {
            TITLE: title,
            DESCRIPTION: goal,
            GROUP_ID: Number(groupId),
            RESPONSIBLE_ID: Number(input.responsibleId),
            TAGS: [RELEASE_SERVICE_TAG, ...(input.requestId ? [requestTag(input.requestId)] : [])],
            START_DATE_PLAN: dateStart || undefined,
            END_DATE_PLAN: dateEnd || undefined,
            PRIORITY: '1',
          },
        },
        true,
        true,
      );
      const created = result?.task ?? result;
      const releaseId = taskIdOf(created || {});
      if (!releaseId)
        throw new ReleaseError('RELEASE_NOT_CREATED', 'Bitrix24 не вернул id релиза', 502);
      const response: ReleaseCreateResult = {
        releaseId,
        name: title,
        goal,
        status: 'planned',
        dateStart: dateStart || null,
        dateEnd: dateEnd || null,
      };
      await completeReleaseCreate(memberId, input.requestId, response);
      await saveMirror(
        memberId,
        releaseId,
        {
          ...(created && typeof created === 'object' ? created : {}),
          id: releaseId,
          title,
          description: goal,
          groupId,
          responsibleId: input.responsibleId,
          status: field(created || {}, 'status', 'STATUS') || '1',
          startDatePlan: dateStart || null,
          endDatePlan: dateEnd || null,
        },
        [RELEASE_SERVICE_TAG, ...(input.requestId ? [requestTag(input.requestId)] : [])],
      );
      return response;
    } catch (error) {
      const definiteRefusal =
        error instanceof ReleaseError
          ? error.portalCode !== 'RELEASE_NOT_CREATED'
          : Boolean(error && typeof error === 'object' && 'portalCode' in error);
      if (!portalStarted || definiteRefusal) await releaseReleaseCreate(memberId, input.requestId);
      throw error;
    }
  });
}

export async function updateRelease(
  call: Call,
  memberId: string,
  releaseId: string,
  input: UpdateReleaseInput,
  admin = false,
) {
  assertReleaseAdmin(admin);
  const { name, goal, hasStart, hasEnd } = validateInput(input);
  if (!name) throw new ReleaseError('BAD_NAME', 'Введите название релиза');
  return withSprintLock(memberId, 'release:global', async () => {
    const { task, tags } = await readTask(call, releaseId);
    await assertReleaseTask(call, memberId, task, tags);
    if (taskStatus(task) === '5')
      throw new ReleaseError('RELEASE_COMPLETED', 'Релиз уже завершён', 409);
    const clearDates = input.dateStart === null && input.dateEnd === null;
    const dateStart = clearDates
      ? ''
      : hasStart
        ? input.dateStart!
        : field(task, 'startDatePlan', 'START_DATE_PLAN');
    const dateEnd = clearDates
      ? ''
      : hasStart
        ? input.dateEnd!
        : field(task, 'endDatePlan', 'END_DATE_PLAN');
    const result = await call(
      'tasks.task.update',
      {
        taskId: Number(releaseId),
        fields: {
          TITLE: name,
          DESCRIPTION: goal,
          RESPONSIBLE_ID: Number(input.responsibleId),
          START_DATE_PLAN: dateStart || null,
          END_DATE_PLAN: dateEnd || null,
        },
      },
      true,
      true,
    );
    if (result === false)
      throw new ReleaseError('TAG_UPDATE_FAILED', 'Не удалось обновить релиз', 502);
    const fresh = await readTask(call, releaseId);
    await saveMirror(memberId, releaseId, fresh.task, fresh.tags);
    return { releaseId, name, goal };
  });
}

async function changeReleaseStatus(
  call: Call,
  memberId: string,
  releaseId: string,
  action: 'start' | 'pause' | 'renew',
  admin: boolean,
) {
  assertReleaseAdmin(admin);
  return withSprintLock(memberId, 'release:global', async () => {
    const { task, tags } = await readTask(call, releaseId);
    await assertReleaseTask(call, memberId, task, tags);
    const current = taskStatus(task);
    const allowed =
      (action === 'start' && current !== '3' && current !== '5') ||
      (action === 'pause' && current === '3') ||
      (action === 'renew' && current === '5');
    if (!allowed)
      throw new ReleaseError('RELEASE_STATUS_CONFLICT', 'Недопустимый переход статуса релиза', 409);
    const result = await call(`tasks.task.${action}`, { taskId: Number(releaseId) }, true);
    if (result === false)
      throw new ReleaseError('STATUS_UPDATE_FAILED', 'Не удалось изменить статус релиза', 502);
    const status = action === 'start' ? '3' : action === 'pause' ? '2' : '2';
    await saveMirror(memberId, releaseId, { ...task, status }, tags);
    return { releaseId, status };
  });
}

export const startRelease = (call: Call, memberId: string, releaseId: string, admin = false) =>
  changeReleaseStatus(call, memberId, releaseId, 'start', admin);
export const stopRelease = (call: Call, memberId: string, releaseId: string, admin = false) =>
  changeReleaseStatus(call, memberId, releaseId, 'pause', admin);
export const reopenRelease = (call: Call, memberId: string, releaseId: string, admin = false) =>
  changeReleaseStatus(call, memberId, releaseId, 'renew', admin);

async function listProjectTasks(call: Call) {
  const tasks: Record<string, any>[] = [];
  const visited = new Set<number>();
  for (let start = 0; !visited.has(start);) {
    visited.add(start);
    const result = await call(
      'tasks.task.list',
      { 'select[0]': 'ID', 'select[1]': 'STATUS', 'select[2]': 'TAGS', start },
      false,
    );
    const page = (Array.isArray(result) ? result : result?.tasks || []) as Record<string, any>[];
    tasks.push(...page.filter(Boolean));
    if (result?.next !== undefined && result?.next !== null) {
      const next = Number(result.next);
      if (!Number.isInteger(next) || next <= start)
        throw new ReleaseError('BAD_PAGINATION', 'Bitrix24 вернул некорректную пагинацию', 502);
      start = next;
    } else if (page.length < 50) break;
    else start += 50;
  }
  return tasks;
}

export async function completeRelease(
  call: Call,
  memberId: string,
  releaseId: string,
  admin = false,
  auditCall?: Call,
) {
  assertReleaseAdmin(admin);
  return withSprintLock(memberId, 'release:global', async () => {
    const { task, tags } = await readTask(call, releaseId);
    await assertReleaseTask(call, memberId, task, tags);
    if (taskStatus(task) !== '3')
      throw new ReleaseError('RELEASE_NOT_ACTIVE', 'Завершить можно только активный релиз', 409);
    const open = (await listProjectTasks(auditCall || call)).filter((item) => {
      const itemTags = bitrixTaskTags(item.tags ?? item.TAGS);
      return (
        taskIdOf(item) !== releaseId &&
        !isServiceTask(itemTags) &&
        releaseIdFromTags(itemTags) === releaseId &&
        taskStatus(item) !== '5'
      );
    });
    if (open.length)
      throw new ReleaseError(
        'RELEASE_HAS_OPEN_TASKS',
        'В релизе ещё есть незавершённые задачи',
        409,
        { taskIds: open.map(taskIdOf) },
      );
    const result = await call('tasks.task.complete', { taskId: Number(releaseId) }, true);
    if (result === false)
      throw new ReleaseError('COMPLETE_FAILED', 'Не удалось завершить релиз', 502);
    await saveMirror(memberId, releaseId, { ...task, status: '5' }, tags);
    return { releaseId, status: 'completed' };
  });
}

export async function moveTaskToRelease(
  call: Call,
  memberId: string,
  taskId: string,
  target: string | null,
) {
  return withSprintLock(memberId, 'release:global', async () => {
    const groupId = await findReleaseGroup(call, memberId);
    return withTaskTagLock(memberId, taskId, async () => {
      const { task, tags } = await readTask(call, taskId);
      if (isServiceTask(tags))
        throw new ReleaseError(
          'NOT_REGULAR_TASK',
          'Служебную задачу спринта или релиза нельзя переносить',
          400,
        );
      if (hasDiscoveryStatusTag(tags) || hasRndTag(tags))
        throw new ReleaseError(
          'DISCOVERY_IN_RELEASE',
          'Сначала передайте задачу из Discovery в Delivery Backlog',
          409,
        );
      if (target && !validId(target)) throw new ReleaseError('BAD_RELEASE', 'Некорректный релиз');
      let releaseName: string | undefined;
      let releaseStatus: string | undefined;
      if (target) {
        if (!groupId) throw new ReleaseError('NOT_RELEASE', 'Группа релизов не найдена', 404);
        const destination = await readTask(call, target);
        if (!isReleaseService(destination.tags) || taskProjectId(destination.task) !== groupId)
          throw new ReleaseError('NOT_RELEASE', 'Задача назначения не является релизом', 400);
        if (taskStatus(destination.task) === '5')
          throw new ReleaseError(
            'RELEASE_COMPLETED',
            'Нельзя добавлять задачи в завершённый релиз',
            409,
          );
        releaseName = field(destination.task, 'title', 'TITLE');
        releaseStatus = taskStatus(destination.task);
      }
      const current = releaseIdFromTags(tags);
      const hasRelease = tags.some(
        (tag) => !tag.startsWith('#') && tagKey(tag).startsWith('release:'),
      );
      if ((current || null) === target && (target !== null || !hasRelease))
        return {
          taskId,
          releaseId: target,
          releaseName,
          releaseStatus,
          moved: false,
        };
      const nextTags = withReleaseTag(tags, target);
      const result = await call(
        'tasks.task.update',
        { taskId: Number(taskId), fields: { TAGS: nextTags } },
        true,
        true,
      );
      if (result === false)
        throw new ReleaseError('TAG_UPDATE_FAILED', 'Не удалось обновить релиз задачи', 502);
      await saveMirror(memberId, taskId, task, nextTags);
      return {
        taskId,
        releaseId: target,
        releaseName,
        releaseStatus,
        moved: true,
      };
    });
  });
}

export async function assertReleaseTagsUnchanged(call: Call, taskId: string, nextTags: string[]) {
  const { tags } = await readTask(call, taskId);
  const membership = (values: string[]) =>
    values
      .filter((tag) => !tag.startsWith('#') && tagKey(tag).startsWith('release:'))
      .map(tagKey)
      .sort()
      .join('\n');
  if (membership(tags) !== membership(nextTags))
    throw new ReleaseError('RELEASE_TAGS_READONLY', 'Релиз задачи меняется в панели релиза');
}
