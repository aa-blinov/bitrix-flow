import type { SprintTask } from './sprint-shared';

type TaskState = Pick<
  SprintTask,
  'id' | 'sprintId' | 'size' | 'responsibleId' | 'deadline' | 'prio' | 'kind'
>;
type Body = Record<string, unknown>;

const text = (value: unknown) => String(value ?? '');
const sameDate = (left: unknown, right: unknown) =>
  text(left).slice(0, 10) === text(right).slice(0, 10);

/** Значения, которые должны остаться нетронутыми перед повтором или отменой. */
export function expectedForAction(body: Body, before: TaskState): Partial<TaskState> {
  if (body.action === 'moveTask') return { sprintId: before.sprintId };
  if (body.action === 'setSize') return { size: before.size };
  if (body.action === 'setAssignee') return { responsibleId: before.responsibleId };
  if (body.action === 'setDeadline') return { deadline: before.deadline };
  if (body.action === 'setMeta' && body.kind === 'prio') return { prio: before.prio };
  if (body.action === 'setMeta' && body.kind === 'type') return { kind: before.kind };
  return {};
}

/** Обратная запись для тех же полей. Структурные действия не отменяем вслепую. */
export function inverseForAction(body: Body, before: TaskState): Body | null {
  if (body.action === 'moveTask')
    return { action: 'moveTask', taskId: body.taskId, to: before.sprintId || 'backlog' };
  if (body.action === 'setSize')
    return { action: 'setSize', taskId: body.taskId, size: before.size || '' };
  if (body.action === 'setAssignee')
    return { action: 'setAssignee', taskId: body.taskId, responsibleId: before.responsibleId };
  if (body.action === 'setDeadline')
    return {
      action: 'setDeadline',
      taskId: body.taskId,
      deadline: text(before.deadline).slice(0, 10),
    };
  if (body.action === 'setMeta' && body.kind === 'prio')
    return { action: 'setMeta', taskId: body.taskId, kind: 'prio', value: before.prio || '' };
  if (body.action === 'setMeta' && body.kind === 'type')
    return { action: 'setMeta', taskId: body.taskId, kind: 'type', value: before.kind || '' };
  return null;
}

export function matchesExpected(task: TaskState, expected: Partial<TaskState>) {
  return (Object.entries(expected) as Array<[keyof TaskState, unknown]>).every(([key, value]) => {
    if (key === 'deadline') return sameDate(task.deadline, value);
    return (task[key] ?? null) === (value ?? null);
  });
}

/** Уже применён ли желаемый результат: потерянный ответ не нужно повторять. */
export function actionMatches(task: TaskState, body: Body) {
  if (body.action === 'moveTask')
    return (task.sprintId || null) === (body.to === 'backlog' ? null : text(body.to));
  if (body.action === 'setSize') return (task.size || null) === (text(body.size) || null);
  if (body.action === 'setAssignee') return task.responsibleId === text(body.responsibleId);
  if (body.action === 'setDeadline') return sameDate(task.deadline, body.deadline);
  if (body.action === 'setMeta' && body.kind === 'prio')
    return (task.prio || null) === (text(body.value) || null);
  if (body.action === 'setMeta' && body.kind === 'type')
    return (task.kind || null) === (text(body.value) || null);
  return false;
}
