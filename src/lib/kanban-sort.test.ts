import { describe, expect, it } from 'vitest';
import { kanbanSortParams, sortKanbanTasks } from './kanban-sort';

const task = (id: string, status: string, dueDate?: string) => ({
  id,
  status,
  dueDate,
  title: id,
  updatedDate: '2025-01-01',
});

describe('sortKanbanTasks', () => {
  it('keeps open tasks above completed ones and orders deadlines', () => {
    const sorted = sortKanbanTasks(
      [
        task('done', 'done', '2025-01-01'),
        task('later', 'new', '2025-01-12'),
        task('soon', 'new', '2025-01-10'),
      ] as any,
      'urgency',
    );
    expect(sorted.map((item) => item.id)).toEqual(['soon', 'later', 'done']);
  });
});

describe('kanbanSortParams', () => {
  it('asks for priority first, then nearest deadline', () => {
    expect(kanbanSortParams('prio')).toEqual({ sorts: 'prio:asc,deadline:asc' });
  });

  it('keeps urgency as ascending deadline', () => {
    expect(kanbanSortParams('urgency')).toEqual({ sortKey: 'deadline', sortDirection: 'asc' });
    expect(kanbanSortParams('title')).toEqual({ sortKey: 'title', sortDirection: 'asc' });
  });
});
