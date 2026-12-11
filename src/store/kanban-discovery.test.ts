import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  // @ts-expect-error - bitrix24 выбирает клиентский кэш на загрузке модуля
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
    key: (index: number) => Object.keys(mem)[index],
    get length() {
      return Object.keys(mem).length;
    },
  } as Storage;
});

import { useKanbanStore } from './kanban';
import type { BxTask } from '@/types/bitrix';

const task = (tags: string[]): BxTask => ({
  id: '1',
  projectId: '10',
  title: 'Задача',
  description: 'Описание',
  status: 'new',
  priority: 'medium',
  createdDate: '',
  updatedDate: '',
  estimate: 0,
  actualTime: 0,
  comments: [],
  checklist: [],
  timeEntries: [],
  subtasks: [],
  stageId: '100',
  tags,
});

const originalFetch = global.fetch;

beforeEach(() => {
  useKanbanStore.setState({
    tasks: [],
    allTasks: [],
    subtasks: {},
    taskFiltersScope: 'test',
  } as any);
});

afterEach(() => {
  global.fetch = originalFetch;
});

describe('Discovery store mutations', () => {
  it('applies returned tags even when the follow-up task read fails', async () => {
    useKanbanStore.setState({
      tasks: [task(['discovery:ready'])],
      allTasks: [task(['discovery:ready'])],
    });
    global.fetch = vi.fn(async (url: any) => {
      if (String(url).includes('/api/discovery'))
        return {
          ok: true,
          json: async () => ({
            taskId: '1',
            tags: ['P1', 'M'],
            discoveryStatus: null,
            discoveryChecks: { acceptance: false, dependencies: false, blockers: false },
            transitioned: true,
          }),
        } as Response;
      return { ok: false, json: async () => ({ error: 'READ_FAILED' }) } as Response;
    }) as any;

    await useKanbanStore.getState().updateDiscoveryTask('1', { status: 'ready' });

    expect(useKanbanStore.getState().tasks[0].tags).toEqual(['P1', 'M']);
    expect(useKanbanStore.getState().allTasks[0].tags).toEqual(['P1', 'M']);
  });

  it('moves a task between releases through the dedicated API and preserves sprint tags', async () => {
    useKanbanStore.setState({ tasks: [task(['release:1', 'sprint:7', 'P1'])], allTasks: [] });
    let body = '';
    global.fetch = vi.fn(async (url: any, init: any) => {
      if (String(url).includes('/api/releases')) {
        body = String(init?.body || '');
        return {
          ok: true,
          json: async () => ({ taskId: '1', releaseId: '2', moved: true }),
        } as Response;
      }
      return { ok: false, json: async () => ({ error: 'READ_FAILED' }) } as Response;
    }) as any;

    await useKanbanStore.getState().setTaskRelease('1', '2');

    expect(JSON.parse(body)).toEqual({ action: 'moveTask', taskId: '1', to: '2' });
    expect(useKanbanStore.getState().tasks[0].tags).toEqual(['sprint:7', 'P1', 'release:2']);
  });

  it('переносит задачу в спринт через API спринтов и сохраняет тег релиза', async () => {
    useKanbanStore.setState({ tasks: [task(['release:1', 'P1', 'M'])], allTasks: [] });
    let body = '';
    global.fetch = vi.fn(async (url: any, init: any) => {
      if (String(url).includes('/api/sprints')) {
        body = String(init?.body || '');
        return {
          ok: true,
          json: async () => ({ taskId: '1', sprintId: '7', moved: true }),
        } as Response;
      }
      return { ok: false, json: async () => ({ error: 'READ_FAILED' }) } as Response;
    }) as any;

    await useKanbanStore
      .getState()
      .setTaskSprint('1', { id: '7', name: 'Неделя 50', status: 'active' });

    expect(JSON.parse(body)).toEqual({ action: 'moveTask', taskId: '1', to: '7' });
    expect(useKanbanStore.getState().tasks[0]).toMatchObject({
      tags: ['release:1', 'P1', 'M', 'sprint:7'],
      sprintId: '7',
      sprintName: 'Неделя 50',
      sprintStatus: '3',
    });
  });

  it('возвращает задачу в бэклог и не трогает теги при отказе портала', async () => {
    useKanbanStore.setState({ tasks: [task(['sprint:7', 'XL'])], allTasks: [] });
    let body = '';
    global.fetch = vi.fn(async (url: any, init: any) => {
      body = String(init?.body || '');
      return {
        ok: false,
        json: async () => ({ error: 'XL_NOT_PLANNABLE', message: 'XL в спринт не попадает' }),
      } as Response;
    }) as any;

    await expect(useKanbanStore.getState().setTaskSprint('1', null)).rejects.toThrow(
      'XL в спринт не попадает',
    );

    expect(JSON.parse(body)).toEqual({ action: 'moveTask', taskId: '1', to: 'backlog' });
    expect(useKanbanStore.getState().tasks[0].tags).toEqual(['sprint:7', 'XL']);
  });

  it('changes priority from the fresh tag list, preserving a newer Discovery status', async () => {
    useKanbanStore.setState({ tasks: [task(['discovery:initiative', 'P2', 'M'])], allTasks: [] });
    let updateBody = '';
    global.fetch = vi.fn(async (url: any, init: any) => {
      const target = String(url);
      if (target.includes('tasks.task.get')) {
        const tagged = target.includes('TAGS') || String(init?.body || '').includes('TAGS');
        return {
          ok: true,
          json: async () => ({
            result: {
              task: tagged
                ? { id: '1', tags: ['discovery:requirements', 'P2', 'M'] }
                : {
                    id: '1',
                    title: 'Задача',
                    description: 'Описание',
                    status: '2',
                    priority: '1',
                    groupId: '10',
                  },
            },
          }),
        } as Response;
      }
      if (target.includes('tasks.task.update')) {
        updateBody = String(init?.body || '');
        return { ok: true, json: async () => ({ result: { task: { id: '1' } } }) } as Response;
      }
      return { ok: true, json: async () => ({ result: {} }) } as Response;
    }) as any;

    await useKanbanStore.getState().setTaskPrio('1', 'P1');

    const fields = JSON.parse(new URLSearchParams(updateBody).get('fields') || '{}');
    expect(fields.TAGS).toEqual(['discovery:requirements', 'M', 'P1']);
  });

  it('adds an ordinary tag to the fresh tag list, not a stale render snapshot', async () => {
    useKanbanStore.setState({ tasks: [task(['discovery:initiative', 'old'])], allTasks: [] });
    let updateBody = '';
    global.fetch = vi.fn(async (url: any, init: any) => {
      const target = String(url);
      if (target.includes('tasks.task.get')) {
        const tagged = target.includes('TAGS') || String(init?.body || '').includes('TAGS');
        return {
          ok: true,
          json: async () => ({
            result: {
              task: tagged
                ? { id: '1', tags: ['discovery:requirements', 'old', 'new'] }
                : {
                    id: '1',
                    title: 'Задача',
                    description: 'Описание',
                    status: '2',
                    priority: '1',
                    groupId: '10',
                  },
            },
          }),
        } as Response;
      }
      if (target.includes('tasks.task.update')) {
        updateBody = String(init?.body || '');
        return { ok: true, json: async () => ({ result: { task: { id: '1' } } }) } as Response;
      }
      return { ok: true, json: async () => ({ result: {} }) } as Response;
    }) as any;

    await useKanbanStore.getState().addTaskTag('1', 'extra');

    const fields = JSON.parse(new URLSearchParams(updateBody).get('fields') || '{}');
    expect(fields.TAGS).toEqual(['discovery:requirements', 'old', 'new', 'extra']);
  });
});
