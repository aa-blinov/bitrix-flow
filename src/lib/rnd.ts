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
  RND_CONFIDENCE,
  RND_CONFIRMED_TAG,
  RND_DECISIONS,
  RND_DELIVERABLES,
  RND_KINDS,
  RND_MISSING_LABELS,
  RND_QUESTION_TYPES,
  RND_SOURCES,
  RND_STATES,
  RND_STATE_ORDER,
  RND_TEXT_FIELD_KEYS,
  hasRndSections,
  isRndConfirmed,
  parseRndDescription,
  rndDecisionFromTags,
  rndKindFromTags,
  rndLimitFromTags,
  rndMissingFor,
  rndPersonFromTags,
  rndSourceFromTags,
  rndStateFromTags,
  serializeRndDescription,
  withoutRndTags,
  withRndConfidence,
  withRndDecision,
  withRndDeliverables,
  withRndKind,
  withRndLimit,
  withRndPerson,
  withRndQuestionType,
  withRndRecommendation,
  withRndSource,
  withRndState,
  type RndConfidence,
  type RndDecision,
  type RndDeliverable,
  type RndDescription,
  type RndKind,
  type RndQuestionType,
  type RndSource,
  type RndState,
  type RndTextField,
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

export type UpdateRndInput = Partial<Record<RndTextField, string>> & {
  state?: RndState;
  source?: RndSource | null;
  kind?: RndKind | null;
  questionType?: RndQuestionType | null;
  deliverables?: RndDeliverable[];
  confidence?: RndConfidence | null;
  recommendation?: RndDecision | null;
  limitHours?: number | null;
  initiatorId?: string | null;
  acceptorId?: string | null;
  decision?: RndDecision | null;
  /** Инициатор подтверждает вопрос и порог успеха в колонке «Подтверждение». */
  confirm?: boolean;
};

export type CreateRndInput = {
  title: string;
  projectId: string;
  deadline?: string;
  source: RndSource;
  why: string;
  decide: string;
  constraints: string;
  context?: string;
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
  /** false, если подтверждение сохранено, а комментарий в задачу записать не удалось. */
  commentSaved: boolean;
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
const creatorId = (task: Task) => {
  const id = String(
    task?.createdBy || task?.CREATED_BY || task?.creator?.id || task?.creatorId || '',
  );
  return /^\d{1,12}$/.test(id) ? id : null;
};

/** Лид R&D из окружения: принимает результат и ведёт технологические задачи. */
export function rndLeadId() {
  const value = String(process.env.RND_LEAD_USER_ID || '').trim();
  return /^\d{1,12}$/.test(value) ? value : null;
}

// Инициатор это постановщик, принимает результат лид R&D. У задач с источником
// «Технологии» оба лид R&D, кто бы задачу ни завёл: человек, агент разведки или коллега.
function withRndRoles(tags: string[], creator: string | null) {
  const lead = rndLeadId();
  let next = tags;
  if (rndSourceFromTags(next) === 'tech' && lead) {
    next = withRndPerson(next, 'initiator', lead);
    return withRndPerson(next, 'acceptor', lead);
  }
  if (!rndPersonFromTags(next, 'initiator') && creator)
    next = withRndPerson(next, 'initiator', creator);
  if (!rndPersonFromTags(next, 'acceptor') && lead) next = withRndPerson(next, 'acceptor', lead);
  return next;
}

function assertNothingMissing(target: RndState, tags: string[], description: RndDescription) {
  const missing = rndMissingFor(target, tags, description);
  if (missing.length)
    throw new RndError(
      'RND_FIELDS_REQUIRED',
      `Заполните: ${missing.map((item) => RND_MISSING_LABELS[item]).join(', ')}`,
      409,
      { missing },
    );
}

function confirmationComment(description: RndDescription, kind: RndKind | null) {
  if (kind === 'explore')
    return `Подтверждаю, что разведка изучает то, что нужно.\nЧто изучаем: ${description.question}`;
  return [
    'Подтверждаю вопрос исследования и порог успеха.',
    `Вопрос: ${description.question}`,
    `Порог успеха: ${description.successThreshold}`,
  ].join('\n');
}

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

async function refreshMirror(
  memberId: string,
  taskId: string,
  event: 'ONTASKADD' | 'ONTASKUPDATE' = 'ONTASKUPDATE',
) {
  invalidateByPrefix(`${memberId}:`);
  if (isMockEnabled()) {
    const response = mockHandle('tasks.task.get', { taskId: String(taskId) }) as any;
    const task = response?.task ?? response;
    if (task) await saveTaskMirror(memberId, task);
  } else {
    await syncTaskMirror(memberId, taskId, event);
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
  const enums = [
    [input.kind, RND_KINDS],
    [input.questionType, RND_QUESTION_TYPES],
    [input.confidence, RND_CONFIDENCE],
    [input.recommendation, RND_DECISIONS],
  ] as const;
  for (const [value, allowed] of enums)
    if (value !== undefined && value !== null && !(allowed as readonly string[]).includes(value))
      throw new RndError('BAD_RND_FIELD', 'Неизвестное значение поля R&D', 400);
  if (
    input.deliverables !== undefined &&
    (!Array.isArray(input.deliverables) ||
      input.deliverables.some((value) => !RND_DELIVERABLES.includes(value)))
  )
    throw new RndError('BAD_RND_FIELD', 'Неизвестное значение «Что сдаём»', 400);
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
      hasRndSections(String(task.description || task.DESCRIPTION || '')))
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

    const previousState = rndStateFromTags(tags) || 'queue';
    const previous = parseRndDescription(task.description || task.DESCRIPTION);
    const description: RndDescription = { ...previous };
    for (const key of RND_TEXT_FIELD_KEYS) {
      const value = input[key];
      if (value !== undefined) description[key] = value;
    }
    const nextDescription = serializeRndDescription(description.base, description);

    // Права считаем по ролям до правки: иначе запрос сам назначил бы своего автора
    // инициатором и тут же подтвердил дизайн или применил решение от его имени.
    const creator = creatorId(task);
    const current = withRndRoles(tags, creator);
    const currentInitiator = rndPersonFromTags(current, 'initiator');
    // Пустая роль при пустом теге это не правка: карточка шлёт роли при каждом сохранении.
    const keepsRole = (role: 'initiator' | 'acceptor', value: string | null | undefined) =>
      value === undefined ||
      (value || null) === rndPersonFromTags(current, role) ||
      (!value && !rndPersonFromTags(tags, role));
    for (const role of ['initiator', 'acceptor'] as const) {
      if (keepsRole(role, input[role === 'initiator' ? 'initiatorId' : 'acceptorId'])) continue;
      if (!userId || (userId !== currentInitiator && userId !== rndLeadId()))
        throw new RndError(
          'RND_ROLE_FORBIDDEN',
          'Инициатора и принимающего меняет инициатор или лид R&D',
          403,
        );
    }

    let nextTags = [...tags];
    if (input.state !== undefined) nextTags = withRndState(nextTags, input.state);
    if (input.source !== undefined) nextTags = withRndSource(nextTags, input.source);
    if (input.kind !== undefined) nextTags = withRndKind(nextTags, input.kind);
    if (input.questionType !== undefined)
      nextTags = withRndQuestionType(nextTags, input.questionType);
    if (input.deliverables !== undefined)
      nextTags = withRndDeliverables(nextTags, input.deliverables);
    if (input.confidence !== undefined) nextTags = withRndConfidence(nextTags, input.confidence);
    if (input.recommendation !== undefined)
      nextTags = withRndRecommendation(nextTags, input.recommendation);
    if (input.limitHours !== undefined) nextTags = withRndLimit(nextTags, input.limitHours);
    if (input.initiatorId !== undefined)
      nextTags = withRndPerson(nextTags, 'initiator', input.initiatorId);
    if (input.acceptorId !== undefined)
      nextTags = withRndPerson(nextTags, 'acceptor', input.acceptorId);
    if (input.decision !== undefined) nextTags = withRndDecision(nextTags, input.decision);
    // Ушла из «Технологий»: инициатором снова становится постановщик, а не лид R&D,
    // если запрос не выбрал инициатора явно.
    if (
      rndSourceFromTags(tags) === 'tech' &&
      rndSourceFromTags(nextTags) !== 'tech' &&
      keepsRole('initiator', input.initiatorId)
    )
      nextTags = withRndPerson(nextTags, 'initiator', null);
    nextTags = withRndRoles(nextTags, creator);

    const state = rndStateFromTags(nextTags) || 'queue';
    const initiator = rndPersonFromTags(nextTags, 'initiator');
    const acceptor = rndPersonFromTags(nextTags, 'acceptor');
    // Подтверждение относится к конкретному вопросу и порогу: если дизайн вернули
    // или переписали до старта (в том числе тем же запросом, что стартует исследование),
    // инициатор подтверждает заново. После старта правка не снимает отметку: исследование
    // уже идёт, а порог меняют явно, с записью в задаче.
    if (
      state === 'queue' ||
      state === 'design' ||
      ((state === 'confirm' || previousState === 'confirm') &&
        (description.question !== previous.question ||
          description.successThreshold !== previous.successThreshold))
    )
      nextTags = withFlowTag(nextTags, RND_CONFIRMED_TAG, false);
    let comment = '';
    if (input.confirm) {
      if (state !== 'confirm')
        throw new RndError('RND_STATE_CONFLICT', 'Подтвердить можно только на «Подтверждении»');
      if (!initiator || initiator !== userId)
        throw new RndError('RND_CONFIRM_FORBIDDEN', 'Подтверждает инициатор исследования', 403);
      if (!isRndConfirmed(nextTags)) {
        nextTags = withFlowTag(nextTags, RND_CONFIRMED_TAG, true);
        comment = confirmationComment(description, rndKindFromTags(nextTags));
      }
    }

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
    assertNothingMissing(state, nextTags, description);
    if (RND_STATE_ORDER[state] >= RND_STATE_ORDER.active) {
      if (!responsibleId(task))
        throw new RndError('RND_RESPONSIBLE_REQUIRED', 'Назначьте ответственного');
      if (!initiator) throw new RndError('RND_INITIATOR_REQUIRED', 'Укажите инициатора');
      if (!acceptor) throw new RndError('RND_ACCEPTOR_REQUIRED', 'Укажите принимающего результат');
    }
    // Рекомендацию даёт R&D, а решение по ней остаётся за инициатором.
    if (
      (input.decision || (state === 'done' && previousState !== 'done')) &&
      initiator &&
      userId &&
      initiator !== userId
    )
      throw new RndError('RND_INITIATOR_MISMATCH', 'Решение по R&D принимает инициатор', 403);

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
    // Комментарий пишем после тегов: упади запись тегов, повторное нажатие оставило бы
    // в задаче второе подтверждение. Сбой комментария отметку не откатывает.
    let commentSaved = true;
    if (comment) {
      commentSaved = await call(
        'task.commentitem.add',
        { TASKID: Number(taskId), FIELDS: { POST_MESSAGE: comment } },
        true,
      ).then(
        (posted) => posted !== false,
        (error) => {
          console.error('[rnd] confirmation comment failed', error);
          return false;
        },
      );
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
      commentSaved,
    };
  });
}

export async function createRndTask(
  call: Call,
  memberId: string,
  userId: string,
  input: CreateRndInput,
) {
  const title = String(input.title || '').trim();
  if (!title) throw new RndError('RND_TITLE_REQUIRED', 'Укажите название', 400);
  if (!/^[1-9]\d{0,11}$/.test(String(input.projectId || '')))
    throw new RndError('BAD_PROJECT', 'Выберите проект', 400);
  if (!RND_SOURCES.includes(input.source))
    throw new RndError('BAD_RND_SOURCE', 'Неизвестный источник R&D', 400);
  if (input.deadline && !/^\d{4}-\d{2}-\d{2}/.test(input.deadline))
    throw new RndError('BAD_DEADLINE', 'Некорректный крайний срок', 400);
  const description = parseRndDescription('');
  description.why = input.why;
  description.decide = input.decide;
  description.constraints = input.constraints;
  description.context = input.context || '';
  let tags = withRndState(withDiscoveryStatus([], 'rnd'), 'queue');
  tags = withRndRoles(withRndSource(tags, input.source), userId);
  // Карточка в очереди уже должна читаться: R&D забирает её в «Дизайн» без вопросов к инициатору.
  assertNothingMissing('design', tags, description);
  const created = await call(
    'tasks.task.add',
    {
      fields: {
        TITLE: title,
        DESCRIPTION: serializeRndDescription('', description),
        GROUP_ID: Number(input.projectId),
        RESPONSIBLE_ID: Number(rndLeadId() || userId),
        ...(input.deadline ? { DEADLINE: input.deadline } : {}),
        TAGS: tags,
      },
    },
    true,
    true,
  );
  const taskId = String(created?.task?.id ?? created?.id ?? '');
  if (!/^\d+$/.test(taskId))
    throw new RndError('RND_CREATE_FAILED', 'Не удалось создать задачу', 502);
  await refreshMirror(memberId, taskId, 'ONTASKADD').catch((error) =>
    console.error('[rnd] mirror refresh failed', error),
  );
  return { taskId };
}
