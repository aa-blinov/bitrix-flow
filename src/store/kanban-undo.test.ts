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
    updateTaskFull: vi.fn(),
    fetchTaskById: vi.fn(),
    addTimeEntry: vi.fn(),
    updateTimeEntry: vi.fn(),
    deleteTimeEntry: vi.fn(),
    addChecklistItem: vi.fn(),
    addTaskResult: vi.fn(),
    updateTaskResult: vi.fn(),
    deleteTaskResult: vi.fn(),
    fetchProjectStages: vi.fn(),
    addTaskComment: vi.fn(),
    fetchTaskComments: vi.fn(),
  };
});

import {
  addChecklistItem,
  addTaskComment,
  fetchTaskComments,
  addTaskResult,
  addTimeEntry,
  deleteTimeEntry,
  fetchProjectStages,
  fetchTaskById,
  updateTaskFull,
  updateTimeEntry,
} from '@/lib/bitrix24';
import type { BxTask } from '@/types/bitrix';
import { useKanbanStore } from './kanban';

const task = (): BxTask =>
  ({
    id: '1',
    projectId: '10',
    stageId: '100',
    title: 'Старое',
    assigneeId: '2',
    assigneeName: 'Анна',
    dueDate: '2026-12-10T19:00:00+03:00',
    tags: [],
    comments: [],
    results: [],
    checklist: [],
    timeEntries: [
      {
        id: 't1',
        taskId: '1',
        userId: '1',
        userName: 'Я',
        date: '2026-12-07',
        hours: 1,
        description: 'Первая',
      },
      {
        id: 't2',
        taskId: '1',
        userId: '1',
        userName: 'Я',
        date: '2026-12-07',
        hours: 2,
        description: 'Вторая',
      },
    ],
    actualTime: 3,
  }) as unknown as BxTask;

beforeEach(() => {
  vi.clearAllMocks();
  useKanbanStore.setState({
    tasks: [task()],
    allTasks: [task()],
    users: [],
    stages: [],
    selectedProjectId: null,
    currentUser: { id: '1', name: 'Я' } as any,
  });
  vi.mocked(updateTaskFull).mockResolvedValue({ task: { id: '1' } } as any);
  vi.mocked(fetchTaskById).mockImplementation(async () => {
    const current = useKanbanStore.getState().tasks[0];
    return {
      id: '1',
      groupId: current?.projectId || '10',
      title: current?.title || 'Старое',
      status: current?.status === 'in_progress' ? '3' : '2',
      responsibleId: current?.assigneeId || '2',
      tags: current?.tags || [],
    } as any;
  });
  vi.mocked(fetchProjectStages).mockImplementation(async (projectId) => [
    { id: projectId === '20' ? '200' : '100', name: 'Новая', systemType: 'NEW' } as any,
  ]);
});

describe('safe task undo', () => {
  it('откат названия не стирает параллельную правку исполнителя', async () => {
    let reject!: (error: Error) => void;
    vi.mocked(updateTaskFull).mockImplementationOnce(
      () => new Promise((_resolve, fail) => (reject = fail)),
    );
    const pending = useKanbanStore.getState().updateTaskField('1', 'title', 'Новое');
    useKanbanStore.setState((state) => ({
      tasks: state.tasks.map((item) => (item.id === '1' ? { ...item, assigneeId: '3' } : item)),
      allTasks: state.allTasks.map((item) =>
        item.id === '1' ? { ...item, assigneeId: '3' } : item,
      ),
    }));
    reject(new Error('portal rejected'));

    await expect(pending).rejects.toThrow('portal rejected');
    expect(useKanbanStore.getState().tasks[0].title).toBe('Старое');
    expect(useKanbanStore.getState().tasks[0].assigneeId).toBe('3');
  });

  it('две быстрые правки тегов отправляются по порядку и не теряют первую', async () => {
    let resolveFirst!: (value: any) => void;
    vi.mocked(updateTaskFull).mockImplementationOnce(
      () => new Promise((resolve) => (resolveFirst = resolve)),
    );

    const first = useKanbanStore.getState().updateTaskField('1', 'tags', ['XS']);
    const second = useKanbanStore.getState().updateTaskField('1', 'tags', ['XS', 'S']);
    await vi.waitFor(() => expect(updateTaskFull).toHaveBeenCalledTimes(1));
    resolveFirst({ task: { id: '1' } });
    await Promise.all([first, second]);

    expect(updateTaskFull).toHaveBeenNthCalledWith(1, '1', { tags: ['XS'] });
    expect(updateTaskFull).toHaveBeenNthCalledWith(2, '1', { tags: ['XS', 'S'] });
    expect(useKanbanStore.getState().tasks[0].tags).toEqual(['XS', 'S']);
  });

  it('ошибка правки не останавливает следующую в очереди', async () => {
    let rejectFirst!: (error: Error) => void;
    vi.mocked(updateTaskFull).mockImplementationOnce(
      () => new Promise((_resolve, reject) => (rejectFirst = reject)),
    );
    const first = useKanbanStore.getState().updateTaskField('1', 'title', 'Первое');
    const second = useKanbanStore.getState().updateTaskField('1', 'title', 'Второе');
    await vi.waitFor(() => expect(updateTaskFull).toHaveBeenCalledTimes(1));
    rejectFirst(new Error('portal rejected'));

    await expect(first).rejects.toThrow('portal rejected');
    await second;
    expect(updateTaskFull).toHaveBeenCalledTimes(2);
    expect(useKanbanStore.getState().tasks[0].title).toBe('Второе');
  });

  it('старое чтение не перезаписывает поле во время сохранения', async () => {
    let resolve!: (value: any) => void;
    vi.mocked(updateTaskFull).mockImplementationOnce(() => new Promise((done) => (resolve = done)));
    const pending = useKanbanStore.getState().updateTaskField('1', 'title', 'Новое');
    useKanbanStore.getState().rememberTask({ ...task(), title: 'Старое из чтения' });
    resolve({ task: { id: '1' } });
    await pending;

    expect(useKanbanStore.getState().tasks[0].title).toBe('Новое');
  });

  it('undo после более новой правки не пишет в портал', async () => {
    const undo = await useKanbanStore.getState().updateTaskField('1', 'title', 'Новое');
    useKanbanStore.setState((state) => ({
      tasks: state.tasks.map((item) => (item.id === '1' ? { ...item, title: 'Ещё новее' } : item)),
    }));
    const calls = vi.mocked(updateTaskFull).mock.calls.length;

    await expect(useKanbanStore.getState().undoTaskField('1', undo!)).rejects.toThrow(
      'Задача изменилась',
    );
    expect(updateTaskFull).toHaveBeenCalledTimes(calls);
  });

  it('откат времени возвращает прежние часы и описание', async () => {
    vi.mocked(updateTimeEntry).mockRejectedValueOnce(new Error('portal rejected'));
    await expect(
      useKanbanStore.getState().updateTimeEntry('1', 't1', 5, 'Новое описание'),
    ).rejects.toThrow('portal rejected');

    expect(useKanbanStore.getState().tasks[0].timeEntries[0]).toMatchObject({
      hours: 1,
      description: 'Первая',
    });
    expect(useKanbanStore.getState().tasks[0].actualTime).toBe(3);
  });

  it('откат времени не затирает более новую правку той же записи', async () => {
    let reject!: (error: Error) => void;
    vi.mocked(updateTimeEntry).mockImplementationOnce(
      () => new Promise((_resolve, fail) => (reject = fail)),
    );
    const pending = useKanbanStore.getState().updateTimeEntry('1', 't1', 5, 'Новое');
    useKanbanStore.setState((state) => ({
      tasks: state.tasks.map((item) =>
        item.id === '1'
          ? {
              ...item,
              actualTime: 7,
              timeEntries: item.timeEntries.map((entry) =>
                entry.id === 't1' ? { ...entry, hours: 4, description: 'Ещё новее' } : entry,
              ),
            }
          : item,
      ),
    }));
    reject(new Error('portal rejected'));

    await expect(pending).rejects.toThrow('portal rejected');
    expect(useKanbanStore.getState().tasks[0].timeEntries[0]).toMatchObject({
      hours: 4,
      description: 'Ещё новее',
    });
    expect(useKanbanStore.getState().tasks[0].actualTime).toBe(7);
  });

  it('откат удаления времени сохраняет порядок записей', async () => {
    vi.mocked(deleteTimeEntry).mockRejectedValueOnce(new Error('portal rejected'));
    await expect(useKanbanStore.getState().deleteTimeEntry('1', 't1')).rejects.toThrow(
      'portal rejected',
    );

    expect(useKanbanStore.getState().tasks[0].timeEntries.map((entry) => entry.id)).toEqual([
      't1',
      't2',
    ]);
  });

  it('добавление пункта чек-листа возвращает точный id для undo', async () => {
    vi.mocked(addChecklistItem).mockResolvedValueOnce(99 as any);
    const undo = await useKanbanStore.getState().addChecklistItem('1', 'Новый пункт');

    expect(undo?.entityId).toBe('99');
    expect(useKanbanStore.getState().tasks[0].checklist?.at(-1)?.id).toBe('99');
  });

  it('добавление времени возвращает точный id для undo', async () => {
    vi.mocked(addTimeEntry).mockResolvedValueOnce(77 as any);
    const undo = await useKanbanStore.getState().addTimeEntry('1', 1.5, 'Работа');

    expect(undo?.entityId).toBe('77');
    expect(useKanbanStore.getState().tasks[0].timeEntries.at(-1)?.id).toBe('77');
  });

  it('undo проекта возвращает и проект, и исходную фазу', async () => {
    const undo = await useKanbanStore.getState().moveTaskToProject('1', '20');
    expect(undo).toMatchObject({
      before: { projectId: '10', stageId: '100' },
      after: { projectId: '20', stageId: '200' },
    });

    await useKanbanStore.getState().undoTaskProject('1', undo!);

    expect(useKanbanStore.getState().tasks[0]).toMatchObject({ projectId: '10', stageId: '100' });
    expect(updateTaskFull).toHaveBeenCalledWith('1', { groupId: '10' });
    expect(updateTaskFull).toHaveBeenCalledWith('1', { stageId: '100' });
  });

  it('откат проекта не стирает более новое название', async () => {
    let reject!: (error: Error) => void;
    vi.mocked(updateTaskFull).mockImplementationOnce(
      () => new Promise((_resolve, fail) => (reject = fail)),
    );
    const pending = useKanbanStore.getState().moveTaskToProject('1', '20');
    await vi.waitFor(() => expect(updateTaskFull).toHaveBeenCalled());
    useKanbanStore.setState((state) => ({
      allTasks: state.allTasks.map((item) =>
        item.id === '1' ? { ...item, title: 'Новее' } : item,
      ),
    }));
    reject(new Error('portal rejected'));

    await expect(pending).rejects.toThrow('portal rejected');
    expect(useKanbanStore.getState().allTasks[0]).toMatchObject({
      projectId: '10',
      stageId: '100',
      title: 'Новее',
    });
  });

  it('комментарий возвращает id только при однозначном совпадении', async () => {
    vi.mocked(addTaskComment).mockResolvedValueOnce(undefined);
    vi.mocked(fetchTaskComments).mockResolvedValueOnce([
      {
        id: 'c1',
        authorId: '1',
        authorName: 'Я',
        text: 'Комментарий',
        createdDate: '2026-12-07T10:00:00.000Z',
      },
    ]);
    const undo = await useKanbanStore.getState().addComment('1', 'Комментарий');
    expect(undo).toEqual({ id: 'c1' });
    expect(useKanbanStore.getState().tasks[0].comments[0].id).toBe('c1');
  });

  it('комментарий не предлагает undo при неоднозначном id', async () => {
    vi.mocked(addTaskComment).mockResolvedValueOnce(undefined);
    vi.mocked(fetchTaskComments).mockResolvedValueOnce([
      {
        id: 'c1',
        authorId: '1',
        authorName: 'Я',
        text: 'Комментарий',
        createdDate: '2026-12-07T10:00:00.000Z',
      },
      {
        id: 'c2',
        authorId: '1',
        authorName: 'Я',
        text: 'Комментарий',
        createdDate: '2026-12-07T10:00:01.000Z',
      },
    ]);
    const undo = await useKanbanStore.getState().addComment('1', 'Комментарий');
    expect(undo).toBeNull();
  });

  it('отправленный комментарий не исчезает, если чтение ещё не вернуло его', async () => {
    vi.mocked(addTaskComment).mockResolvedValueOnce(undefined);
    vi.mocked(fetchTaskComments).mockResolvedValueOnce([]);

    const undo = await useKanbanStore.getState().addComment('1', 'Комментарий');

    expect(undo).toBeNull();
    expect(useKanbanStore.getState().tasks[0].comments).toHaveLength(1);
    expect(useKanbanStore.getState().tasks[0].comments[0].id).toMatch(/^temp-/);
    expect(useKanbanStore.getState().tasks[0].comments[0].text).toBe('Комментарий');
  });

  it('удаление комментария превращает chat-123 в числовой ID', async () => {
    const originalFetch = global.fetch;
    const fetchMock = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) => ({ ok: true }) as Response,
    );
    global.fetch = fetchMock;
    try {
      await useKanbanStore.getState().deleteComment('1', 'chat-123');
      expect(JSON.parse(fetchMock.mock.calls[0][1]?.body as string)).toEqual({ messageId: '123' });
    } finally {
      global.fetch = originalFetch;
    }
  });

  it('добавление результата возвращает сохранённую запись для undo', async () => {
    vi.mocked(addTaskResult).mockResolvedValueOnce({
      id: '55',
      authorId: '1',
      text: 'Итог',
      createdAt: '2026-12-07T10:00:00.000Z',
    });
    const undo = await useKanbanStore.getState().addTaskResult('1', 'Итог');

    expect(undo.entityId).toBe('55');
    expect(useKanbanStore.getState().tasks[0].results?.at(-1)?.id).toBe('55');
  });
});
