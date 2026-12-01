import type { BxTask } from '@/types/bitrix';

// allTasks остаётся общим кэшем для карточек, сводки и нагрузки, но не должен
// расти всю сессию. Текущая страница всегда кладётся в начало, открытая задача
// не выселяется даже когда она оказалась за этой границей.
export const MAX_CACHED_TASKS = 500;
export const MAX_SUBTASK_CACHES = 200;

export function trimTaskCache(
  tasks: BxTask[],
  selectedTaskId: string | null,
  fallback: BxTask[] = [],
): BxTask[] {
  if (tasks.length <= MAX_CACHED_TASKS) return tasks;
  const selected =
    tasks.find((task) => task.id === selectedTaskId) ||
    fallback.find((task) => task.id === selectedTaskId);
  const selectedInHead =
    selected && tasks.slice(0, MAX_CACHED_TASKS).some((task) => task.id === selected.id);
  const kept = tasks.slice(0, MAX_CACHED_TASKS - (selected && !selectedInHead ? 1 : 0));
  if (selected && !kept.some((task) => task.id === selected.id)) kept.push(selected);
  return kept;
}

export function trimSubtaskCache(
  cache: Record<string, BxTask[]>,
  parentId: string,
  tasks: BxTask[],
): Record<string, BxTask[]> {
  const next = { ...cache };
  delete next[parentId];
  next[parentId] = tasks;
  const keys = Object.keys(next);
  for (const key of keys.slice(0, Math.max(0, keys.length - MAX_SUBTASK_CACHES))) delete next[key];
  return next;
}
