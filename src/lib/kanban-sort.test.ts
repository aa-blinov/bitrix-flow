import { describe, expect, it } from 'vitest';
import { kanbanSortParams, sortKanbanTasks } from './kanban-sort';

const task = (id: string, status: string, dueDate?: string, createdDate = '2025-01-01') => ({
  id,
  status,
  dueDate,
  title: id,
  createdDate,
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

  it('puts the newest tasks first when sorted by creation date', () => {
    const sorted = sortKanbanTasks(
      [
        task('old', 'new', undefined, '2025-01-01'),
        task('done', 'done', undefined, '2025-03-01'),
        task('fresh', 'new', undefined, '2025-02-01'),
      ] as any,
      'created',
    );
    expect(sorted.map((item) => item.id)).toEqual(['fresh', 'old', 'done']);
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

  it('asks for the newest tasks first by creation date', () => {
    expect(kanbanSortParams('created')).toEqual({ sortKey: 'created', sortDirection: 'desc' });
  });
});
