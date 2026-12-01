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
import type { BxTask } from '@/types/bitrix';

const originalFetch = global.fetch;

beforeEach(() => {
  useKanbanStore.setState({
    tasks: [
      {
        id: 'details-1',
        title: 'Задача',
        projectId: '1',
        stageId: '2',
        chatId: '555',
        comments: [],
      } as unknown as BxTask,
    ],
    allTasks: [],
    users: [],
    subtasks: {},
    isLoadingTask: false,
  });
});

afterEach(() => {
  global.fetch = originalFetch;
});

describe('loadTaskDetails', () => {
  it('не теряет детали, если базовая задача пришла позже', async () => {
    useKanbanStore.setState({ tasks: [], allTasks: [] });
    let releaseTask: (value: unknown) => void = () => {};
    const taskResult = new Promise<unknown>((resolve) => {
      releaseTask = resolve;
    });
    let checklistRequested = false;
    global.fetch = vi.fn(async (url: any) => {
      const target = String(url);
      if (target.includes('tasks.task.get')) {
        return { ok: true, json: async () => ({ result: await taskResult }) } as Response;
      }
      if (target.includes('task.checklistitem.getlist')) {
        checklistRequested = true;
        return {
          ok: true,
          json: async () => ({ result: [{ ID: '2', TITLE: 'После задачи', IS_COMPLETE: 'N' }] }),
        } as Response;
      }
      if (target.includes('task.commentitem.getlist')) {
        return { ok: true, json: async () => ({ result: [] }) } as Response;
      }
      if (target.includes('im.dialog.messages.get')) {
        return { ok: true, json: async () => ({ result: { messages: [] } }) } as Response;
      }
      if (target.includes('tasks.task.list')) {
        return { ok: true, json: async () => ({ result: { tasks: [] } }) } as Response;
      }
      return { ok: true, json: async () => ({ result: [] }) } as Response;
    }) as typeof fetch;

    const pending = useKanbanStore.getState().loadTaskDetails('details-2');
    await vi.waitFor(() => expect(useKanbanStore.getState().isLoadingTask).toBe(true));
    expect(checklistRequested).toBe(false);
    releaseTask({
      task: {
        id: 'details-2',
        title: 'Холодная задача',
        status: '2',
        priority: '1',
        group: { id: '1' },
        chatId: '555',
      },
    });
    await pending;

    expect(checklistRequested).toBe(true);
    expect(useKanbanStore.getState().tasks[0]?.checklist?.[0]?.title).toBe('После задачи');
  });

  it('запускает checklist до ответа комментариев и дедуплицирует загрузку', async () => {
    let resolveLegacy: (value: unknown[]) => void = () => {};
    const legacy = new Promise<unknown[]>((resolve) => {
      resolveLegacy = resolve;
    });
    const calls: string[] = [];
    global.fetch = vi.fn(async (url: any) => {
      const target = String(url);
      calls.push(target);
      if (target.includes('task.commentitem.getlist')) {
        return { ok: true, json: async () => ({ result: await legacy }) } as Response;
      }
      if (target.includes('task.checklistitem.getlist')) {
        return {
          ok: true,
          json: async () => ({ result: [{ ID: '1', TITLE: 'Пункт', IS_COMPLETE: 'N' }] }),
        } as Response;
      }
      if (target.includes('im.dialog.messages.get')) {
        return { ok: true, json: async () => ({ result: { messages: [] } }) } as Response;
      }
      if (target.includes('tasks.task.get')) {
        return { ok: true, json: async () => ({ result: { task: {} } }) } as Response;
      }
      if (target.includes('tasks.task.list')) {
        return { ok: true, json: async () => ({ result: { tasks: [] } }) } as Response;
      }
      return { ok: true, json: async () => ({ result: [] }) } as Response;
    }) as typeof fetch;

    const first = useKanbanStore.getState().loadTaskDetails('details-1');
    const second = useKanbanStore.getState().loadTaskDetails('details-1');
    expect(first).toBe(second);

    await vi.waitFor(() =>
      expect(calls.some((url) => url.includes('task.checklistitem.getlist'))).toBe(true),
    );
    resolveLegacy([]);
    await first;

    expect(calls.filter((url) => url.includes('task.commentitem.getlist'))).toHaveLength(1);
    expect(calls.filter((url) => url.includes('task.checklistitem.getlist'))).toHaveLength(1);
    await vi.waitFor(() =>
      expect(useKanbanStore.getState().tasks[0]?.checklist?.[0]?.title).toBe('Пункт'),
    );
  });
});
