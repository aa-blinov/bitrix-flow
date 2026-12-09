import { bx24OAuth } from './oauth-client';
import { bitrixTaskTags, tagKey } from './task-tags';
import { saveTaskMirror, syncTaskMirror } from './task-mirror';
import { isMockEnabled, mockHandle } from './mock-b24';
import { invalidateByPrefix } from './server-cache';
import { withSprintLock, withTaskTagLock } from './sprint-lock';
import {
  DISCOVERY_CHECKS,
  DISCOVERY_STAGES,
  discoveryChecksFromTags,
  discoveryDoR,
  discoveryStatusFromTags,
  hasDiscoveryStageTag,
  hasDiscoveryStatusTag,
  isDiscoveryReservedTag,
  withDiscoveryCheck,
  withDiscoveryStatus,
  withoutDiscoveryStatusTags,
  withoutDiscoveryTags,
  type DiscoveryCheck,
  type DiscoveryChecks,
  type DiscoveryStatus,
} from './discovery-shared';
import { sprintIdFromTags, withSprintTag } from './sprint-shared';
import { withReleaseTag } from './release-shared';
import { isServiceTask } from './service-tasks';
import { FLOW_DELIVERY_TAG, withoutRndTags, withFlowTag, withRndState } from './workflow-shared';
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
  invalidateByPrefix(`${memberId}:`);
  if (isMockEnabled()) {
    const response = mockHandle('tasks.task.get', { taskId: String(taskId) }) as any;
    const task = response?.task ?? response;
    if (task) await saveTaskMirror(memberId, task);
  } else {
    await syncTaskMirror(memberId, taskId, 'ONTASKUPDATE');
  }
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
    const inDiscovery = hasDiscoveryStatusTag(tags);
    if (!currentStatus && !inDiscovery && (input.status === undefined || input.status === null))
      throw new DiscoveryError('NOT_DISCOVERY', 'Задача не находится в Discovery', 409);
    if (!currentStatus && !inDiscovery && input.status !== undefined && input.status !== null)
      throw new DiscoveryError(
        'DISCOVERY_RETURN_REQUIRED',
        'Для возврата из Delivery используйте действие «Вернуть в Discovery»',
        409,
      );
    if (currentStatus === 'rnd' && input.status !== undefined && input.status !== 'rnd')
      throw new DiscoveryError(
        'RND_DECISION_REQUIRED',
        'Сначала завершите R&D и выберите решение',
        409,
      );
    if (isServiceTask(tags))
      throw new DiscoveryError(
        'SERVICE_TASK_DISCOVERY',
        'Служебную задачу нельзя переводить в Discovery',
        409,
      );

    let nextTags = [...tags];
    if (input.status === null) nextTags = withoutDiscoveryTags(nextTags);
    else {
      if (input.status !== undefined) nextTags = withDiscoveryStatus(nextTags, input.status);
      if (input.status === 'rnd') {
        nextTags = withoutRndTags(nextTags);
        nextTags = withRndState(nextTags, 'queue');
      }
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
    if (transitioned) {
      nextTags = withoutDiscoveryStatusTags(nextTags);
      nextTags = withoutRndTags(nextTags);
      nextTags = withFlowTag(nextTags, FLOW_DELIVERY_TAG, true);
      nextTags = withFlowTag(nextTags, 'flow:draft', false);
    }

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

export async function returnTaskToDiscovery(
  call: DiscoveryCall,
  memberId: string,
  taskId: string,
  reason: string,
) {
  const cleanReason = String(reason || '')
    .trim()
    .slice(0, 2000);
  if (!cleanReason)
    throw new DiscoveryError('RETURN_REASON_REQUIRED', 'Укажите причину возврата', 400);
  return withSprintLock(memberId, 'release:global', () =>
    withTaskTagLock(memberId, taskId, async () => {
      const { task, tags } = await readTask(call, taskId);
      if (taskStatus(task) === '5')
        throw new DiscoveryError(
          'DISCOVERY_TASK_CLOSED',
          'Сначала возобновите закрытую задачу',
          409,
        );
      if (isServiceTask(tags))
        throw new DiscoveryError(
          'SERVICE_TASK_RETURN',
          'Служебную задачу нельзя вернуть в Discovery',
          409,
        );
      if (hasDiscoveryStageTag(tags, 'rnd'))
        throw new DiscoveryError(
          'RND_DECISION_REQUIRED',
          'Сначала завершите R&D и выберите решение',
          409,
        );
      let nextTags = withoutDiscoveryTags(tags);
      nextTags = withSprintTag(nextTags, null);
      nextTags = withReleaseTag(nextTags, null);
      nextTags = withFlowTag(nextTags, FLOW_DELIVERY_TAG, false);
      nextTags = withDiscoveryStatus(nextTags, 'initiative');
      const updated = await call(
        'tasks.task.update',
        { taskId: Number(taskId), fields: { TAGS: nextTags } },
        true,
        true,
      );
      if (updated === false || updated?.result === false)
        throw new DiscoveryError('TAG_UPDATE_FAILED', 'Не удалось вернуть задачу в Discovery', 502);
      await call(
        'tasks.task.chat.message.send',
        { fields: { taskId: Number(taskId), text: `Возврат в Discovery: ${cleanReason}` } },
        true,
        true,
        true,
      ).catch((error) => console.error('[discovery] return comment failed', error));
      await refreshMirror(memberId, taskId).catch((error) =>
        console.error('[discovery] mirror refresh failed', error),
      );
      return result(taskId, nextTags, false);
    }),
  );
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
    if (taskStatus(task) === '5' || hasSprint(tags) || isServiceTask(tags)) return null;
    if (tags.some((tag) => !tag.startsWith('#') && tagKey(tag).startsWith('release:'))) return null;
    if (discoveryStatusFromTags(tags) !== 'ready') return null;
    const dor = discoveryDoR({
      projectId: taskProjectId(task),
      description: task.description || task.DESCRIPTION,
      tags,
    });
    if (!dor.ready) return null;
    let nextTags = withoutDiscoveryStatusTags(tags);
    nextTags = withoutRndTags(nextTags);
    nextTags = withFlowTag(nextTags, FLOW_DELIVERY_TAG, true);
    nextTags = withFlowTag(nextTags, 'flow:draft', false);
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
      'Служебные теги Discovery, R&D и DoD меняются в панели workflow',
    );
}
