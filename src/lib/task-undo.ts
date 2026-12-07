import type { BxTask } from '@/types/bitrix';

export type TaskFieldUndo = {
  taskId: string;
  field: string;
  before: unknown;
  after: unknown;
};

export type TaskStageUndo = {
  taskId: string;
  before: string;
  after: string;
};

export type TaskProjectUndo = {
  taskId: string;
  before: { projectId: string; stageId: string };
  after: { projectId: string; stageId: string };
};

export type TaskEntityUndo<T> = {
  taskId: string;
  entityId: string;
  before: T | null;
  after: T | null;
};

export function taskFieldValue(task: BxTask, field: string): unknown {
  if (field === 'deadline') return task.dueDate;
  if (field === 'assigneeId') return task.assigneeId || '';
  if (field === 'creatorId') return task.creatorId || '';
  if (field === 'accompliceIds') return task.accompliceIds || [];
  if (field === 'auditorIds') return task.auditorIds || [];
  return (task as unknown as Record<string, unknown>)[field];
}

export function sameTaskValue(left: unknown, right: unknown) {
  if (Array.isArray(left) || Array.isArray(right)) {
    const a = Array.isArray(left) ? left : [];
    const b = Array.isArray(right) ? right : [];
    return a.length === b.length && a.every((value, index) => value === b[index]);
  }
  return (left ?? null) === (right ?? null);
}

export function canUndoTaskField(task: BxTask, field: string, after: unknown) {
  return sameTaskValue(taskFieldValue(task, field), after);
}

/** Возвращает только неудавшееся поле, не затирая параллельные правки остальных. */
export function restoreTaskField(
  task: BxTask,
  field: string,
  attemptedAfter: unknown,
  beforeTask: BxTask,
) {
  if (!canUndoTaskField(task, field, attemptedAfter)) return task;
  if (field === 'assigneeId')
    return {
      ...task,
      assigneeId: beforeTask.assigneeId || '',
      assigneeName: beforeTask.assigneeName || '',
    };
  if (field === 'creatorId')
    return {
      ...task,
      creatorId: beforeTask.creatorId || '',
      creatorName: beforeTask.creatorName || '',
    };
  if (field === 'deadline') return { ...task, dueDate: beforeTask.dueDate };
  if (field === 'tags') return { ...task, tags: beforeTask.tags || [] };
  return { ...task, [field]: taskFieldValue(beforeTask, field) } as BxTask;
}

export function reapplyTaskFieldIfCurrent(
  task: BxTask,
  field: string,
  attemptedAfter: unknown,
  update: Partial<BxTask>,
) {
  if (!canUndoTaskField(task, field, attemptedAfter)) return task;
  return { ...task, ...update };
}
