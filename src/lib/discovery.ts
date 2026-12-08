import { bx24OAuth } from './oauth-client';
import { bitrixTaskTags, tagKey } from './task-tags';
import { saveTaskMirror, syncTaskMirror } from './task-mirror';
import { isMockEnabled, mockHandle } from './mock-b24';
import { invalidateByPrefix } from './server-cache';
import { withTaskTagLock } from './sprint-lock';
import {
  DISCOVERY_CHECKS,
  DISCOVERY_STAGES,
  discoveryChecksFromTags,
  discoveryDoR,
  discoveryStatusFromTags,
  isDiscoveryReservedTag,
  withDiscoveryCheck,
  withDiscoveryStatus,
  withoutDiscoveryTags,
  type DiscoveryCheck,
  type DiscoveryChecks,
  type DiscoveryStatus,
} from './discovery-shared';
import { sprintIdFromTags } from './sprint-shared';
import type { Call as SprintCall } from './sprints';

export type DiscoveryCall = SprintCall;

export class DiscoveryError extends Error {
  portalCode: string;
  status: number;
  details?: Record<string, unknown>;

  constructor(code: string, message: string, status = 409, details?: Record<string, unknown>) {
    super(message);
    this.portalCode = code;
    this.status = status;
    this.details = details;
  }
}

export type UpdateDiscoveryInput = {
  status?: DiscoveryStatus | null;
  checks?: Partial<DiscoveryChecks>;
};

export type DiscoveryUpdateResult = {
  taskId: string;
  tags: string[];
  discoveryStatus: DiscoveryStatus | null;
  discoveryChecks: DiscoveryChecks;
  transitioned: boolean;
};

type Task = Record<string, any>;

const taskIdOf = (task: Task) => String(task?.id || task?.ID || '');
const taskProjectId = (task: Task) => {
  const group = task?.group;
  if (group && !Array.isArray(group)) return String(group.id || group.ID || '0');
  return String(task?.groupId || task?.GROUP_ID || '0');
};
const taskStatus = (task: Task) => String(task?.status || task?.STATUS || '1');
const hasSprint = (tags: string[]) => Boolean(sprintIdFromTags(tags));

async function readTask(call: DiscoveryCall, taskId: string) {
  const [fullResponse, taggedResponse] = await Promise.all([
    call('tasks.task.get', { taskId: Number(taskId) }),
    call('tasks.task.get', { taskId: Number(taskId), 'select[0]': 'ID', 'select[1]': 'TAGS' }),
  ]);
  const task = fullResponse?.task ?? fullResponse;
  const tagged = taggedResponse?.task ?? taggedResponse;
  if (!task || !taskIdOf(task))
    throw new DiscoveryError('TASK_NOT_FOUND', `Задача ${taskId} не найдена`, 404);
  const tags = bitrixTaskTags(tagged?.tags ?? tagged?.TAGS ?? task.tags ?? task.TAGS);
  return { task: task as Task, tags };
}

async function refreshMirror(memberId: string, taskId: string) {
  if (isMockEnabled()) {
    const response = mockHandle('tasks.task.get', { taskId: String(taskId) }) as any;
    const task = response?.task ?? response;
    if (task) await saveTaskMirror(memberId, task);
  } else {
    await syncTaskMirror(memberId, taskId, 'ONTASKUPDATE');
  }
  invalidateByPrefix(`${memberId}:`);
}

function validateInput(input: UpdateDiscoveryInput) {
  if (
    input.status !== undefined &&
    input.status !== null &&
    !DISCOVERY_STAGES.some((stage) => stage.id === input.status)
  )
    throw new DiscoveryError('BAD_DISCOVERY_STATUS', 'Неизвестный статус Discovery', 400);
  for (const check of Object.keys(input.checks || {})) {
    if (!DISCOVERY_CHECKS.some((item) => item.id === check))
      throw new DiscoveryError('BAD_DISCOVERY_CHECK', 'Неизвестная проверка DoR', 400);
  }
}

function result(taskId: string, tags: string[], transitioned: boolean) {
  return {
    taskId,
    tags,
    discoveryStatus: discoveryStatusFromTags(tags),
    discoveryChecks: discoveryChecksFromTags(tags),
    transitioned,
  };
}

export async function updateDiscoveryTask(
  call: DiscoveryCall,
  memberId: string,
  taskId: string,
  input: UpdateDiscoveryInput,
) {
  validateInput(input);
  return withTaskTagLock(memberId, taskId, async () => {
    const { task, tags } = await readTask(call, taskId);
    if (hasSprint(tags))
      throw new DiscoveryError(
        'DISCOVERY_SPRINT_CONFLICT',
        'Сначала верните задачу из спринта в бэклог',
      );
    if (
      input.status &&
      tags.some((tag) => !tag.startsWith('#') && tagKey(tag).startsWith('release:'))
    )
      throw new DiscoveryError('RELEASE_IN_DISCOVERY', 'Сначала уберите задачу из релиза');
    const currentStatus = discoveryStatusFromTags(tags);
    if (!currentStatus && input.status === undefined)
      throw new DiscoveryError('NOT_DISCOVERY', 'Задача не находится в Discovery', 409);

    let nextTags = [...tags];
    if (input.status === null) nextTags = withoutDiscoveryTags(nextTags);
    else {
      if (input.status !== undefined) nextTags = withDiscoveryStatus(nextTags, input.status);
      for (const [check, checked] of Object.entries(input.checks || {}))
        nextTags = withDiscoveryCheck(nextTags, check as DiscoveryCheck, Boolean(checked));
    }

    const status = discoveryStatusFromTags(nextTags);
    const dor = discoveryDoR({
      projectId: taskProjectId(task),
      description: task.description || task.DESCRIPTION,
      tags: nextTags,
    });
    const transitioned = status === 'ready' && dor.ready && taskStatus(task) !== '5';
    if (transitioned) nextTags = withoutDiscoveryTags(nextTags);

    if (nextTags.join('\n') !== tags.join('\n')) {
      const updated = await call(
        'tasks.task.update',
        { taskId: Number(taskId), fields: { TAGS: nextTags } },
        true,
        true,
      );
      if (updated === false || updated?.result === false)
        throw new DiscoveryError('TAG_UPDATE_FAILED', 'Не удалось сохранить статус Discovery', 502);
      await refreshMirror(memberId, taskId).catch((error) =>
        console.error('[discovery] mirror refresh failed', error),
      );
    }
    return result(taskId, nextTags, transitioned);
  });
}

export async function maybeTransitionDiscovery(
  memberId: string,
  taskId: string,
  call?: DiscoveryCall,
) {
  const run: DiscoveryCall =
    call ||
    ((method, params = {}, mutation = false, json = false, v3 = false) =>
      bx24OAuth(memberId, method, params, { parallel: !mutation, json, v3 }));
  return withTaskTagLock(memberId, taskId, async () => {
    const { task, tags } = await readTask(run, taskId);
    if (taskStatus(task) === '5' || hasSprint(tags)) return null;
    if (discoveryStatusFromTags(tags) !== 'ready') return null;
    const dor = discoveryDoR({
      projectId: taskProjectId(task),
      description: task.description || task.DESCRIPTION,
      tags,
    });
    if (!dor.ready) return null;
    const nextTags = withoutDiscoveryTags(tags);
    const updated = await run(
      'tasks.task.update',
      { taskId: Number(taskId), fields: { TAGS: nextTags } },
      true,
      true,
    );
    if (updated === false || updated?.result === false)
      throw new DiscoveryError('TAG_UPDATE_FAILED', 'Не удалось передать задачу в Delivery', 502);
    await refreshMirror(memberId, taskId).catch((error) =>
      console.error('[discovery] mirror refresh failed', error),
    );
    return result(taskId, nextTags, true);
  });
}

export async function assertDiscoveryTagsUnchanged(
  call: DiscoveryCall,
  taskId: string,
  nextTags: string[],
) {
  const { tags } = await readTask(call, taskId);
  const reserved = (values: string[]) =>
    values.filter(isDiscoveryReservedTag).map(tagKey).sort().join('\n');
  if (reserved(tags) !== reserved(nextTags))
    throw new DiscoveryError(
      'DISCOVERY_TAGS_READONLY',
      'Статус Discovery и DoR меняются в панели Discovery',
    );
}
