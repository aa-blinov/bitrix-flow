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
    fetchProjectMembers: vi.fn(),
    fetchProjectStages: vi.fn(),
    fetchTaskById: vi.fn(),
  };
});

import {
  fetchProjectMembers,
  fetchProjectStages,
  fetchTaskById,
  runTaskStatusAction,
  updateTaskFull,
} from '@/lib/bitrix24';
import type { BxTask } from '@/types/bitrix';
import { useKanbanStore } from './kanban';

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
  useKanbanStore.setState({
    tasks: [task('1', 'new')],
    allTasks: [task('1', 'new')],
    users: [],
    currentUser: { id: '1', name: 'Я' },
  });
  vi.mocked(fetchProjectMembers).mockResolvedValue([{ USER_ID: '2' }] as any);
  vi.mocked(fetchTaskById).mockImplementation(
    async () =>
      ({
        id: '1',
        groupId: useKanbanStore.getState().tasks[0]?.projectId || '10',
        responsibleId: useKanbanStore.getState().tasks[0]?.assigneeId,
        status: useKanbanStore.getState().tasks[0]?.status === 'in_progress' ? '3' : '2',
      }) as any,
  );
  vi.mocked(updateTaskFull).mockResolvedValue({ task: { id: '1' } } as any);
  vi.mocked(runTaskStatusAction).mockResolvedValue(undefined);
});

describe('parallel in-progress tasks', () => {
  it('starts a task without checking or pausing other tasks of the assignee', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);

    await useKanbanStore.getState().updateTaskField('1', 'status', 'in_progress');

    expect(runTaskStatusAction).toHaveBeenCalledWith('1', 'start');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('assigns an active task without looking for another in-progress task', async () => {
    vi.mocked(fetchProjectMembers).mockResolvedValue([{ USER_ID: '3' }] as any);
    useKanbanStore.setState({
      tasks: [task('1', 'in_progress')],
      allTasks: [task('1', 'in_progress')],
    });

    await useKanbanStore.getState().updateTaskField('1', 'assigneeId', '3');

    expect(updateTaskFull).toHaveBeenCalledWith('1', { responsibleId: '3' });
    expect(runTaskStatusAction).not.toHaveBeenCalled();
  });

  it('назначение участника ждёт перенос той же задачи в другой проект', async () => {
    vi.mocked(fetchProjectMembers).mockResolvedValue([{ USER_ID: '3' }] as any);
    let resolveStages!: (stages: any[]) => void;
    vi.mocked(fetchProjectStages).mockImplementationOnce(
      () => new Promise((resolve) => (resolveStages = resolve)),
    );
    useKanbanStore.setState({ selectedProjectId: null });

    const move = useKanbanStore.getState().moveTaskToProject('1', '20');
    const assign = useKanbanStore.getState().updateTaskField('1', 'assigneeId', '3');
    await vi.waitFor(() => expect(fetchProjectStages).toHaveBeenCalledWith('20'));
    expect(updateTaskFull).not.toHaveBeenCalled();
    resolveStages([{ id: '200', systemType: 'NEW' }]);
    await Promise.all([move, assign]);

    expect(updateTaskFull).toHaveBeenNthCalledWith(1, '1', { groupId: '20' });
    expect(updateTaskFull).toHaveBeenNthCalledWith(2, '1', { stageId: '200' });
    expect(updateTaskFull).toHaveBeenNthCalledWith(3, '1', { responsibleId: '3' });
    expect(fetchProjectMembers).toHaveBeenLastCalledWith('20');
  });

  it('после смены проекта во время запроса проверяет участников нового проекта', async () => {
    vi.mocked(fetchProjectMembers).mockImplementation(async (projectId) =>
      projectId === '10' ? [] : [{ USER_ID: '3' }],
    );
    vi.mocked(fetchTaskById).mockResolvedValue({ id: '1', groupId: '20', status: '2' } as any);

    await useKanbanStore.getState().updateTaskField('1', 'assigneeId', '3');

    expect(fetchProjectMembers).toHaveBeenNthCalledWith(1, '10');
    expect(fetchProjectMembers).toHaveBeenNthCalledWith(2, '20');
    expect(updateTaskFull).toHaveBeenCalledWith('1', { responsibleId: '3' });
  });
});
