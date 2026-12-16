import { describe, expect, it } from 'vitest';
import { useKanbanStore } from './kanban';
import { EMPTY_FILTERS } from '@/lib/task-filters';

describe('filter scopes', () => {
  it('возвращает набор экрана при возврате на него', () => {
    useKanbanStore.setState({
      taskFilters: EMPTY_FILTERS,
      taskFiltersByScope: {},
      taskFiltersScope: '',
    } as any);
    const store = useKanbanStore.getState();

    store.enterFilterScope('all', EMPTY_FILTERS);
    useKanbanStore.getState().setTaskFilter('creator', '9');
    // Ушли на другой экран: там чисто.
    useKanbanStore.getState().enterFilterScope('project:95', EMPTY_FILTERS);
    expect(useKanbanStore.getState().taskFilters.creator).toBe('all');
    // Вернулись — набор на месте.
    useKanbanStore.getState().enterFilterScope('all', EMPTY_FILTERS);
    expect(useKanbanStore.getState().taskFilters.creator).toBe('9');
  });

  it('переход в тот же scope по новой ссылке заменяет прежний набор', () => {
    useKanbanStore.setState({
      taskFilters: EMPTY_FILTERS,
      taskFiltersByScope: {},
      taskFiltersScope: '',
    } as any);
    useKanbanStore.getState().enterFilterScope('all', EMPTY_FILTERS);
    useKanbanStore.getState().setTaskFilter('deadline', 'none');
    useKanbanStore.getState().enterFilterScope('all', {
      ...EMPTY_FILTERS,
      deadline: 'overdue',
    });
    expect(useKanbanStore.getState().taskFilters.deadline).toBe('overdue');
  });

  it('старый сохранённый набор получает новые поля по умолчанию', () => {
    useKanbanStore.setState({
      taskFilters: EMPTY_FILTERS,
      taskFiltersByScope: { all: { creator: '9' } as any },
      taskFiltersScope: 'other',
    } as any);
    useKanbanStore.getState().enterFilterScope('all', EMPTY_FILTERS);
    expect(useKanbanStore.getState().taskFilters).toMatchObject({
      creator: '9',
      client: 'all',
      size: 'all',
      flags: 'all',
    });
  });

  it('значения из ссылки перекрывают сохранённые', () => {
    useKanbanStore.setState({
      taskFilters: EMPTY_FILTERS,
      taskFiltersByScope: { all: { ...EMPTY_FILTERS, creator: '9', deadline: 'week' } },
      taskFiltersScope: 'other',
    } as any);
    useKanbanStore.getState().enterFilterScope('all', { ...EMPTY_FILTERS, deadline: 'overdue' });
    const filters = useKanbanStore.getState().taskFilters;
    expect(filters.deadline).toBe('overdue');
    expect(filters.creator).toBe('9');
  });
});
