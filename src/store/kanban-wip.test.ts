import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  // @ts-expect-error vitest эмулирует window для браузерного кэша bitrix24
  globalThis.window = { location: { search: '' } };
  const mem: Record<string, string> = {};
  globalThis.localStorage = {
    getItem: (key: string) => mem[key] ?? null,
    setItem: (key: string, value: string) => (mem[key] = value),
    removeItem: (key: string) => delete mem[key],
    clear: () => Object.keys(mem).forEach((key) => delete mem[key]),
    key: (index: number) => Object.keys(mem)[index] ?? null,
    get length() {
      return Object.keys(mem).length;
    },
  } as Storage;
});

vi.mock('@/lib/bitrix24', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/bitrix24')>();
  return {
    ...actual,
    runTaskStatusAction: vi.fn(),
    updateTaskFull: vi.fn(),
  };
});

import { runTaskStatusAction } from '@/lib/bitrix24';
import type { BxTask } from '@/types/bitrix';
import { TaskInProgressError, useKanbanStore } from './kanban';

const task = (id: string, status: BxTask['status']): BxTask =>
  ({
    id,
    projectId: '10',
    stageId: '100',
    title: id === '1' ? 'Новая задача' : 'Активная задача',
    status,
    assigneeId: '2',
    assigneeName: 'Анна',
    tags: [],
  }) as unknown as BxTask;

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        tasks: [{ id: '2', title: 'Активная задача', status: '3', responsibleId: '2' }],
      }),
    }),
  );
  useKanbanStore.setState({
    tasks: [task('1', 'new')],
    allTasks: [task('1', 'new')],
    users: [],
    currentUser: { id: '1', name: 'Я' },
  });
  vi.mocked(runTaskStatusAction).mockResolvedValue(undefined);
});

describe('one in-progress task per person', () => {
  it('быстрый путь не запускает вторую задачу без подтверждения', async () => {
    await expect(
      useKanbanStore.getState().updateTaskField('1', 'status', 'in_progress'),
    ).rejects.toBeInstanceOf(TaskInProgressError);
    expect(runTaskStatusAction).not.toHaveBeenCalled();
  });

  it('переключение сначала останавливает активную задачу, затем запускает новую', async () => {
    const active = task('2', 'in_progress');
    useKanbanStore.setState({ allTasks: [task('1', 'new'), active] });

    await useKanbanStore.getState().switchInProgressTask('1', active);

    expect(runTaskStatusAction).toHaveBeenNthCalledWith(1, '2', 'pause');
    expect(runTaskStatusAction).toHaveBeenNthCalledWith(2, '1', 'start');
  });
});
