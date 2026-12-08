import type { BxTask } from '@/types/bitrix';

export type KanbanSort = 'urgency' | 'prio' | 'updated' | 'created' | 'deadline' | 'title';

// Сортирует сервер. Внутри одного приоритета ближний срок выше, иначе P1 шли
// в порядке номеров задач.
export function kanbanSortParams(sort: KanbanSort): Record<string, string> {
  if (sort === 'prio') return { sorts: 'prio:asc,deadline:asc' };
  if (sort === 'created') return { sortKey: 'created', sortDirection: 'desc' };
  return { sortKey: sort === 'urgency' ? 'deadline' : sort, sortDirection: 'asc' };
}

const dateValue = (value?: string) => {
  const time = value ? new Date(value).getTime() : NaN;
  return Number.isNaN(time) ? Number.MAX_SAFE_INTEGER : time;
};

export function sortKanbanTasks(tasks: BxTask[], sort: KanbanSort): BxTask[] {
  return [...tasks].sort((left, right) => {
    if ((left.status === 'done') !== (right.status === 'done'))
      return left.status === 'done' ? 1 : -1;
    if (sort === 'title') return left.title.localeCompare(right.title, 'ru');
    if (sort === 'updated') return dateValue(right.updatedDate) - dateValue(left.updatedDate);
    if (sort === 'created') return dateValue(right.createdDate) - dateValue(left.createdDate);
    const byDeadline = dateValue(left.dueDate) - dateValue(right.dueDate);
    return byDeadline || dateValue(right.updatedDate) - dateValue(left.updatedDate);
  });
}
