import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  // @ts-expect-error - vitest эмулирует window для cacheGet/cacheSet
  globalThis.window = { location: { search: '' } };
  const mem: Record<string, string> = {};
  globalThis.localStorage = {
    getItem: (key: string) => mem[key] ?? null,
    setItem: (key: string, value: string) => {
      mem[key] = value;
    },
    removeItem: (key: string) => {
      delete mem[key];
    },
    clear: () => {
      for (const key of Object.keys(mem)) delete mem[key];
    },
    key: (index: number) => Object.keys(mem)[index] ?? null,
    get length() {
      return Object.keys(mem).length;
    },
  } as Storage;
});

import { useKanbanStore } from './kanban';
import { MAX_CACHED_TASKS } from './task-cache';
import type { BxTask } from '@/types/bitrix';

const task = (id: string) => ({ id, title: id, projectId: '1', stageId: '2' }) as BxTask;
const originalFetch = global.fetch;

afterEach(() => {
  global.fetch = originalFetch;
});

beforeEach(() => {
  useKanbanStore.setState({
    tasks: [],
    allTasks: [],
    selectedTaskId: null,
    allTasksTotal: 0,
    allTasksLoaded: 0,
  });
});

describe('кэш задач стора', () => {
  it('setPagedTasks ограничивает allTasks и сохраняет открытую задачу', () => {
    const page = Array.from({ length: MAX_CACHED_TASKS + 1 }, (_, i) => task(`${i}`));
    useKanbanStore.setState({ selectedTaskId: `${MAX_CACHED_TASKS}` });

    useKanbanStore.getState().setPagedTasks(page, page.length);

    const state = useKanbanStore.getState();
    expect(state.allTasks).toHaveLength(MAX_CACHED_TASKS);
    expect(state.allTasks[0].id).toBe('0');
    expect(state.allTasks.some((item) => item.id === `${MAX_CACHED_TASKS}`)).toBe(true);
  });

  it('setPagedTasks не стирает детали уже открытой задачи', () => {
    const detailed = {
      ...task('0'),
      comments: [{ id: 'c1', text: 'Комментарий' }],
      checklist: [{ id: 'check-1', title: 'Пункт' }],
    } as BxTask;
    useKanbanStore.setState({ allTasks: [detailed] });

    useKanbanStore.getState().setPagedTasks([task('0')], 1);

    const cached = useKanbanStore.getState().allTasks[0];
    expect(cached.comments).toBe(detailed.comments);
    expect(cached.checklist).toBe(detailed.checklist);
  });

  it('setPagedTasks не возвращает старое поле поверх оптимистичной правки', () => {
    const optimistic = {
      ...task('0'),
      title: 'Новое',
      tags: ['M'],
      updatedDate: '2026-12-07T10:00:00.000Z',
      comments: [{ id: 'c1', text: 'Комментарий' }],
    } as BxTask;
    useKanbanStore.setState({ allTasks: [optimistic] });

    useKanbanStore
      .getState()
      .setPagedTasks(
        [{ ...task('0'), title: 'Старое', tags: ['XS'], updatedDate: '2026-12-07T09:59:00.000Z' }],
        1,
      );

    const cached = useKanbanStore.getState().allTasks[0];
    expect(cached.title).toBe('Новое');
    expect(cached.tags).toEqual(['M']);
    expect(cached.comments).toBe(optimistic.comments);
  });

  it('loadAllTasks использует отдельный offset после обрезки кэша', async () => {
    useKanbanStore.setState({
      allTasks: Array.from({ length: MAX_CACHED_TASKS }, (_, i) => task(`old-${i}`)),
      allTasksLoaded: MAX_CACHED_TASKS,
    });
    global.fetch = vi.fn(async (url: string) => {
      expect(String(url)).toContain(`offset=${MAX_CACHED_TASKS}`);
      return {
        ok: true,
        json: async () => ({
          tasks: Array.from({ length: 50 }, (_, i) => ({
            id: `new-${i}`,
            title: `new-${i}`,
            status: '1',
            priority: '1',
            group: { id: '1' },
          })),
          total: 1000,
          nextOffset: MAX_CACHED_TASKS + 50,
        }),
      } as Response;
    }) as typeof fetch;

    await useKanbanStore.getState().loadAllTasks(true);

    const state = useKanbanStore.getState();
    expect(state.allTasksLoaded).toBe(MAX_CACHED_TASKS + 50);
    expect(state.allTasks).toHaveLength(MAX_CACHED_TASKS);
    expect(state.allTasks[0].id).toBe('new-0');
  });

  it('rememberTask кладёт задачу в оба списка и не раздувает кэш', () => {
    useKanbanStore.setState({
      allTasks: Array.from({ length: MAX_CACHED_TASKS }, (_, i) => task(`old-${i}`)),
    });

    useKanbanStore.getState().rememberTask(task('new'));

    const state = useKanbanStore.getState();
    expect(state.allTasks).toHaveLength(MAX_CACHED_TASKS);
    expect(state.allTasks[0].id).toBe('new');
    expect(state.tasks.some((item) => item.id === 'new')).toBe(true);
  });

  it('rememberTask не затирает уже загруженные детали задачи', () => {
    const detailed = { ...task('new'), comments: [{ id: 'c1', text: 'Комментарий' }] } as BxTask;
    useKanbanStore.setState({ allTasks: [detailed] });

    useKanbanStore.getState().rememberTask(task('new'));

    expect(useKanbanStore.getState().allTasks[0]).toBe(detailed);
  });
});
