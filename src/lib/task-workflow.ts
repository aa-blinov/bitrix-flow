import { bitrixTaskTags } from './task-tags';
import {
  FLOW_BLOCKED_TAG,
  FLOW_DELIVERY_TAG,
  FLOW_DRAFT_TAG,
  FLOW_ORGANIZATIONAL_TAG,
  dodChecksFromTags,
  isBlockedTask,
  isDeliveryTask,
  isDraftTask,
  withDodCheck,
  withFlowTag,
  type DodCheck,
} from './workflow-shared';
import { hasDiscoveryStageTag, hasDiscoveryStatusTag } from './discovery-shared';
import { isServiceTask } from './service-tasks';
import { saveTaskMirror, syncTaskMirror } from './task-mirror';
import { isMockEnabled, mockHandle } from './mock-b24';
import { invalidateByPrefix } from './server-cache';
import { withTaskTagLock } from './sprint-lock';
import type { Call } from './sprints';

export class WorkflowError extends Error {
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

async function readTags(call: Call, taskId: string) {
  const [full, tagged] = await Promise.all([
    call('tasks.task.get', { taskId: Number(taskId) }),
    call('tasks.task.get', { taskId: Number(taskId), 'select[0]': 'ID', 'select[1]': 'TAGS' }),
  ]);
  const task = full?.task ?? full;
  const selected = tagged?.task ?? tagged;
  return bitrixTaskTags(selected?.tags ?? selected?.TAGS ?? task?.tags ?? task?.TAGS);
}

export async function assertTaskCanComplete(call: Call, taskId: string) {
  const tags = await readTags(call, taskId);
  if (isDraftTask(tags))
    throw new WorkflowError('DRAFT_CANNOT_COMPLETE', 'Сначала снимите пометку «Черновик»', 409);
  if (isBlockedTask(tags))
    throw new WorkflowError('BLOCKED_CANNOT_COMPLETE', 'Сначала снимите блокировку', 409);
  if (isDeliveryTask(tags) || !hasDiscoveryStatusTag(tags)) {
    const checks = dodChecksFromTags(tags);
    if (!checks.tested || !checks.accepted)
      throw new WorkflowError(
        'DOD_INCOMPLETE',
        'Перед завершением отметьте проверку и приёмку результата',
        409,
      );
  }
}

export async function assertTaskWorkflowTagsUnchanged(
  call: Call,
  taskId: string,
  nextTags: string[],
) {
  const tags = await readTags(call, taskId);
  const reserved = (values: string[]) =>
    values
      .filter((tag) => /^(rnd|flow|dod):/i.test(tag))
      .map((tag) => tag.toLowerCase())
      .sort()
      .join('\n');
  if (reserved(tags) !== reserved(nextTags))
    throw new WorkflowError(
      'WORKFLOW_TAGS_READONLY',
      'Служебные теги R&D, черновика, блокировки и DoD меняются в панели workflow',
      409,
    );
}

export type UpdateTaskWorkflowInput = {
  draft?: boolean;
  blocked?: boolean;
  organizational?: boolean;
  dod?: Partial<Record<DodCheck, boolean>>;
  closeOrganizational?: boolean;
};

async function readTask(call: Call, taskId: string) {
  const [full, tagged] = await Promise.all([
    call('tasks.task.get', { taskId: Number(taskId) }),
    call('tasks.task.get', { taskId: Number(taskId), 'select[0]': 'ID', 'select[1]': 'TAGS' }),
  ]);
  const task = full?.task ?? full;
  const selected = tagged?.task ?? tagged;
  if (!task) throw new WorkflowError('TASK_NOT_FOUND', `Задача ${taskId} не найдена`, 404);
  return {
    task: task as Record<string, any>,
    tags: bitrixTaskTags(selected?.tags ?? selected?.TAGS ?? task.tags ?? task.TAGS),
  };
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

export async function updateTaskWorkflow(
  call: Call,
  memberId: string,
  taskId: string,
  input: UpdateTaskWorkflowInput,
) {
  return withTaskTagLock(memberId, taskId, async () => {
    const { task, tags } = await readTask(call, taskId);
    if (isServiceTask(tags))
      throw new WorkflowError('SERVICE_TASK_WORKFLOW', 'Служебную задачу нельзя менять здесь', 409);
    if (hasDiscoveryStageTag(tags, 'rnd'))
      throw new WorkflowError(
        'RND_WORKFLOW_READONLY',
        'R&D меняется только через панель исследования',
        409,
      );
    let nextTags = [...tags];
    if (input.draft !== undefined) nextTags = withFlowTag(nextTags, FLOW_DRAFT_TAG, input.draft);
    if (input.blocked !== undefined)
      nextTags = withFlowTag(nextTags, FLOW_BLOCKED_TAG, input.blocked);
    if (input.organizational !== undefined)
      nextTags = withFlowTag(nextTags, FLOW_ORGANIZATIONAL_TAG, input.organizational);
    for (const [check, checked] of Object.entries(input.dod || {}))
      nextTags = withDodCheck(nextTags, check as DodCheck, Boolean(checked));
    if (input.dod && !isDeliveryTask(nextTags))
      nextTags = withFlowTag(nextTags, FLOW_DELIVERY_TAG, true);

    let completed = false;
    if (input.closeOrganizational) {
      if (!hasDiscoveryStatusTag(nextTags))
        throw new WorkflowError(
          'ORGANIZATIONAL_REQUIRES_DISCOVERY',
          'Закрывать организационно можно задачу Discovery',
          409,
        );
      nextTags = withFlowTag(nextTags, FLOW_ORGANIZATIONAL_TAG, true);
    }

    if (nextTags.join('\n') !== tags.join('\n')) {
      const updated = await call(
        'tasks.task.update',
        { taskId: Number(taskId), fields: { TAGS: nextTags } },
        true,
        true,
      );
      if (updated === false || updated?.result === false)
        throw new WorkflowError('WORKFLOW_UPDATE_FAILED', 'Не удалось сохранить workflow', 502);
    }
    if (input.closeOrganizational && String(task.status || task.STATUS) !== '5') {
      const result = await call('tasks.task.complete', { taskId: Number(taskId) }, true, true);
      if (result === false || result?.result === false)
        throw new WorkflowError('ORGANIZATIONAL_CLOSE_FAILED', 'Не удалось закрыть задачу', 502);
      completed = true;
    }
    if (completed)
      await call(
        'tasks.task.chat.message.send',
        { fields: { taskId: Number(taskId), text: 'Закрыто организационно' } },
        true,
        true,
        true,
      ).catch((error) => console.error('[workflow] organizational comment failed', error));
    await refreshMirror(memberId, taskId).catch((error) =>
      console.error('[workflow] mirror refresh failed', error),
    );
    return {
      taskId,
      tags: nextTags,
      draft: input.draft ?? undefined,
      blocked: input.blocked ?? undefined,
      organizational: input.organizational ?? undefined,
      dod: input.dod,
      completed,
    };
  });
}
