import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Заставляем bitrix24.ts работать в «браузерном» режиме (in-memory cache),
// чтобы он не пытался динамически импортировать серверный mongo.ts и не
// ходил в настоящий MongoDB. isClient вычисляется один раз при загрузке
// модуля, поэтому настройку нужно выполнить ДО импорта bitrix24.
vi.hoisted(() => {
  // @ts-expect-error - vitest эмулирует window для cacheGet/cacheSet/memoryCache
  globalThis.window = { location: { search: '' } };
  const mem: Record<string, string> = {};
  globalThis.localStorage = {
    getItem: (k: string) => mem[k] ?? null,
    setItem: (k: string, v: string) => {
      mem[k] = v;
    },
    removeItem: (k: string) => {
      delete mem[k];
    },
    clear: () => {
      for (const k of Object.keys(mem)) delete mem[k];
    },
    key: (i: number) => Object.keys(mem)[i] ?? null,
    get length() {
      return Object.keys(mem).length;
    },
  } as any;
});

import { EMPTY_FILTERS } from '@/lib/task-filters';
import { useKanbanStore } from './kanban';

describe('setSelectedProject: грузит стадии и не выбирает задачи проекта', () => {
  const events: string[] = [];
  const originalFetch = global.fetch;

  beforeEach(() => {
    events.length = 0;

    // Сброс стора между тестами, чтобы не было bleed-over между прогонами.
    useKanbanStore.setState({
      stages: [],
      tasks: [],
      subtasks: {},
      isLoading: false,
      isLoadingMore: false,
      isLoadingTask: false,
      selectedProjectId: null,
      selectedTaskId: null,
      hasMoreTasks: false,
      filters: {
        search: '',
        assigneeId: '',
        priority: '',
        status: '',
        hasDeadline: false,
        overdue: false,
        showCompleted: true,
      },
    } as any);

    global.fetch = vi.fn(async (url: any) => {
      const target = String(url || '');

      // Stages — медленнее, как часто и бывает в реальности (больше записей).
      if (target.includes('task.stages.get')) {
        events.push('stages:start');
        await new Promise((r) => setTimeout(r, 80));
        events.push('stages:end');
        return {
          ok: true,
          json: async () => ({
            result: {
              NEW: {
                ID: 'NEW',
                TITLE: 'New',
                SORT: '100',
                COLOR: '47d1e2',
                SYSTEM_TYPE: 'NEW',
              },
            },
          }),
        } as Response;
      }

      // Tasks — быстрее.
      if (target.includes('tasks.task.list')) {
        events.push('tasks:start');
        await new Promise((r) => setTimeout(r, 10));
        events.push('tasks:end');
        return {
          ok: true,
          json: async () => ({
            result: {
              tasks: [{ id: '1', title: 'T1', stageId: 'NEW', status: '2', priority: '1' }],
              total: 1,
              next: null,
            },
          }),
        } as Response;
      }

      return { ok: true, json: async () => ({ result: {} }) } as Response;
    }) as any;
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('запрашивает стадии и не тянет задачи проекта: их грузят доска и список', async () => {
    await useKanbanStore.getState().setSelectedProject('group-1');
    await new Promise((r) => setTimeout(r, 200));

    // Стадии нужны доске сразу.
    expect(events.indexOf('stages:start')).toBeGreaterThanOrEqual(0);
    expect(events.indexOf('stages:end')).toBeGreaterThan(events.indexOf('stages:start'));

    // А вот вторая выборка тех же задач из Битрикса не нужна: и доска, и
    // список берут их постранично из зеркала, поэтому проект открывался
    // с двойной загрузкой.
    expect(events).not.toContain('tasks:start');
    expect(useKanbanStore.getState().isLoading).toBe(false);
  });

  it('откладывает стадии для холодной доски', async () => {
    await useKanbanStore.getState().setSelectedProject('group-1', { deferStages: true });
    await new Promise((resolve) => setTimeout(resolve, 100));

    expect(events).not.toContain('stages:start');
    expect(useKanbanStore.getState().selectedProjectId).toBe('group-1');
  });

  it('не записывает стадии невыбранного проекта', () => {
    useKanbanStore.setState({ selectedProjectId: 'group-2', stages: [], stagesLoadedFor: null });
    useKanbanStore.getState().setProjectStages('group-1', [
      {
        id: 'A',
        name: 'A',
        color: '47d1e2',
        sort: 100,
        systemType: 'PROCESS',
        entityId: 'group-1',
      },
    ]);

    expect(useKanbanStore.getState().stages).toEqual([]);
    expect(useKanbanStore.getState().stagesLoadedFor).toBeNull();
  });

  it('не применяет стадии прошлого проекта после быстрого перехода', async () => {
    let resolveFirst: ((response: Response) => void) | undefined;
    global.fetch = vi.fn((url: any, init?: RequestInit) => {
      const entity = new URLSearchParams(String(init?.body || '')).get('entityId');
      if (entity === 'race-a')
        return new Promise<Response>((resolve) => {
          resolveFirst = resolve;
        });
      return Promise.resolve({
        ok: true,
        json: async () => ({
          result: {
            B: { ID: 'B', TITLE: 'Stage B', SORT: '100', COLOR: '47d1e2' },
          },
        }),
      } as Response);
    }) as any;

    useKanbanStore.setState({ selectedProjectId: 'race-a', stages: [], stagesLoadedFor: null });
    const first = useKanbanStore.getState().loadStages('race-a');
    useKanbanStore.setState({ selectedProjectId: 'race-b' });
    const second = useKanbanStore.getState().loadStages('race-b');
    await second;
    resolveFirst?.({
      ok: true,
      json: async () => ({
        result: {
          A: { ID: 'A', TITLE: 'Stage A', SORT: '100', COLOR: '47d1e2' },
        },
      }),
    } as Response);
    await first;

    expect(useKanbanStore.getState().stages.map((stage) => stage.id)).toEqual(['B']);
    expect(useKanbanStore.getState().stagesLoadedFor).toBe('race-b');
  });

  it('не отправляет задаче стадию другого проекта', async () => {
    let updated = false;
    global.fetch = vi.fn(async (url: any) => {
      const target = String(url);
      if (target.includes('task.stages.get'))
        return {
          ok: true,
          json: async () => ({
            result: {
              S11: { ID: 'S11', TITLE: 'Stage 11', SORT: '100', COLOR: '47d1e2' },
            },
          }),
        } as Response;
      if (target.includes('tasks.task.update')) {
        updated = true;
        return { ok: true, json: async () => ({ result: true }) } as Response;
      }
      return { ok: true, json: async () => ({ result: {} }) } as Response;
    }) as any;

    const task = { id: '1', projectId: 'validation-11', stageId: 'S11' } as any;
    useKanbanStore.setState({
      selectedProjectId: 'validation-10',
      stages: [{ id: 'S10', entityId: 'validation-10' } as any],
      tasks: [task],
      allTasks: [task],
    });

    await expect(useKanbanStore.getState().moveTaskToStage('1', 'S10')).rejects.toThrow(
      'Фаза не относится к проекту задачи',
    );
    expect(updated).toBe(false);
  });
});

describe('updateTaskField: отфильтрованные списки перечитываются после правки', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    const task = { id: '1', title: 'Было', projectId: '10', assigneeId: '2' } as any;
    useKanbanStore.setState({
      tasks: [task],
      allTasks: [task],
      users: [],
      tasksVersion: 0,
      // Активный фильтр «Переработка»: правка оценки меняет состав выборки.
      taskFilters: { ...EMPTY_FILTERS, overrun: 'on' },
    });
  });

  afterEach(() => {
    global.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('поднимает версию после успешного сохранения', async () => {
    global.fetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({ result: { task: { id: '1' } } }),
    })) as any;

    await useKanbanStore.getState().updateTaskField('1', 'estimate', 8);

    expect(useKanbanStore.getState().tasks[0].estimate).toBe(8);
    expect(useKanbanStore.getState().tasksVersion).toBe(1);
  });

  it('выбирает действие по переданному текущему статусу, а не по устаревшему кэшу', async () => {
    const stale = { id: '1', title: 'Задача', projectId: '10', status: 'new' } as any;
    useKanbanStore.setState({ tasks: [stale], allTasks: [stale] });
    const calls: string[] = [];
    global.fetch = vi.fn(async (url: any) => {
      calls.push(String(url));
      return { ok: true, json: async () => ({ result: true }) } as Response;
    }) as any;

    await useKanbanStore.getState().updateTaskField('1', 'status', 'done', 'testing');

    expect(calls).toContain('/api/bitrix/tasks.task.approve');
    expect(calls).not.toContain('/api/bitrix/tasks.task.complete');
  });

  it('не поднимает версию, если сохранение упало', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    global.fetch = vi.fn(async () => {
      throw new Error('network');
    }) as any;

    await expect(useKanbanStore.getState().updateTaskField('1', 'estimate', 8)).rejects.toThrow();

    expect(useKanbanStore.getState().tasks[0].estimate).toBeUndefined();
    expect(useKanbanStore.getState().tasksVersion).toBe(0);
  });

  it('обновляет базовые поля закэшированной задачи и сохраняет детали', () => {
    const previous = {
      id: '1',
      title: 'Было',
      projectId: '10',
      comments: [{ id: 'c1' }],
      checklist: [{ id: 'k1' }],
      timeEntries: [{ id: 't1' }],
      subtasks: [{ id: 's1' }],
      results: [{ id: 'r1' }],
    } as any;
    useKanbanStore.setState({ tasks: [previous], allTasks: [previous] });

    useKanbanStore.getState().rememberTask({
      ...previous,
      title: 'Стало',
      tags: ['M'],
      comments: [],
      checklist: [],
      timeEntries: [],
      subtasks: [],
      results: [],
    });

    const task = useKanbanStore.getState().tasks[0];
    expect(task.title).toBe('Стало');
    expect(task.tags).toEqual(['M']);
    expect(task.comments).toBe(previous.comments);
    expect(task.checklist).toBe(previous.checklist);
    expect(task.timeEntries).toBe(previous.timeEntries);
    expect(task.subtasks).toBe(previous.subtasks);
    expect(task.results).toBe(previous.results);
  });

  it('перечитывает зависимые экраны после правки заголовка', async () => {
    global.fetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({ result: { task: { id: '1' } } }),
    })) as any;

    await useKanbanStore.getState().updateTaskField('1', 'title', 'Стало');

    expect(useKanbanStore.getState().tasks[0].title).toBe('Стало');
    expect(useKanbanStore.getState().tasksVersion).toBe(1);
  });
});

describe('updateTaskField: подзадачи обновляются во всех кэшах', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    const subtask = {
      id: '2',
      parentId: '1',
      projectId: '10',
      title: 'Подзадача',
      status: 'new',
      comments: [],
      checklist: [],
      timeEntries: [],
      subtasks: [],
      results: [],
    } as any;
    const parent = {
      id: '1',
      projectId: '10',
      title: 'Родитель',
      status: 'new',
      subtasks: [subtask],
      comments: [],
      checklist: [],
      timeEntries: [],
      results: [],
    } as any;
    useKanbanStore.setState({
      tasks: [parent],
      allTasks: [parent],
      subtasks: { '1': [subtask] },
      users: [],
      taskFilters: { ...EMPTY_FILTERS },
      tasksVersion: 0,
    });
  });

  afterEach(() => {
    global.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('галка подзадачи сразу меняет состояние и откатывается через undo', async () => {
    global.fetch = vi.fn(async () => ({ ok: true, json: async () => ({ result: true }) })) as any;

    const undo = await useKanbanStore.getState().moveTask('2', 'done');

    expect(undo).toMatchObject({ taskId: '2', field: 'status', before: 'new', after: 'done' });
    expect(useKanbanStore.getState().subtasks['1'][0].status).toBe('done');
    expect(useKanbanStore.getState().tasks[0].subtasks[0].status).toBe('done');
    expect(useKanbanStore.getState().allTasks[0].subtasks[0].status).toBe('done');

    await useKanbanStore.getState().undoTaskField('2', undo!);

    expect(useKanbanStore.getState().subtasks['1'][0].status).toBe('new');
    expect(useKanbanStore.getState().tasks[0].subtasks[0].status).toBe('new');
  });

  it('ошибка портала возвращает подзадачу в прежнее состояние', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    global.fetch = vi.fn(async () => {
      throw new Error('network');
    }) as any;

    await expect(useKanbanStore.getState().moveTask('2', 'done')).rejects.toThrow('network');

    expect(useKanbanStore.getState().subtasks['1'][0].status).toBe('new');
    expect(useKanbanStore.getState().tasks[0].subtasks[0].status).toBe('new');
  });
});
