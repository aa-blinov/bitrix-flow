import { bitrixTaskTags } from './task-tags';
import { saveTaskMirror, syncTaskMirror } from './task-mirror';
import { isMockEnabled, mockHandle } from './mock-b24';
import { invalidateByPrefix } from './server-cache';
import { withTaskTagLock } from './sprint-lock';
import {
  discoveryDoR,
  discoveryStatusFromTags,
  hasDiscoveryStageTag,
  withDiscoveryStatus,
  withoutDiscoveryStatusTags,
} from './discovery-shared';
import {
  RND_DECISIONS,
  RND_SOURCES,
  RND_STATES,
  parseRndDescription,
  rndDecisionFromTags,
  rndLimitFromTags,
  rndPersonFromTags,
  rndSourceFromTags,
  rndStateFromTags,
  serializeRndDescription,
  withoutRndTags,
  withRndDecision,
  withRndLimit,
  withRndPerson,
  withRndSource,
  withRndState,
  type RndDecision,
  type RndSource,
  type RndState,
} from './workflow-shared';
import { FLOW_DELIVERY_TAG, withFlowTag } from './workflow-shared';
import type { Call } from './sprints';

export class RndError extends Error {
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

export type UpdateRndInput = {
  state?: RndState;
  source?: RndSource | null;
  limitHours?: number | null;
  initiatorId?: string | null;
  acceptorId?: string | null;
  goal?: string;
  questions?: string;
  report?: string;
  decisionNote?: string;
  decision?: RndDecision | null;
};

export type RndUpdateResult = {
  taskId: string;
  tags: string[];
  description: string;
  discoveryStatus: string | null;
  rndState: RndState | null;
  rndSource: RndSource | null;
  rndLimit: number | null;
  rndInitiatorId: string | null;
  rndAcceptorId: string | null;
  rndDecision: RndDecision | null;
  transitioned: boolean;
  completed: boolean;
};

type Task = Record<string, any>;

const taskIdOf = (task: Task) => String(task?.id || task?.ID || '');
const taskStatus = (task: Task) => String(task?.status || task?.STATUS || '1');
const taskProjectId = (task: Task) => {
  const group = task?.group;
  if (group && !Array.isArray(group)) return String(group.id || group.ID || '0');
  return String(task?.groupId || task.GROUP_ID || '0');
};
const responsibleId = (task: Task) =>
  String(task?.responsibleId || task?.RESPONSIBLE_ID || task?.responsible?.id || '');

async function readTask(call: Call, taskId: string) {
  const [fullResponse, taggedResponse] = await Promise.all([
    call('tasks.task.get', { taskId: Number(taskId) }),
    call('tasks.task.get', { taskId: Number(taskId), 'select[0]': 'ID', 'select[1]': 'TAGS' }),
  ]);
  const task = fullResponse?.task ?? fullResponse;
  const tagged = taggedResponse?.task ?? taggedResponse;
  if (!task || !taskIdOf(task))
    throw new RndError('TASK_NOT_FOUND', `Задача ${taskId} не найдена`, 404);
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

function validateInput(input: UpdateRndInput) {
  if (input.state !== undefined && !RND_STATES.includes(input.state))
    throw new RndError('BAD_RND_STATE', 'Неизвестное состояние R&D', 400);
  if (input.source !== undefined && input.source !== null && !RND_SOURCES.includes(input.source))
    throw new RndError('BAD_RND_SOURCE', 'Неизвестный источник R&D', 400);
  if (
    input.limitHours !== undefined &&
    input.limitHours !== null &&
    (!Number.isFinite(input.limitHours) || input.limitHours <= 0 || input.limitHours > 999)
  )
    throw new RndError('BAD_RND_LIMIT', 'Лимит R&D должен быть от 0 до 999 часов', 400);
  for (const role of ['initiatorId', 'acceptorId'] as const) {
    const value = input[role];
    if (value !== undefined && value !== null && !/^\d{1,12}$/.test(value))
      throw new RndError('BAD_RND_PERSON', 'Некорректный пользователь R&D', 400);
  }
  if (
    input.decision !== undefined &&
    input.decision !== null &&
    !RND_DECISIONS.includes(input.decision)
  )
    throw new RndError('BAD_RND_DECISION', 'Неизвестное решение по R&D', 400);
}

export async function assertRndFieldsUnchanged(
  call: Call,
  taskId: string,
  fields: { status?: boolean; estimate?: boolean; description?: boolean },
) {
  const { task, tags } = await readTask(call, taskId);
  if (!hasDiscoveryStageTag(tags, 'rnd')) return;
  if (fields.status)
    throw new RndError('RND_STATUS_READONLY', 'Статус R&D меняется в панели исследования', 409);
  if (fields.estimate)
    throw new RndError('RND_ESTIMATE_READONLY', 'Лимит R&D меняется в панели исследования', 409);
  if (
    fields.description &&
    (hasDiscoveryStageTag(tags, 'rnd') ||
      /\[RND_(GOAL|QUESTIONS|REPORT|DECISION_NOTE)\]/i.test(
        String(task.description || task.DESCRIPTION || ''),
      ))
  )
    throw new RndError(
      'RND_DESCRIPTION_READONLY',
      'Описание R&D меняется в панели исследования',
      409,
    );
}

export async function updateRndTask(
  call: Call,
  memberId: string,
  taskId: string,
  input: UpdateRndInput,
  userId?: string,
) {
  validateInput(input);
  return withTaskTagLock(memberId, taskId, async () => {
    const { task, tags } = await readTask(call, taskId);
    if (!hasDiscoveryStageTag(tags, 'rnd') && !rndStateFromTags(tags))
      throw new RndError('NOT_RND', 'Задача не находится в R&D', 409);

    const description = parseRndDescription(task.description || task.DESCRIPTION);
    let nextDescription = description.base;
    if (input.goal !== undefined) description.goal = input.goal;
    if (input.questions !== undefined) description.questions = input.questions;
    if (input.report !== undefined) description.report = input.report;
    if (input.decisionNote !== undefined) description.decisionNote = input.decisionNote;
    nextDescription = serializeRndDescription(description.base, description);

    let nextTags = [...tags];
    if (input.state !== undefined) nextTags = withRndState(nextTags, input.state);
    if (input.source !== undefined) nextTags = withRndSource(nextTags, input.source);
    if (input.limitHours !== undefined) nextTags = withRndLimit(nextTags, input.limitHours);
    if (input.initiatorId !== undefined)
      nextTags = withRndPerson(nextTags, 'initiator', input.initiatorId);
    if (input.acceptorId !== undefined)
      nextTags = withRndPerson(nextTags, 'acceptor', input.acceptorId);
    if (input.decision !== undefined) nextTags = withRndDecision(nextTags, input.decision);

    const state = rndStateFromTags(nextTags);
    if (input.decision && state !== 'done')
      throw new RndError(
        'RND_STATE_CONFLICT',
        'Сначала переведите исследование в «Завершено»',
        409,
      );
    // Решение живёт только у завершённого исследования: при уходе из done старый
    // тег решения не должен переезжать в работу или очередь.
    if (state !== 'done' && input.decision === undefined)
      nextTags = withRndDecision(nextTags, null);
    const limit = rndLimitFromTags(nextTags);
    const initiator = rndPersonFromTags(nextTags, 'initiator');
    const acceptor = rndPersonFromTags(nextTags, 'acceptor');
    if (state === 'active' || state === 'review' || state === 'done') {
      if (!description.goal.trim())
        throw new RndError('RND_GOAL_REQUIRED', 'Укажите цель исследования');
      if (!description.questions.trim())
        throw new RndError('RND_QUESTIONS_REQUIRED', 'Перечислите вопросы исследования');
      if (!limit) throw new RndError('RND_LIMIT_REQUIRED', 'Укажите лимит исследования');
      if (!responsibleId(task))
        throw new RndError('RND_RESPONSIBLE_REQUIRED', 'Назначьте ответственного');
      if (!initiator) throw new RndError('RND_INITIATOR_REQUIRED', 'Укажите инициатора');
      if (!acceptor) throw new RndError('RND_ACCEPTOR_REQUIRED', 'Укажите принимающего результат');
    }
    if ((state === 'review' || state === 'done') && !description.report.trim())
      throw new RndError('RND_REPORT_REQUIRED', 'Добавьте отчёт об исследовании');
    if (state === 'done' && acceptor && userId && acceptor !== userId)
      throw new RndError('RND_ACCEPTOR_MISMATCH', 'Завершить R&D может указанный принимающий', 403);

    let discoveryStatus = discoveryStatusFromTags(nextTags);
    let transitioned = false;
    let completed = false;
    if (input.decision === 'requirements') {
      nextTags = withDiscoveryStatus(nextTags, 'requirements');
      discoveryStatus = 'requirements';
    } else if (input.decision === 'initiative') {
      nextTags = withDiscoveryStatus(nextTags, 'initiative');
      discoveryStatus = 'initiative';
    } else if (input.decision === 'delivery') {
      nextTags = withDiscoveryStatus(nextTags, 'ready');
      const dor = discoveryDoR({
        projectId: taskProjectId(task),
        description: nextDescription,
        tags: nextTags,
      });
      if (dor.ready && taskStatus(task) !== '5') {
        nextTags = withoutDiscoveryStatusTags(nextTags);
        nextTags = withoutRndTags(nextTags);
        nextTags = withFlowTag(nextTags, FLOW_DELIVERY_TAG, true);
        discoveryStatus = null;
        transitioned = true;
      } else discoveryStatus = 'ready';
    } else if (input.decision === 'closed') {
      completed = taskStatus(task) !== '5';
    }

    if (
      nextTags.join('\n') !== tags.join('\n') ||
      nextDescription !== String(task.description || task.DESCRIPTION || '')
    ) {
      const updated = await call(
        'tasks.task.update',
        { taskId: Number(taskId), fields: { TAGS: nextTags, DESCRIPTION: nextDescription } },
        true,
        true,
      );
      if (updated === false || updated?.result === false)
        throw new RndError('RND_UPDATE_FAILED', 'Не удалось сохранить R&D', 502);
    }
    if (completed) {
      const result = await call('tasks.task.complete', { taskId: Number(taskId) }, true, true);
      if (result === false || result?.result === false)
        throw new RndError('RND_CLOSE_FAILED', 'Не удалось закрыть задачу R&D', 502);
    }
    await refreshMirror(memberId, taskId).catch((error) =>
      console.error('[rnd] mirror refresh failed', error),
    );
    return {
      taskId,
      tags: nextTags,
      description: nextDescription,
      discoveryStatus,
      rndState: rndStateFromTags(nextTags),
      rndSource: rndSourceFromTags(nextTags),
      rndLimit: rndLimitFromTags(nextTags),
      rndInitiatorId: rndPersonFromTags(nextTags, 'initiator'),
      rndAcceptorId: rndPersonFromTags(nextTags, 'acceptor'),
      rndDecision: rndDecisionFromTags(nextTags),
      transitioned,
      completed,
    };
  });
}
