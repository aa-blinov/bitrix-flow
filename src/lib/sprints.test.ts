import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  assertSprintProjectChange,
  assertSprintServiceNotDeleted,
  assertSprintServiceStatusNotChanged,
  assertSafeTaskTagUpdate,
  buildSprintBoard,
  completeSprint,
  loadSprintBoard,
  moveTask,
  setSize,
  type Call,
  type SprintMirrorRow,
} from './sprints';

const { updateOne, bulkWrite, invalidateByPrefix, taskMirrorStages } = vi.hoisted(() => ({
  updateOne: vi.fn(),
  bulkWrite: vi.fn(),
  invalidateByPrefix: vi.fn(),
  taskMirrorStages: vi.fn(),
}));
vi.mock('./mongo', () => ({
  getDb: async () => ({ collection: () => ({ updateOne, bulkWrite }) }),
}));
vi.mock('./server-cache', () => ({ invalidateByPrefix }));
vi.mock('./task-mirror-query', () => ({ taskMirrorStages }));

const row = (patch: Partial<SprintMirrorRow> = {}): SprintMirrorRow => ({
  taskId: '1',
  title: 'Задача',
  description: '',
  rawStatus: '2',
  responsibleId: '1',
  responsibleName: 'Анна',
  deadline: null,
  estimate: 0,
  stageId: '100',
  priorityValue: '1',
  planStart: null,
  planEnd: null,
  bitrixTags: [],
  ...patch,
});

beforeEach(() => {
  vi.clearAllMocks();
  taskMirrorStages.mockReset();
  updateOne.mockResolvedValue({ acknowledged: true });
  bulkWrite.mockResolvedValue({ acknowledged: true });
});

describe('buildSprintBoard', () => {
  it('keeps completed sprint history, maps service fields and builds the backlog', () => {
    const board = buildSprintBoard('10', [
      row({
        taskId: '100',
        title: 'Спринт 1',
        description: 'Цель недели',
        rawStatus: '5',
        responsibleId: '2',
        responsibleName: 'Илья',
        planStart: '2026-11-30T00:00:00+03:00',
        planEnd: '2026-12-06T23:59:59+03:00',
        bitrixTags: ['bitrixflow:sprint'],
        isSprintTask: true,
      }),
      row({
        taskId: '1',
        rawStatus: '5',
        estimate: 18_000,
        bitrixTags: ['sprint:100', 'size:S'],
      }),
      row({ taskId: '2', bitrixTags: ['project'] }),
      row({ taskId: '3', rawStatus: '5', bitrixTags: ['project'] }),
    ]);

    expect(board.sprints).toHaveLength(1);
    expect(board.sprints[0]).toMatchObject({
      id: '100',
      name: 'Спринт 1',
      goal: 'Цель недели',
      status: 'completed',
      ownerId: '2',
      ownerName: 'Илья',
      dateStart: '2026-11-30T00:00:00+03:00',
      dateEnd: '2026-12-06T23:59:59+03:00',
      stats: { tasks: 1, done: 1, plannedHours: 6, doneHours: 6 },
    });
    expect(board.sprints[0].tasks[0]).toMatchObject({
      id: '1',
      done: true,
      sprintId: '100',
      size: 'S',
      sizeHours: 6,
      estimateHours: 5,
    });
    expect(board.backlog.map((task) => task.id)).toEqual(['2']);
  });

  it('surfaces open tasks with a deleted sprint in backlog and drops their completed history', () => {
    const board = buildSprintBoard('10', [
      row({ taskId: '1', bitrixTags: ['sprint:404', 'size:S'] }),
      row({ taskId: '2', rawStatus: '5', bitrixTags: ['sprint:404', 'size:S'] }),
    ]);

    expect(board.sprints).toEqual([]);
    expect(board.backlog.map((task) => task.id)).toEqual(['1']);
  });

  it('loads project tasks before returning an empty cold-start board', async () => {
    const dbWith = (rows: SprintMirrorRow[]) => ({
      collection: () => ({ aggregate: () => ({ toArray: async () => rows }) }),
    });
    taskMirrorStages.mockResolvedValueOnce({ db: dbWith([]), stages: [] }).mockResolvedValueOnce({
      db: dbWith([row({ taskId: '1', bitrixTags: ['project'] })]),
      stages: [],
    });
    const portal = vi.fn(async (method: string) => {
      if (method === 'socialnetwork.api.workgroup.get') return { ID: '10' };
      if (method === 'tasks.task.list')
        return {
          tasks: [{ id: '1', title: 'Задача', groupId: '10', status: '2', tags: ['project'] }],
        };
      throw new Error(`Unexpected method ${method}`);
    });

    const board = await loadSprintBoard(portal as unknown as Call, 'member', '10');

    expect(portal).toHaveBeenCalledWith(
      'tasks.task.list',
      expect.objectContaining({
        'filter[GROUP_ID]': '10',
        'select[0]': 'ID',
        'select[1]': 'TITLE',
        'select[12]': 'TAGS',
      }),
      false,
    );
    expect(bulkWrite).toHaveBeenCalledTimes(1);
    expect(board.backlog.map((task) => task.id)).toEqual(['1']);
  });
});

describe('sprint task mutations', () => {
  it('replaces only sprint tags and reports a failed history comment separately', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const call = vi.fn(async (method: string, params: any) => {
      if (method === 'tasks.task.get') {
        const id = String(params.taskId);
        if (params['select[0]'])
          return { task: { id, tags: id === '1' ? ['project', 'size:M'] : ['bitrixflow:sprint'] } };
        return {
          task: {
            id,
            title: id === '1' ? 'Задача' : 'Спринт 1',
            groupId: '10',
            status: '2',
          },
        };
      }
      if (method === 'tasks.task.update') return { task: { id: '1' } };
      if (method === 'tasks.task.chat.message.send') throw new Error('chat unavailable');
      throw new Error(`Unexpected method ${method}`);
    }) as Call;

    const result = await moveTask(call, 'member', '10', '1', '100');

    expect(result).toMatchObject({
      taskId: '1',
      sprintId: '100',
      historySaved: false,
      moved: true,
    });
    expect(call).toHaveBeenCalledWith(
      'tasks.task.update',
      { taskId: 1, fields: { TAGS: ['project', 'size:M', 'sprint:100'] } },
      true,
      true,
    );
    expect(updateOne).toHaveBeenCalledTimes(1);
    const mirrorWrite = updateOne.mock.calls.find(([, update]) => update?.$set);
    expect(mirrorWrite?.[1].$set.updated_at).toBeInstanceOf(Date);
    expect(invalidateByPrefix).toHaveBeenCalledWith('member:');
    warn.mockRestore();
  });

  it('rejects a completed sprint as a move destination', async () => {
    const portal = vi.fn(async (method: string, params: any) => {
      if (method === 'tasks.task.get') {
        const id = String(params.taskId);
        if (params['select[0]'])
          return { task: { id, tags: id === '1' ? ['project'] : ['bitrixflow:sprint'] } };
        return {
          task: {
            id,
            title: id === '1' ? 'Задача' : 'Завершённый спринт',
            groupId: '10',
            status: id === '1' ? '2' : '5',
          },
        };
      }
      throw new Error(`Unexpected method ${method}`);
    });

    await expect(
      moveTask(portal as unknown as Call, 'member', '10', '1', '100'),
    ).rejects.toMatchObject({ portalCode: 'SPRINT_COMPLETED' });
    expect(portal.mock.calls.some(([method]) => method === 'tasks.task.update')).toBe(false);
  });

  it('sets a valid size from fresh tags and rejects XL before any portal call', async () => {
    const call = vi.fn(async (method: string, params: any) => {
      if (method === 'tasks.task.get') {
        if (params['select[0]']) return { task: { tags: ['project', 'size:M', 'sprint:100'] } };
        return { task: { id: '1', groupId: '10', status: '2' } };
      }
      if (method === 'tasks.task.update') return { task: { id: '1' } };
      throw new Error(`Unexpected method ${method}`);
    }) as Call;

    await expect(setSize(call, 'member', '10', '1', 'L')).resolves.toEqual({
      taskId: '1',
      size: 'L',
    });
    expect(call).toHaveBeenCalledWith(
      'tasks.task.update',
      { taskId: 1, fields: { TAGS: ['project', 'sprint:100', 'size:L'] } },
      true,
      true,
    );

    vi.clearAllMocks();
    await expect(setSize(call, 'member', '10', '1', 'XL' as any)).rejects.toMatchObject({
      portalCode: 'BAD_SIZE',
    });
    expect(call).not.toHaveBeenCalled();
  });

  it('does not complete a sprint when moving an unfinished task fails', async () => {
    const portal = vi.fn(async (method: string, params: any) => {
      if (method === 'tasks.task.get') {
        const id = String(params.taskId);
        if (params['select[0]'])
          return {
            task: { id, tags: id === '100' ? ['bitrixflow:sprint'] : ['sprint:100'] },
          };
        return {
          task: {
            id,
            title: id === '100' ? 'Спринт' : 'Задача',
            groupId: '10',
            status: id === '100' ? '3' : '2',
          },
        };
      }
      if (method === 'tasks.task.list')
        return { tasks: [{ id: '1', status: '2', tags: ['sprint:100'] }] };
      if (method === 'tasks.task.update') throw new Error('portal rejected tags');
      throw new Error(`Unexpected method ${method}`);
    });

    await expect(
      completeSprint(portal as unknown as Call, 'member', '10', '100', [
        { taskId: '1', to: 'backlog' },
      ]),
    ).rejects.toMatchObject({
      portalCode: 'SPRINT_MOVE_FAILED',
      details: { moved: 0, failedTaskId: '1' },
    });
    expect(portal.mock.calls.some(([method]) => method === 'tasks.task.complete')).toBe(false);
  });

  it('protects service tasks from deletion, tag edits and project changes', async () => {
    const portal = vi.fn(async (method: string, params: any) => {
      if (method === 'tasks.task.get') {
        if (params['select[0]']) return { task: { tags: ['bitrixflow:sprint'] } };
        return { task: { id: '100', groupId: '10', status: '2' } };
      }
      throw new Error(`Unexpected method ${method}`);
    });

    await expect(
      assertSprintServiceNotDeleted(portal as unknown as Call, '100'),
    ).rejects.toMatchObject({ portalCode: 'SERVICE_TASK_DELETE' });
    await expect(
      assertSprintServiceStatusNotChanged(portal as unknown as Call, '100'),
    ).rejects.toMatchObject({ portalCode: 'SERVICE_TASK_STATUS_CHANGE' });
    await expect(
      assertSafeTaskTagUpdate(portal as unknown as Call, '100', ['bitrixflow:sprint', 'size:M']),
    ).rejects.toMatchObject({ portalCode: 'SERVICE_TASK_TAG_UPDATE' });
    await expect(
      assertSprintProjectChange(portal as unknown as Call, '100', '11'),
    ).rejects.toMatchObject({ portalCode: 'SERVICE_TASK_PROJECT_CHANGE' });
  });

  it('allows size tag edits but blocks membership and service tag changes on regular tasks', async () => {
    const portal = vi.fn(async (method: string, params: any) => {
      if (method === 'tasks.task.get') {
        if (params['select[0]']) return { task: { tags: ['project', 'sprint:100', 'size:M'] } };
        return { task: { id: '1', groupId: '10', status: '2' } };
      }
      throw new Error(`Unexpected method ${method}`);
    });

    await expect(
      assertSafeTaskTagUpdate(portal as unknown as Call, '1', ['project', 'sprint:100', 'size:L']),
    ).resolves.toBeUndefined();
    await expect(
      assertSafeTaskTagUpdate(portal as unknown as Call, '1', ['project', 'size:M']),
    ).rejects.toMatchObject({ portalCode: 'SPRINT_TAGS_READONLY' });
    await expect(
      assertSafeTaskTagUpdate(portal as unknown as Call, '1', [
        'project',
        'sprint:100',
        'size:M',
        'bitrixflow:sprint',
      ]),
    ).rejects.toMatchObject({ portalCode: 'SPRINT_TAGS_READONLY' });
  });

  it('rejects moving a sprint member to another project before writing', async () => {
    const portal = vi.fn(async (method: string, params: any) => {
      if (method === 'tasks.task.get') {
        if (params['select[0]']) return { task: { tags: ['sprint:100'] } };
        return { task: { id: '1', groupId: '10', status: '2' } };
      }
      throw new Error(`Unexpected method ${method}`);
    });

    await expect(
      assertSprintProjectChange(portal as unknown as Call, '1', '11'),
    ).rejects.toMatchObject({
      portalCode: 'SPRINT_PROJECT_CONFLICT',
      details: { taskId: '1', fromProjectId: '10', toProjectId: '11' },
    });
    await expect(
      assertSprintProjectChange(portal as unknown as Call, '1', '10'),
    ).resolves.toBeUndefined();
  });
});
