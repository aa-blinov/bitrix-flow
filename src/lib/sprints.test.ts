import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  assertSprintProjectChange,
  assertSprintServiceNotDeleted,
  assertSprintServiceStatusNotChanged,
  assertSprintServiceUpdateAllowed,
  assertSafeTaskTagUpdate,
  buildSprintBoard,
  completeSprint,
  createSprint,
  ensureGlobalSprintGroup,
  listSprintOptions,
  loadSprintBoard,
  loadMySprint,
  moveTask,
  setAssignee,
  setDeadline,
  startSprint,
  stopSprint,
  reopenSprint,
  setSize,
  updateSprint,
  type Call,
  type SprintMirrorRow,
} from './sprints';

const {
  updateOne,
  bulkWrite,
  cacheGet,
  cacheSet,
  lockInsertOne,
  lockFindOneAndUpdate,
  lockDeleteOne,
  requestInsertOne,
  requestFindOne,
  requestUpdateOne,
  requestDeleteOne,
  invalidateByPrefix,
  invalidateTaskMirrorVersion,
  taskMirrorStages,
  saveSprintResult,
  freezeSprintHours,
  frozenSprintHistory,
  backfillSprintTasks,
  markSprintTasksCarried,
} = vi.hoisted(() => ({
  updateOne: vi.fn(),
  bulkWrite: vi.fn(),
  cacheGet: vi.fn(),
  cacheSet: vi.fn(),
  lockInsertOne: vi.fn(),
  lockFindOneAndUpdate: vi.fn(),
  lockDeleteOne: vi.fn(),
  requestInsertOne: vi.fn(),
  requestFindOne: vi.fn(),
  requestUpdateOne: vi.fn(),
  requestDeleteOne: vi.fn(),
  invalidateByPrefix: vi.fn(),
  invalidateTaskMirrorVersion: vi.fn(),
  taskMirrorStages: vi.fn(),
  saveSprintResult: vi.fn(),
  freezeSprintHours: vi.fn(),
  frozenSprintHistory: vi.fn(),
  backfillSprintTasks: vi.fn(),
  markSprintTasksCarried: vi.fn(),
}));
vi.mock('./mongo', () => ({
  cacheGet,
  cacheSet,
  getDb: async () => ({
    collection: (name: string) => {
      if (name === 'sprint_locks')
        return {
          insertOne: lockInsertOne,
          findOneAndUpdate: lockFindOneAndUpdate,
          deleteOne: lockDeleteOne,
        };
      if (name === 'sprint_create_requests')
        return {
          insertOne: requestInsertOne,
          findOne: requestFindOne,
          updateOne: requestUpdateOne,
          deleteOne: requestDeleteOne,
        };
      return { updateOne, bulkWrite };
    },
  }),
}));
vi.mock('./server-cache', () => ({
  invalidateByPrefix,
  // Настройки часов размера читаются из Mongo; в тестах берём значения по умолчанию.
  serverCache: (_key: string, fetcher: () => Promise<unknown>) => fetcher(),
}));
// Заморозка часов живёт в Mongo; её семантику проверяем отдельным тестом buildSprintBoard.
vi.mock('./sprint-history', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./sprint-history')>();
  return {
    ...actual,
    frozenSprintHistory,
    freezeSprintHours,
    backfillSprintTasks,
    markSprintTasksCarried,
  };
});
vi.mock('./size-settings', () => ({
  sizeHoursSettings: async () => ({ XXS: 1, XS: 3, S: 6, M: 18, L: 30 }),
}));
vi.mock('./sprint-results', () => ({
  saveSprintResult,
  sprintResults: async () => new Map(),
}));
vi.mock('./task-mirror-query', () => ({ invalidateTaskMirrorVersion, taskMirrorStages }));
vi.mock('./task-mirror', () => ({ transitionDiscoveryBackfill: vi.fn() }));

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
  groupId: '10',
  groupName: 'Разработка API v2',
  ...patch,
});

beforeEach(() => {
  vi.clearAllMocks();
  taskMirrorStages.mockReset();
  updateOne.mockResolvedValue({ acknowledged: true });
  bulkWrite.mockResolvedValue({ acknowledged: true });
  cacheGet.mockResolvedValue(null);
  cacheSet.mockResolvedValue(undefined);
  lockInsertOne.mockResolvedValue({ acknowledged: true });
  lockFindOneAndUpdate.mockResolvedValue(null);
  lockDeleteOne.mockResolvedValue({ acknowledged: true });
  requestInsertOne.mockResolvedValue({ acknowledged: true });
  requestFindOne.mockResolvedValue(null);
  requestUpdateOne.mockResolvedValue({ acknowledged: true });
  requestDeleteOne.mockResolvedValue({ acknowledged: true });
  freezeSprintHours.mockResolvedValue(undefined);
  backfillSprintTasks.mockResolvedValue(undefined);
  markSprintTasksCarried.mockResolvedValue(undefined);
  frozenSprintHistory.mockResolvedValue(new Map());
});

describe('discovery partition', () => {
  it('keeps untagged tasks in Delivery and hides Discovery from the backlog', () => {
    const board = buildSprintBoard('10', [
      row({ taskId: '2', bitrixTags: ['project', 'M'] }),
      row({ taskId: '3', bitrixTags: ['discovery:ready', 'P1', 'M'] }),
      row({ taskId: '4', rawStatus: '5', bitrixTags: ['discovery:ready'] }),
      row({ taskId: '5', bitrixTags: ['discovery:ready', 'discovery:rnd'] }),
    ]);

    expect(board.backlog.map((task) => task.id)).toEqual(['2']);
    expect(board.backlogStats.tasks).toBe(1);
  });

  it('keeps dual-tagged Discovery tasks out of sprint capacity', () => {
    const board = buildSprintBoard('10', [
      row({
        taskId: '100',
        title: 'Спринт',
        rawStatus: '3',
        bitrixTags: ['bitrixflow:sprint'],
        isSprintTask: true,
      }),
      row({ taskId: '6', bitrixTags: ['discovery:ready', 'sprint:100', 'M'] }),
      row({ taskId: '7', bitrixTags: ['sprint:100', 'S'] }),
    ]);

    expect(board.sprints[0].tasks.map((task) => task.id)).toEqual(['7']);
    expect(board.sprints[0].stats).toMatchObject({ tasks: 1, plannedHours: 6 });
  });

  it('keeps release service tasks out of the Delivery backlog', () => {
    const board = buildSprintBoard('10', [
      row({ taskId: '8', bitrixTags: ['bitrixflow:release'], isServiceTask: true }),
      row({ taskId: '9', bitrixTags: ['project'] }),
    ]);
    expect(board.backlog.map((task) => task.id)).toEqual(['9']);
  });

  it('does not move a Discovery task into a sprint', async () => {
    const call = vi.fn(async (method: string, params: any = {}) => {
      if (method === 'tasks.task.get') {
        if (params['select[0]']) return { task: { id: '1', tags: ['discovery:ready', 'M'] } };
        return { task: { id: '1', groupId: '10', status: '2' } };
      }
      throw new Error(`Unexpected method ${method}`);
    });

    await expect(moveTask(call, 'member', '10', '1', '100')).rejects.toMatchObject({
      portalCode: 'DISCOVERY_IN_SPRINT',
    });
    expect(call.mock.calls.some(([method]) => method === 'tasks.task.update')).toBe(false);
  });
});

describe('buildSprintBoard', () => {
  it('orders sprint tasks the same way whatever order the mirror returns', () => {
    const sprint = row({
      taskId: '100',
      rawStatus: '3',
      bitrixTags: ['bitrixflow:sprint'],
      isSprintTask: true,
    });
    const tasks = [
      row({ taskId: '11', title: 'Б', bitrixTags: ['sprint:100'] }),
      row({ taskId: '12', title: 'А', bitrixTags: ['sprint:100'] }),
      row({ taskId: '9', title: 'А', bitrixTags: ['sprint:100'] }),
      row({
        taskId: '13',
        title: 'Я',
        deadline: '2026-12-10T19:00:00+03:00',
        bitrixTags: ['sprint:100'],
      }),
      row({ taskId: '14', title: 'Я', bitrixTags: ['sprint:100', 'P2'] }),
      row({ taskId: '15', title: 'Я', bitrixTags: ['sprint:100', 'P1'] }),
    ];
    const order = (rows: SprintMirrorRow[]) =>
      buildSprintBoard('10', [sprint, ...rows]).sprints[0].tasks.map((task) => task.id);

    expect(order(tasks)).toEqual(['15', '14', '13', '9', '12', '11']);
    expect(order([...tasks].reverse())).toEqual(['15', '14', '13', '9', '12', '11']);
  });

  it('orders the backlog the same way so its first page does not depend on mirror order', () => {
    const tasks = [
      row({ taskId: '21', title: 'Б', bitrixTags: ['project'] }),
      row({ taskId: '22', title: 'А', bitrixTags: ['project', 'P3'] }),
      row({ taskId: '23', title: 'В', bitrixTags: ['project'] }),
    ];
    const order = (rows: SprintMirrorRow[]) =>
      buildSprintBoard('10', rows).backlog.map((task) => task.id);

    expect(order(tasks)).toEqual(['22', '21', '23']);
    expect(order([...tasks].reverse())).toEqual(['22', '21', '23']);
  });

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
        bitrixTags: ['sprint:100', 'S'],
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

  it('считает завершённый спринт по замороженной карте часов, а не по текущей', () => {
    const board = buildSprintBoard(
      '10',
      [
        row({
          taskId: '100',
          isSprintTask: true,
          rawStatus: '5',
          bitrixTags: ['bitrixflow:sprint'],
        }),
        row({ taskId: '1', rawStatus: '5', bitrixTags: ['sprint:100', 'L'] }),
      ],
      'project',
      { XXS: 1, XS: 3, S: 6, M: 18, L: 30 },
      new Map([['100', { XXS: 1, XS: 2, S: 4, M: 8, L: 12 }]]),
    );

    expect(board.sprints[0].stats).toMatchObject({ tasks: 1, plannedHours: 12 });
    expect(board.sprints[0].tasks[0].sizeHours).toBe(12);
  });

  it('surfaces open tasks with a deleted sprint in backlog and drops their completed history', () => {
    const board = buildSprintBoard('10', [
      row({ taskId: '1', bitrixTags: ['sprint:404', 'S'] }),
      row({ taskId: '2', rawStatus: '5', bitrixTags: ['sprint:404', 'S'] }),
    ]);

    expect(board.sprints).toEqual([]);
    expect(board.backlog.map((task) => task.id)).toEqual(['1']);
  });

  it('does not show a stale responsible name after unassigning', () => {
    const board = buildSprintBoard('10', [
      row({ taskId: '1', responsibleId: '0', responsibleName: 'Прежний исполнитель' }),
    ]);

    expect(board.backlog[0]).toMatchObject({ responsibleId: '', responsibleName: '' });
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
        filter: { GROUP_ID: '10' },
        select: ['*', 'TAGS'],
      }),
      false,
      true,
    );
    expect(bulkWrite).toHaveBeenCalledTimes(1);
    expect(invalidateTaskMirrorVersion).toHaveBeenCalledWith('member', true);
    expect(board.backlog.map((task) => task.id)).toEqual(['1']);
  });
});

describe('loadMySprint', () => {
  it('возвращает только активную неделю и задачи текущего человека', async () => {
    const rows = [
      row({
        taskId: '100',
        isSprintTask: true,
        rawStatus: '3',
        responsibleId: '2',
        responsibleName: 'Владелец',
        groupId: '99',
        bitrixTags: ['bitrixflow:sprint'],
      }),
      row({
        taskId: '1',
        responsibleId: '7',
        responsibleName: 'Я',
        bitrixTags: ['sprint:100', 'S'],
      }),
      row({
        taskId: '2',
        responsibleId: '8',
        responsibleName: 'Коллега',
        bitrixTags: ['sprint:100', 'M'],
      }),
      row({ taskId: '3', responsibleId: '7', bitrixTags: ['project'] }),
    ];
    taskMirrorStages.mockResolvedValue({
      db: { collection: () => ({ aggregate: () => ({ toArray: async () => rows }) }) },
      stages: [],
    });
    const call = vi.fn(async (method: string) => {
      if (method === 'sonet_group.get')
        return [{ ID: '99', NAME: 'BitrixFlow: Спринты', KEYWORDS: 'bitrixflow:sprints' }];
      if (method === 'sonet_group.user.get') return [{ USER_ID: '7' }];
      if (method === 'tasks.task.list') return { tasks: rows.map((item) => ({ id: item.taskId })) };
      throw new Error(`Unexpected method ${method}`);
    });

    const result = await loadMySprint(call as unknown as Call, 'member-mine', '7');

    expect(result.sprint?.tasks.map((task) => task.id)).toEqual(['1']);
    expect(result.sprint?.stats).toMatchObject({ tasks: 1, plannedHours: 6, doneHours: 0 });
    expect(result.sprint?.stats.people.map((person) => person.id)).toEqual(['7']);
    expect(result.sprint?.canManage).toBe(false);
  });
  it('показывает одну и ту же неделю и порядок задач при любом порядке зеркала', async () => {
    const rows = [
      ...[
        ['101', '2026-12-07T00:00:00+03:00'],
        ['100', '2026-11-30T00:00:00+03:00'],
      ].map(([taskId, planStart]) =>
        row({
          taskId,
          title: `Неделя ${taskId}`,
          isSprintTask: true,
          rawStatus: '3',
          groupId: '99',
          planStart,
          bitrixTags: ['bitrixflow:sprint'],
        }),
      ),
      ...['100', '101'].flatMap((sprintId) => [
        row({
          taskId: `${sprintId}1`,
          title: 'Б',
          responsibleId: '7',
          bitrixTags: [`sprint:${sprintId}`],
        }),
        row({
          taskId: `${sprintId}2`,
          title: 'В',
          responsibleId: '7',
          bitrixTags: [`sprint:${sprintId}`, 'P1'],
        }),
      ]),
    ];
    const call = vi.fn(async (method: string, params: any = {}) => {
      if (method === 'sonet_group.get')
        return [{ ID: '99', NAME: 'BitrixFlow: Спринты', KEYWORDS: 'bitrixflow:sprints' }];
      if (method === 'sonet_group.user.get') return [{ USER_ID: '7' }];
      if (method === 'tasks.task.list')
        return { tasks: params.start ? [] : rows.map((item) => ({ id: item.taskId })) };
      throw new Error(`Unexpected method ${method}`);
    });
    const load = async (list: SprintMirrorRow[]) => {
      taskMirrorStages.mockResolvedValue({
        db: { collection: () => ({ aggregate: () => ({ toArray: async () => list }) }) },
        stages: [],
      });
      const result = await loadMySprint(call as unknown as Call, 'member-order', '7');
      return [result.sprint?.id, ...(result.sprint?.tasks.map((task) => task.id) || [])];
    };

    expect(await load(rows)).toEqual(['100', '1002', '1001']);
    expect(await load([...rows].reverse())).toEqual(['100', '1002', '1001']);
  });
  it('не даёт управлять старой неделей без ответственного без админских прав', async () => {
    const rows = [
      row({
        taskId: '100',
        isSprintTask: true,
        rawStatus: '3',
        responsibleId: '',
        responsibleName: '',
        groupId: '10',
        bitrixTags: ['bitrixflow:sprint'],
      }),
    ];
    taskMirrorStages.mockResolvedValue({
      db: { collection: () => ({ aggregate: () => ({ toArray: async () => rows }) }) },
      stages: [],
    });
    const call = vi.fn(async (method: string) => {
      if (method === 'socialnetwork.api.workgroup.get') return { ID: '10' };
      throw new Error(`Unexpected method ${method}`);
    });

    const board = await loadSprintBoard(call as unknown as Call, 'member', '10', '7');
    const adminBoard = await loadSprintBoard(call as unknown as Call, 'member', '10', '7', true);

    expect(board.sprints[0].canManage).toBe(false);
    expect(adminBoard.sprints[0].canManage).toBe(true);
  });
});

describe('listSprintOptions', () => {
  it('отдаёт недели служебной группы без доски: активная, план по дате, завершённые', async () => {
    let pipeline: Record<string, unknown>[] = [];
    taskMirrorStages.mockResolvedValue({
      db: {
        collection: () => ({
          aggregate: (stages: Record<string, unknown>[]) => {
            pipeline = stages;
            return {
              toArray: async () => [
                row({ taskId: '30', title: 'Неделя 3', rawStatus: '2', planStart: '2026-12-21' }),
                row({ taskId: '10', title: 'Неделя 1', rawStatus: '5', planStart: '2026-12-07' }),
                row({ taskId: '20', title: 'Неделя 2', rawStatus: '3', planStart: '2026-12-14' }),
                row({ taskId: '40', title: 'Неделя 4', rawStatus: '1', planStart: '2026-12-28' }),
              ],
            };
          },
        }),
      },
      stages: [],
    });
    const call = vi.fn(async (method: string) => {
      if (method === 'sonet_group.get') return [{ ID: '99', KEYWORDS: 'bitrixflow:sprints' }];
      if (method === 'sonet_group.user.get') return [{ USER_ID: '704' }];
      throw new Error(`Unexpected method ${method}`);
    });

    const options = await listSprintOptions(call as unknown as Call, 'options-installation', '704');

    expect(pipeline).toContainEqual({ $match: { isSprintTask: true, groupId: '99' } });
    expect(options).toEqual([
      { id: '20', name: 'Неделя 2', status: 'active' },
      { id: '30', name: 'Неделя 3', status: 'planned' },
      { id: '40', name: 'Неделя 4', status: 'planned' },
      { id: '10', name: 'Неделя 1', status: 'completed' },
    ]);
    // Список для окна задачи не перебирает задачи портала: это делает только доска.
    expect(call.mock.calls.map(([method]) => method)).not.toContain('tasks.task.list');
  });
});

describe('global sprint scope', () => {
  it('includes only global group service tasks and keeps old project sprints out', () => {
    const board = buildSprintBoard(
      '99',
      [
        row({
          taskId: '100',
          groupId: '99',
          bitrixTags: ['bitrixflow:sprint'],
          isSprintTask: true,
        }),
        row({
          taskId: '200',
          groupId: '10',
          bitrixTags: ['bitrixflow:sprint'],
          isSprintTask: true,
        }),
        row({ taskId: '1', groupId: '10', bitrixTags: ['sprint:200'] }),
        row({ taskId: '2', groupId: '11', groupName: 'Маркетинг', bitrixTags: ['project'] }),
        row({ taskId: '3', groupId: '99', bitrixTags: ['project'] }),
      ],
      'global',
    );

    expect(board).toMatchObject({ scope: 'global', projectId: '99' });
    expect(board.sprints.map((sprint) => sprint.id)).toEqual(['100']);
    expect(board.backlog.map((task) => task.id)).toEqual(['1', '2']);
    expect(board.backlog[1]).toMatchObject({ projectId: '11', projectName: 'Маркетинг' });
  });

  it('creates the hidden group once and adds the current user', async () => {
    const call = vi.fn(async (method: string, params: any) => {
      if (method === 'sonet_group.get') return [];
      if (method === 'sonet_group.create') return 99;
      if (method === 'sonet_group.user.get') return [];
      if (method === 'sonet_group.user.add') return true;
      throw new Error(`Unexpected method ${method}`);
    });

    await expect(ensureGlobalSprintGroup(call as unknown as Call, '701')).resolves.toBe('99');
    await expect(ensureGlobalSprintGroup(call as unknown as Call, '701')).resolves.toBe('99');
    expect(call).toHaveBeenCalledWith(
      'sonet_group.create',
      {
        NAME: 'BitrixFlow: Спринты',
        PROJECT: 'Y',
        OPENED: 'Y',
        VISIBLE: 'Y',
        KEYWORDS: 'bitrixflow:sprints',
      },
      true,
      true,
    );
    expect(call).toHaveBeenCalledWith(
      'sonet_group.user.add',
      { GROUP_ID: '99', USER_ID: '701', ROLE: 'USER' },
      true,
      true,
    );
    expect(call.mock.calls.filter(([method]) => method === 'sonet_group.create')).toHaveLength(1);
  });

  it('resolves an existing global group without adding an existing member', async () => {
    const call = vi.fn(async (method: string) => {
      if (method === 'sonet_group.get')
        return [{ ID: '99', KEYWORDS: 'other, BitrixFlow:Sprints' }];
      if (method === 'sonet_group.user.get') return [{ USER_ID: '702' }];
      throw new Error(`Unexpected method ${method}`);
    });

    await expect(ensureGlobalSprintGroup(call as unknown as Call, '702')).resolves.toBe('99');
    expect(call.mock.calls.map(([method]) => method)).toEqual([
      'sonet_group.get',
      'sonet_group.user.get',
    ]);
  });

  it('resolves a group whose portal ignored KEYWORDS by its reserved name', async () => {
    const call = vi.fn(async (method: string) => {
      if (method === 'sonet_group.get') return [{ ID: '99', NAME: ' BitrixFlow: Спринты ' }];
      if (method === 'sonet_group.user.get') return [{ USER_ID: '711' }];
      throw new Error(`Unexpected method ${method}`);
    });

    await expect(ensureGlobalSprintGroup(call as unknown as Call, '711')).resolves.toBe('99');
    expect(call.mock.calls.some(([method]) => method === 'sonet_group.create')).toBe(false);
  });

  it('shares one group across users of the same installation and adds the second user', async () => {
    const call = vi.fn(async (method: string, params: any) => {
      if (method === 'sonet_group.get') return [];
      if (method === 'sonet_group.create') return 99;
      if (method === 'sonet_group.user.get') return params.ID === '99' ? [{ USER_ID: '708' }] : [];
      if (method === 'sonet_group.user.add') return true;
      throw new Error(`Unexpected method ${method}`);
    });

    await expect(
      ensureGlobalSprintGroup(call as unknown as Call, '708', 'installation'),
    ).resolves.toBe('99');
    await expect(
      ensureGlobalSprintGroup(call as unknown as Call, '709', 'installation'),
    ).resolves.toBe('99');
    expect(call.mock.calls.filter(([method]) => method === 'sonet_group.create')).toHaveLength(1);
    expect(call).toHaveBeenCalledWith(
      'sonet_group.user.add',
      { GROUP_ID: '99', USER_ID: '709', ROLE: 'USER' },
      true,
      true,
    );
  });

  it('adds the user when membership lookup is unavailable', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const call = vi.fn(async (method: string) => {
      if (method === 'sonet_group.get') return [{ ID: '99', KEYWORDS: 'bitrixflow:sprints' }];
      if (method === 'sonet_group.user.get') throw new Error('membership hidden');
      if (method === 'sonet_group.user.add') return true;
      throw new Error(`Unexpected method ${method}`);
    });

    await expect(
      ensureGlobalSprintGroup(call as unknown as Call, '710', 'installation'),
    ).resolves.toBe('99');
    expect(call).toHaveBeenCalledWith(
      'sonet_group.user.add',
      { GROUP_ID: '99', USER_ID: '710', ROLE: 'USER' },
      true,
      true,
    );
    warn.mockRestore();
  });

  it('loads the global cold-start mirror without a group filter', async () => {
    const dbWith = (rows: SprintMirrorRow[]) => ({
      collection: () => ({ aggregate: () => ({ toArray: async () => rows }) }),
    });
    taskMirrorStages.mockResolvedValueOnce({ db: dbWith([]), stages: [] }).mockResolvedValueOnce({
      db: dbWith([
        row({ taskId: '1', groupId: '11', groupName: 'Маркетинг', bitrixTags: ['project'] }),
      ]),
      stages: [],
    });
    const call = vi.fn(async (method: string, _params: Record<string, unknown>) => {
      if (method === 'sonet_group.get') return [{ ID: '99', KEYWORDS: 'bitrixflow:sprints' }];
      if (method === 'sonet_group.user.get') return [{ USER_ID: '703' }];
      if (method === 'tasks.task.list')
        return {
          tasks: [
            { id: '1', groupId: '11', groupName: 'Маркетинг', status: '2', tags: ['project'] },
          ],
        };
      throw new Error(`Unexpected method ${method}`);
    });

    const board = await loadSprintBoard(call as unknown as Call, 'installation', '', '703');

    const listCall = call.mock.calls.find(([method]) => method === 'tasks.task.list');
    expect(listCall?.[1]).not.toHaveProperty('filter[GROUP_ID]');
    expect(board).toMatchObject({ scope: 'global', projectId: '99' });
    expect(board.backlog[0]).toMatchObject({ projectId: '11', projectName: 'Маркетинг' });
  });

  it('creates a global sprint in the service group for the real portal user', async () => {
    taskMirrorStages.mockResolvedValue({
      db: { collection: () => ({ aggregate: () => ({ toArray: async () => [] }) }) },
      stages: [],
    });
    const call = vi.fn(async (method: string, params: any) => {
      if (method === 'sonet_group.get') return [{ ID: '99', KEYWORDS: 'bitrixflow:sprints' }];
      if (method === 'sonet_group.user.get') return [{ USER_ID: '706' }];
      if (method === 'tasks.task.list') return { tasks: [] };
      if (method === 'tasks.task.add') return { task: { id: '100' } };
      throw new Error(`Unexpected method ${method}`);
    });

    await expect(
      createSprint(
        call as unknown as Call,
        'installation',
        '',
        { responsibleId: '1', name: 'Общий спринт' },
        '706',
        true,
      ),
    ).resolves.toMatchObject({ sprintId: '100', name: 'Общий спринт' });
    expect(call).toHaveBeenCalledWith(
      'tasks.task.add',
      expect.objectContaining({
        fields: expect.objectContaining({ GROUP_ID: 99, TAGS: ['bitrixflow:sprint'] }),
      }),
      true,
      true,
    );
    expect(call.mock.calls.some(([method]) => method === 'sonet_group.user.add')).toBe(false);
  });

  it('переносит хвосты старой недели сразу при создании', async () => {
    taskMirrorStages.mockResolvedValue({
      db: { collection: () => ({ aggregate: () => ({ toArray: async () => [] }) }) },
      stages: [],
    });
    const call = vi.fn(async (method: string, params: any) => {
      if (method === 'sonet_group.get') return [{ ID: '99', KEYWORDS: 'bitrixflow:sprints' }];
      if (method === 'sonet_group.user.get') return [{ USER_ID: '706' }];
      if (method === 'tasks.task.list') return { tasks: [] };
      if (method === 'tasks.task.add') return { task: { id: '100' } };
      if (method === 'tasks.task.get') {
        const taskId = String(params.taskId);
        if (params['select[0]'])
          return {
            task: {
              id: taskId,
              tags: taskId === '100' ? ['bitrixflow:sprint'] : ['project'],
            },
          };
        return {
          task: {
            id: taskId,
            groupId: taskId === '100' ? '99' : '11',
            status: '2',
          },
        };
      }
      if (method === 'tasks.task.update') return true;
      if (method === 'tasks.task.chat.message.send') return true;
      throw new Error(`Unexpected method ${method}`);
    });

    const result = await createSprint(
      call as unknown as Call,
      'installation',
      '',
      {
        responsibleId: '706',
        name: 'Новая неделя',
        carryTaskIds: ['5'],
        carryFromSprintId: '10',
      },
      '706',
      true,
    );

    expect(result).toMatchObject({ sprintId: '100', carried: ['5'], carryFailed: [] });
    expect(call).toHaveBeenCalledWith(
      'tasks.task.update',
      {
        taskId: 5,
        fields: { TAGS: expect.arrayContaining(['sprint:100']) },
      },
      true,
      true,
    );
    expect(markSprintTasksCarried).toHaveBeenCalledWith('installation', '10', ['5'], '100');
  });

  it('does not let a non-admin create a week', async () => {
    const call = vi.fn() as Call;

    await expect(
      createSprint(call, 'member', '10', { responsibleId: '1' }, '1'),
    ).rejects.toMatchObject({ portalCode: 'SPRINT_FORBIDDEN', status: 403 });
    expect(call).not.toHaveBeenCalled();
  });

  it('moves a regular task from another project into a global sprint', async () => {
    const call = vi.fn(async (method: string, params: any) => {
      if (method === 'sonet_group.get') return [{ ID: '99', KEYWORDS: 'bitrixflow:sprints' }];
      if (method === 'sonet_group.user.get') return [{ USER_ID: '704' }];
      if (method === 'tasks.task.get') {
        const id = String(params.taskId);
        if (params['select[0]'])
          return { task: { id, tags: id === '1' ? ['project'] : ['bitrixflow:sprint'] } };
        return {
          task: {
            id,
            groupId: id === '1' ? '11' : '99',
            title: id === '1' ? 'Задача' : 'Глобальный спринт',
            status: '2',
          },
        };
      }
      if (method === 'tasks.task.update') return { task: { id: '1' } };
      if (method === 'tasks.task.chat.message.send') return true;
      throw new Error(`Unexpected method ${method}`);
    });

    await expect(
      moveTask(call as unknown as Call, 'installation', '', '1', '100', '704'),
    ).resolves.toMatchObject({
      taskId: '1',
      sprintId: '100',
      moved: true,
    });
    expect(call).toHaveBeenCalledWith(
      'tasks.task.update',
      { taskId: 1, fields: { TAGS: ['project', 'sprint:100'] } },
      true,
      true,
    );
  });

  it('rejects a project sprint as a global destination before writing', async () => {
    const call = vi.fn(async (method: string, params: any) => {
      if (method === 'sonet_group.get') return [{ ID: '99', KEYWORDS: 'bitrixflow:sprints' }];
      if (method === 'sonet_group.user.get') return [{ USER_ID: '705' }];
      if (method === 'tasks.task.get') {
        const id = String(params.taskId);
        if (params['select[0]'])
          return { task: { id, tags: id === '1' ? ['project'] : ['bitrixflow:sprint'] } };
        return { task: { id, groupId: '10', status: '2' } };
      }
      throw new Error(`Unexpected method ${method}`);
    });

    await expect(moveTask(call as unknown as Call, '705', '', '1', '100')).rejects.toMatchObject({
      portalCode: 'WRONG_PROJECT',
    });
    expect(call.mock.calls.some(([method]) => method === 'tasks.task.update')).toBe(false);
  });

  it('keeps the real user when completing a global sprint with cross-project moves', async () => {
    let listCalls = 0;
    const call = vi.fn(async (method: string, params: any) => {
      if (method === 'sonet_group.get') return [{ ID: '99', KEYWORDS: 'bitrixflow:sprints' }];
      if (method === 'sonet_group.user.get') return [{ USER_ID: '707' }];
      if (method === 'tasks.task.get') {
        const id = String(params.taskId);
        if (params['select[0]'])
          return { task: { id, tags: id === '100' ? ['bitrixflow:sprint'] : ['sprint:100'] } };
        return {
          task: {
            id,
            groupId: id === '100' ? '99' : '11',
            title: id === '100' ? 'Спринт' : 'Задача',
            status: id === '100' ? '3' : '2',
          },
        };
      }
      if (method === 'tasks.task.list') {
        listCalls += 1;
        return {
          tasks:
            listCalls === 1 ? [{ id: '1', groupId: '11', status: '2', tags: ['sprint:100'] }] : [],
        };
      }
      if (method === 'tasks.task.update') return { task: { id: '1' } };
      if (method === 'tasks.task.chat.message.send') return true;
      if (method === 'tasks.task.complete') return true;
      throw new Error(`Unexpected method ${method}`);
    });

    await expect(
      completeSprint(
        call as unknown as Call,
        'installation',
        '',
        '100',
        [{ taskId: '1', to: 'backlog' }],
        '707',
        true,
      ),
    ).resolves.toMatchObject({ status: 'completed', moved: 1 });
    expect(call.mock.calls.filter(([method]) => method === 'sonet_group.user.get')).toHaveLength(1);
    expect(call.mock.calls.some(([method]) => method === 'sonet_group.user.add')).toBe(false);
  });

  it('сообщает о сбое комментария, но сохраняет итог недели', async () => {
    let listCalls = 0;
    const call = vi.fn(async (method: string, params: any) => {
      if (method === 'sonet_group.get') return [{ ID: '99', KEYWORDS: 'bitrixflow:sprints' }];
      if (method === 'sonet_group.user.get') return [{ USER_ID: '707' }];
      if (method === 'tasks.task.get') {
        const id = String(params.taskId);
        if (params['select[0]'])
          return { task: { id, tags: id === '100' ? ['bitrixflow:sprint'] : ['sprint:100'] } };
        return {
          task: {
            id,
            groupId: id === '100' ? '99' : '11',
            title: id === '100' ? 'Спринт' : 'Задача',
            status: id === '100' ? '3' : '2',
          },
        };
      }
      if (method === 'tasks.task.list') {
        listCalls += 1;
        return {
          tasks:
            listCalls === 1 ? [{ id: '1', groupId: '11', status: '2', tags: ['sprint:100'] }] : [],
        };
      }
      if (method === 'tasks.task.update') return { task: { id: '1' } };
      if (method === 'tasks.task.complete') return true;
      if (method === 'task.commentitem.add') return false;
      throw new Error(`Unexpected method ${method}`);
    });

    await expect(
      completeSprint(
        call as unknown as Call,
        'installation',
        '',
        '100',
        [{ taskId: '1', to: 'backlog' }],
        '707',
        true,
        'Итог недели',
      ),
    ).resolves.toMatchObject({ status: 'completed', moved: 1, commentSaved: false });
    expect(saveSprintResult).toHaveBeenCalledWith('installation', '100', 'Итог недели');
  });

  it('sets size and assignee on regular tasks from any project in global scope', async () => {
    const call = vi.fn(async (method: string, params: any) => {
      if (method === 'tasks.task.get') {
        if (params['select[0]']) return { task: { tags: ['project', 'sprint:100'] } };
        return {
          task: { id: '1', groupId: '11', status: '2', responsible: { id: '1', name: 'Анна' } },
        };
      }
      if (method === 'tasks.task.update') return { task: { id: '1' } };
      throw new Error(`Unexpected method ${method}`);
    });

    await expect(setSize(call as unknown as Call, 'member', '', '1', 'S')).resolves.toMatchObject({
      size: 'S',
    });
    await expect(
      setAssignee(call as unknown as Call, 'member', '', '1', '1'),
    ).resolves.toMatchObject({
      responsibleId: '1',
    });
  });
});

describe('sprint task mutations', () => {
  it('updates sprint metadata in one portal call and refreshes the mirror', async () => {
    const call = vi.fn(async (method: string, params: any) => {
      if (method === 'tasks.task.get') {
        if (params['select[0]']) return { task: { id: '100', tags: ['bitrixflow:sprint'] } };
        return {
          task: {
            id: '100',
            title: 'Спринт 1',
            description: 'Старая цель',
            groupId: '10',
            status: '3',
            responsibleId: '1',
            responsibleName: 'Анна Кузнецова',
            responsible: { id: '1', name: 'Анна Кузнецова' },
            startDatePlan: '2026-11-30T00:00:00+03:00',
            endDatePlan: '2026-12-06T23:59:59+03:00',
          },
        };
      }
      if (method === 'tasks.task.update') return { task: { id: '100' } };
      if (method === 'user.get') return [{ ID: '2', NAME: 'Дмитрий', LAST_NAME: 'Соколов' }];
      throw new Error(`Unexpected method ${method}`);
    });

    const result = await updateSprint(
      call as unknown as Call,
      'member',
      '10',
      '100',
      {
        name: 'Спринт 2',
        goal: 'Новая цель',
        responsibleId: '2',
        dateStart: '2026-12-07T00:00:00+03:00',
        dateEnd: '2026-12-13T23:59:59+03:00',
      },
      '1',
      true,
    );

    expect(result).toEqual({
      sprintId: '100',
      name: 'Спринт 2',
      goal: 'Новая цель',
      status: 'active',
      responsibleId: '2',
      dateStart: '2026-12-07T00:00:00+03:00',
      dateEnd: '2026-12-13T23:59:59+03:00',
    });
    expect(call).toHaveBeenCalledWith(
      'tasks.task.update',
      {
        taskId: 100,
        fields: {
          TITLE: 'Спринт 2',
          DESCRIPTION: 'Новая цель',
          RESPONSIBLE_ID: 2,
          START_DATE_PLAN: '2026-12-07T00:00:00+03:00',
          END_DATE_PLAN: '2026-12-13T23:59:59+03:00',
        },
      },
      true,
      true,
    );
    expect(call.mock.calls.filter(([method]) => method === 'tasks.task.update')).toHaveLength(1);
    expect(call).toHaveBeenCalledWith('user.get', { 'filter[ID]': '2' }, false);
    expect(updateOne).toHaveBeenCalledTimes(1);
    const [filter, update] = updateOne.mock.calls[0];
    expect(filter).toEqual({ member_id: 'member', id: '100' });
    expect(update.$set.data).toMatchObject({
      id: '100',
      title: 'Спринт 2',
      description: 'Новая цель',
      responsibleId: '2',
      responsibleName: 'Дмитрий Соколов',
      responsible: { id: '2', name: 'Дмитрий Соколов' },
      status: '3',
      startDatePlan: '2026-12-07T00:00:00+03:00',
      endDatePlan: '2026-12-13T23:59:59+03:00',
    });
    expect(update.$set.data.tags).toEqual({ 0: { title: 'bitrixflow:sprint' } });
    expect(invalidateTaskMirrorVersion).toHaveBeenCalledWith('member', true);
    expect(invalidateByPrefix).toHaveBeenCalledWith('member:');
  });

  it.each([
    {
      case: 'a regular task',
      groupId: '10',
      status: '2',
      tags: ['project'],
      code: 'NOT_SPRINT',
    },
    {
      case: 'a sprint from another project',
      groupId: '11',
      status: '2',
      tags: ['bitrixflow:sprint'],
      code: 'WRONG_PROJECT',
    },
    {
      case: 'a completed sprint',
      groupId: '10',
      status: '5',
      tags: ['bitrixflow:sprint'],
      code: 'SPRINT_COMPLETED',
    },
  ])('rejects updating $case before writing', async ({ groupId, status, tags, code }) => {
    const call = vi.fn(async (method: string, params: any) => {
      if (method === 'tasks.task.get') {
        if (params['select[0]']) return { task: { id: '100', tags } };
        return { task: { id: '100', groupId, status } };
      }
      throw new Error(`Unexpected method ${method}`);
    });

    await expect(
      updateSprint(
        call as unknown as Call,
        'member',
        '10',
        '100',
        {
          name: 'Спринт',
          goal: 'Цель',
          responsibleId: '2',
        },
        'member',
        true,
      ),
    ).rejects.toMatchObject({ portalCode: code });
    expect(call.mock.calls.some(([method]) => method === 'tasks.task.update')).toBe(false);
    expect(updateOne).not.toHaveBeenCalled();
  });

  it('rejects an invalid sprint period before reading the portal', async () => {
    const call = vi.fn() as Call;

    await expect(
      updateSprint(call, 'member', '10', '100', {
        responsibleId: '2',
        dateStart: '2026-12-07T00:00:00+03:00',
        dateEnd: '2026-12-06T23:59:59+03:00',
      }),
    ).rejects.toMatchObject({ portalCode: 'BAD_DATES' });
    expect(call).not.toHaveBeenCalled();
  });

  it('lets only an admin start and edit a week', async () => {
    const make = () =>
      vi.fn(async (method: string, params: any) => {
        if (method === 'tasks.task.get') {
          if (params['select[0]']) return { task: { id: '5', tags: ['bitrixflow:sprint'] } };
          return {
            task: { id: '5', groupId: '10', status: '2', responsibleId: '1' },
          };
        }
        if (method === 'tasks.task.start') return true;
        if (method === 'tasks.task.update') return { task: { id: '5' } };
        if (method === 'tasks.task.list') return { tasks: [] };
        throw new Error(`Unexpected method ${method}`);
      });

    // Даже ответственный недели не может ни запустить, ни править.
    await expect(
      startSprint(make() as unknown as Call, 'member', '10', '5', '1'),
    ).rejects.toMatchObject({ portalCode: 'SPRINT_FORBIDDEN', status: 403 });
    await expect(
      updateSprint(make() as unknown as Call, 'member', '10', '5', {
        name: 'Неделя',
        goal: '',
        responsibleId: '1',
      }),
    ).rejects.toMatchObject({ portalCode: 'SPRINT_FORBIDDEN' });

    await expect(
      startSprint(make() as unknown as Call, 'member', '10', '5', '2', true),
    ).resolves.toMatchObject({ status: 'active' });
    await expect(
      updateSprint(
        make() as unknown as Call,
        'member',
        '10',
        '5',
        { name: 'Неделя', goal: '', responsibleId: '1' },
        '2',
        true,
      ),
    ).resolves.toMatchObject({ sprintId: '5' });
  });

  it('stops an active sprint and reopens a completed one, refusing the wrong state', async () => {
    const make = (status: string) =>
      vi.fn(async (method: string, params: any) => {
        if (method === 'tasks.task.get') {
          if (params['select[0]']) return { task: { id: '5', tags: ['bitrixflow:sprint'] } };
          return { task: { id: '5', groupId: '10', status } };
        }
        if (method === 'tasks.task.pause' || method === 'tasks.task.renew') return true;
        throw new Error(`Unexpected method ${method}`);
      });

    const active = make('3');
    await expect(stopSprint(active as unknown as Call, 'm', '10', '5', 'm', true)).resolves.toEqual(
      {
        sprintId: '5',
        status: 'planned',
      },
    );
    expect(active).toHaveBeenCalledWith('tasks.task.pause', { taskId: 5 }, true);
    expect(updateOne.mock.calls.at(-1)?.[1].$set.data.status).toBe('2');

    await expect(
      stopSprint(make('5') as unknown as Call, 'm', '10', '5', 'm', true),
    ).rejects.toMatchObject({
      portalCode: 'SPRINT_COMPLETED',
    });

    const done = make('5');
    await expect(
      reopenSprint(done as unknown as Call, 'm', '10', '5', 'm', true),
    ).resolves.toMatchObject({
      sprintId: '5',
      status: 'planned',
      restored: 0,
      restoreFailed: [],
    });
    expect(done).toHaveBeenCalledWith('tasks.task.renew', { taskId: 5 }, true);
    await expect(
      reopenSprint(make('3') as unknown as Call, 'm', '10', '5', 'm', true),
    ).rejects.toMatchObject({
      portalCode: 'SPRINT_NOT_COMPLETED',
    });
  });

  it('sets a due date keeping the old time and clears it', async () => {
    const call = vi.fn(async (method: string, params: any) => {
      if (method === 'tasks.task.get') {
        if (params['select[0]']) return { task: { id: '1', tags: ['project'] } };
        return {
          task: { id: '1', groupId: '10', status: '2', deadline: '2026-12-01T15:30:00+03:00' },
        };
      }
      if (method === 'tasks.task.update') return { task: { id: '1' } };
      throw new Error(`Unexpected method ${method}`);
    });
    await expect(
      setDeadline(call as unknown as Call, 'member', '10', '1', '2026-12-10'),
    ).resolves.toEqual({ taskId: '1', deadline: '2026-12-10T15:30:00+03:00' });
    await expect(setDeadline(call as unknown as Call, 'member', '10', '1', '')).resolves.toEqual({
      taskId: '1',
      deadline: null,
    });
    await expect(
      setDeadline(call as unknown as Call, 'member', '10', '1', '10.12.2026'),
    ).rejects.toMatchObject({ portalCode: 'BAD_DEADLINE' });
  });

  it('assigns and unassigns a regular task and refreshes the mirror each time', async () => {
    const call = vi.fn(async (method: string, params: any) => {
      if (method === 'tasks.task.get') {
        if (params['select[0]']) return { task: { id: '1', tags: ['project', 'sprint:100'] } };
        return {
          task: {
            id: '1',
            groupId: '10',
            status: '2',
            responsibleId: '1',
            responsibleName: 'Анна Кузнецова',
            responsible: { id: '1', name: 'Анна Кузнецова' },
          },
        };
      }
      if (method === 'tasks.task.update') return { task: { id: '1' } };
      if (method === 'user.get') return [{ ID: '2', NAME: 'Дмитрий', LAST_NAME: 'Соколов' }];
      throw new Error(`Unexpected method ${method}`);
    });

    await expect(setAssignee(call as unknown as Call, 'member', '10', '1', '2')).resolves.toEqual({
      taskId: '1',
      responsibleId: '2',
    });
    expect(call).toHaveBeenCalledWith(
      'tasks.task.update',
      { taskId: 1, fields: { RESPONSIBLE_ID: 2 } },
      true,
      true,
    );
    expect(updateOne.mock.calls[0][1].$set.data).toMatchObject({
      id: '1',
      responsibleId: '2',
      responsibleName: 'Дмитрий Соколов',
      responsible: { id: '2', name: 'Дмитрий Соколов' },
      status: '2',
    });

    updateOne.mockClear();
    await expect(setAssignee(call as unknown as Call, 'member', '10', '1', '')).resolves.toEqual({
      taskId: '1',
      responsibleId: '',
    });
    expect(call).toHaveBeenCalledWith(
      'tasks.task.update',
      { taskId: 1, fields: { RESPONSIBLE_ID: 0 } },
      true,
      true,
    );
    expect(updateOne.mock.calls[0][1].$set.data).toMatchObject({
      id: '1',
      responsibleId: '',
      responsibleName: '',
      responsible: { id: '', name: '' },
      status: '2',
    });
    expect(call.mock.calls.filter(([method]) => method === 'user.get')).toHaveLength(1);
  });

  it('reuses the mirrored responsible person when the id does not change', async () => {
    const call = vi.fn(async (method: string, params: any) => {
      if (method === 'tasks.task.get') {
        if (params['select[0]']) return { task: { id: '1', tags: ['project'] } };
        return {
          task: {
            id: '1',
            groupId: '10',
            status: '2',
            responsible: { id: '1', name: 'Анна Кузнецова', icon: 'anna.png' },
          },
        };
      }
      if (method === 'tasks.task.update') return { task: { id: '1' } };
      throw new Error(`Unexpected method ${method}`);
    });

    await setAssignee(call as unknown as Call, 'member', '10', '1', '1');

    expect(call.mock.calls.some(([method]) => method === 'user.get')).toBe(false);
    expect(updateOne.mock.calls[0][1].$set.data).toMatchObject({
      responsibleId: '1',
      responsibleName: 'Анна Кузнецова',
      responsible: { id: '1', name: 'Анна Кузнецова', icon: 'anna.png' },
    });
  });

  it.each([
    {
      case: 'a service task',
      groupId: '10',
      tags: ['bitrixflow:sprint'],
      code: 'NOT_REGULAR_TASK',
    },
    {
      case: 'a task from another project',
      groupId: '11',
      tags: ['project'],
      code: 'WRONG_PROJECT',
    },
  ])('rejects assigning $case before writing', async ({ groupId, tags, code }) => {
    const call = vi.fn(async (method: string, params: any) => {
      if (method === 'tasks.task.get') {
        if (params['select[0]']) return { task: { id: '1', tags } };
        return { task: { id: '1', groupId, status: '2' } };
      }
      throw new Error(`Unexpected method ${method}`);
    });

    await expect(
      setAssignee(call as unknown as Call, 'member', '10', '1', '2'),
    ).rejects.toMatchObject({
      portalCode: code,
    });
    expect(call.mock.calls.some(([method]) => method === 'tasks.task.update')).toBe(false);
    expect(updateOne).not.toHaveBeenCalled();
  });

  it('replaces only sprint tags and reports a failed history comment separately', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const call = vi.fn(async (method: string, params: any) => {
      if (method === 'tasks.task.get') {
        const id = String(params.taskId);
        if (params['select[0]'])
          return { task: { id, tags: id === '1' ? ['project', 'M'] : ['bitrixflow:sprint'] } };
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
      { taskId: 1, fields: { TAGS: ['project', 'M', 'sprint:100'] } },
      true,
      true,
    );
    expect(updateOne).toHaveBeenCalledTimes(1);
    const mirrorWrite = updateOne.mock.calls.find(([, update]) => update?.$set);
    expect(mirrorWrite?.[1].$set.updated_at).toBeInstanceOf(Date);
    expect(invalidateByPrefix).toHaveBeenCalledWith('member:');
    warn.mockRestore();
  });

  it('помечает старую историю при переносе из завершённой недели', async () => {
    const call = vi.fn(async (method: string, params: any) => {
      if (method === 'tasks.task.get') {
        const id = String(params.taskId);
        if (params['select[0]'])
          return {
            task: { id, tags: id === '1' ? ['project', 'M', 'sprint:50'] : ['bitrixflow:sprint'] },
          };
        return {
          task: {
            id,
            title: id === '1' ? 'Задача' : id === '50' ? 'Старая неделя' : 'Новая неделя',
            groupId: '10',
            status: id === '50' ? '5' : '2',
          },
        };
      }
      if (method === 'tasks.task.update') return { task: { id: '1' } };
      if (method === 'tasks.task.chat.message.send') return true;
      throw new Error(`Unexpected method ${method}`);
    }) as Call;

    await expect(moveTask(call, 'member', '10', '1', '100')).resolves.toMatchObject({
      moved: true,
      sprintId: '100',
    });
    expect(markSprintTasksCarried).toHaveBeenCalledWith('member', '50', ['1'], '100');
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
        if (params['select[0]']) return { task: { tags: ['project', 'M', 'sprint:100'] } };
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
      { taskId: 1, fields: { TAGS: ['project', 'sprint:100', 'L'] } },
      true,
      true,
    );

    vi.clearAllMocks();
    await expect(setSize(call, 'member', '10', '1', 'XXL' as any)).rejects.toMatchObject({
      portalCode: 'BAD_SIZE',
    });
    expect(call).not.toHaveBeenCalled();
  });

  it('allows XL only outside a sprint and keeps XL tasks out of sprints', async () => {
    const portal = (tags: string[]) =>
      vi.fn(async (method: string, params: any) => {
        if (method === 'tasks.task.get') {
          if (params['select[0]']) return { task: { id: '1', tags } };
          return { task: { id: '1', groupId: '10', status: '2' } };
        }
        if (method === 'tasks.task.update') return { task: { id: '1' } };
        throw new Error(`Unexpected method ${method}`);
      }) as unknown as Call;

    // Бэклог: XL ставится, часов у него нет.
    const backlog = portal(['project']);
    await expect(setSize(backlog, 'member', '10', '1', 'XL')).resolves.toEqual({
      taskId: '1',
      size: 'XL',
    });
    expect(backlog).toHaveBeenCalledWith(
      'tasks.task.update',
      { taskId: 1, fields: { TAGS: ['project', 'XL'] } },
      true,
      true,
    );

    // Задача в спринте: XL нельзя, запись не уходит.
    const inSprint = portal(['project', 'sprint:100']);
    await expect(setSize(inSprint, 'member', '10', '1', 'XL')).rejects.toMatchObject({
      portalCode: 'XL_IN_SPRINT',
    });
    expect(inSprint).not.toHaveBeenCalledWith('tasks.task.update', expect.anything(), true, true);

    // Перенос XL в спринт закрыт, в бэклог можно.
    const xl = portal(['project', 'XL']);
    await expect(moveTask(xl, 'member', '10', '1', '100')).rejects.toMatchObject({
      portalCode: 'XL_NOT_PLANNABLE',
    });
    expect(xl).not.toHaveBeenCalledWith('tasks.task.update', expect.anything(), true, true);

    // Общий редактор тегов не обходит запрет.
    await expect(
      assertSafeTaskTagUpdate(portal(['project', 'sprint:100']), '1', [
        'project',
        'sprint:100',
        'XL',
      ]),
    ).rejects.toMatchObject({ portalCode: 'XL_IN_SPRINT' });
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
      completeSprint(
        portal as unknown as Call,
        'member',
        '10',
        '100',
        [{ taskId: '1', to: 'backlog' }],
        'member',
        true,
      ),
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
      assertSprintServiceUpdateAllowed(portal as unknown as Call, '100', false),
    ).rejects.toMatchObject({ portalCode: 'SERVICE_TASK_UPDATE_FORBIDDEN', status: 403 });
    await expect(
      assertSprintServiceUpdateAllowed(portal as unknown as Call, '100', true),
    ).resolves.toBeUndefined();
    await expect(
      assertSprintServiceNotDeleted(portal as unknown as Call, '100'),
    ).rejects.toMatchObject({ portalCode: 'SERVICE_TASK_DELETE' });
    await expect(
      assertSprintServiceStatusNotChanged(portal as unknown as Call, '100'),
    ).rejects.toMatchObject({ portalCode: 'SERVICE_TASK_STATUS_CHANGE' });
    await expect(
      assertSafeTaskTagUpdate(portal as unknown as Call, '100', ['bitrixflow:sprint', 'M']),
    ).rejects.toMatchObject({ portalCode: 'SERVICE_TASK_TAG_UPDATE' });
    await expect(
      assertSprintProjectChange(portal as unknown as Call, '100', '11'),
    ).rejects.toMatchObject({ portalCode: 'SERVICE_TASK_PROJECT_CHANGE' });
  });

  it('allows size tag edits but blocks membership and service tag changes on regular tasks', async () => {
    const portal = vi.fn(async (method: string, params: any) => {
      if (method === 'tasks.task.get') {
        if (params['select[0]']) return { task: { tags: ['project', 'sprint:100', 'M'] } };
        return { task: { id: '1', groupId: '10', status: '2' } };
      }
      throw new Error(`Unexpected method ${method}`);
    });

    await expect(
      assertSafeTaskTagUpdate(portal as unknown as Call, '1', ['project', 'sprint:100', 'L']),
    ).resolves.toBeUndefined();
    await expect(
      assertSafeTaskTagUpdate(portal as unknown as Call, '1', ['project', 'M']),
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

  it('filters global mirror rows by the current user task ACL', async () => {
    taskMirrorStages.mockResolvedValue({
      db: {
        collection: () => ({
          aggregate: () => ({
            toArray: async () => [
              row({ taskId: '1', groupId: '11', groupName: 'Доступный проект' }),
              row({ taskId: '2', groupId: '12', groupName: 'Закрытый проект' }),
            ],
          }),
        }),
      },
      stages: [],
    });
    const call = vi.fn(async (method: string) => {
      if (method === 'sonet_group.get') return [{ ID: '99', KEYWORDS: 'bitrixflow:sprints' }];
      if (method === 'sonet_group.user.get') return [{ USER_ID: '703' }];
      if (method === 'tasks.task.list') return { tasks: [{ id: '1' }] };
      throw new Error(`Unexpected method ${method}`);
    });

    const board = await loadSprintBoard(call as unknown as Call, 'installation', '', '703');

    expect(board.backlog.map((task) => task.id)).toEqual(['1']);
  });

  it('rejects a second lifecycle operation while the first holds the scope lock', async () => {
    lockInsertOne
      .mockResolvedValueOnce({ acknowledged: true })
      .mockRejectedValueOnce({ code: 11000 });
    lockFindOneAndUpdate.mockResolvedValueOnce(null);
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const call = vi.fn(async (method: string, params: any) => {
      if (method === 'tasks.task.get') {
        const id = String(params.taskId);
        if (params['select[0]']) return { task: { id, tags: ['bitrixflow:sprint'] } };
        return { task: { id, groupId: '10', status: '2' } };
      }
      if (method === 'tasks.task.list') return { tasks: [] };
      if (method === 'tasks.task.start') {
        await gate;
        return true;
      }
      throw new Error(`Unexpected method ${method}`);
    });

    const first = startSprint(call as unknown as Call, 'member', '10', '5', '1', true);
    await vi.waitFor(() =>
      expect(call).toHaveBeenCalledWith('tasks.task.start', { taskId: 5 }, true),
    );
    await expect(
      startSprint(call as unknown as Call, 'member', '10', '6', '1', true),
    ).rejects.toMatchObject({ portalCode: 'SPRINT_BUSY', status: 409 });
    release();
    await expect(first).resolves.toMatchObject({ sprintId: '5', status: 'active' });
  });

  it('stops completion when a task left the sprint after the snapshot', async () => {
    const portal = vi.fn(async (method: string, params: any) => {
      if (method === 'tasks.task.get') {
        const id = String(params.taskId);
        if (params['select[0]'])
          return {
            task: { id, tags: id === '100' ? ['bitrixflow:sprint'] : ['sprint:200'] },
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
      if (method === 'tasks.task.update') return { task: { id: '1' } };
      throw new Error(`Unexpected method ${method}`);
    });

    await expect(
      completeSprint(
        portal as unknown as Call,
        'member',
        '10',
        '100',
        [{ taskId: '1', to: 'backlog' }],
        'member',
        true,
      ),
    ).rejects.toMatchObject({ portalCode: 'SPRINT_MEMBERSHIP_CHANGED' });
    expect(portal.mock.calls.some(([method]) => method === 'tasks.task.complete')).toBe(false);
  });

  it('rechecks membership immediately before completing the sprint', async () => {
    let listCalls = 0;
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
      if (method === 'tasks.task.list') {
        listCalls += 1;
        return {
          tasks: [{ id: listCalls === 1 ? '1' : '2', status: '2', tags: ['sprint:100'] }],
        };
      }
      if (method === 'tasks.task.update') return { task: { id: '1' } };
      if (method === 'tasks.task.chat.message.send') return true;
      if (method === 'tasks.task.complete') return true;
      throw new Error(`Unexpected method ${method}`);
    });

    await expect(
      completeSprint(
        portal as unknown as Call,
        'member',
        '10',
        '100',
        [{ taskId: '1', to: 'backlog' }],
        'member',
        true,
      ),
    ).rejects.toMatchObject({
      portalCode: 'SPRINT_MEMBERSHIP_CHANGED',
      details: { moved: 1, taskIds: ['2'] },
    });
    expect(portal.mock.calls.some(([method]) => method === 'tasks.task.complete')).toBe(false);
  });

  it('returns the same sprint for a repeated create request', async () => {
    taskMirrorStages.mockResolvedValue({
      db: { collection: () => ({ aggregate: () => ({ toArray: async () => [] }) }) },
      stages: [],
    });
    const call = vi.fn(async (method: string) => {
      if (method === 'sonet_group.get') return [{ ID: '99', KEYWORDS: 'bitrixflow:sprints' }];
      if (method === 'sonet_group.user.get') return [{ USER_ID: '706' }];
      if (method === 'tasks.task.list') return { tasks: [] };
      if (method === 'tasks.task.add') return { task: { id: '100' } };
      throw new Error(`Unexpected method ${method}`);
    });
    const input = { responsibleId: '1', name: 'Общий спринт', requestId: 'request-1' };

    const first = await createSprint(
      call as unknown as Call,
      'installation',
      '',
      input,
      '706',
      true,
    );
    const saved = requestUpdateOne.mock.calls[0][1].$set.result;
    requestInsertOne.mockRejectedValueOnce({ code: 11000 });
    requestFindOne.mockResolvedValueOnce({ status: 'done', result: saved });
    const second = await createSprint(
      call as unknown as Call,
      'installation',
      '',
      input,
      '706',
      true,
    );

    expect(second).toEqual(first);
    expect(call.mock.calls.filter(([method]) => method === 'tasks.task.add')).toHaveLength(1);
  });

  it('shows archived membership in completed sprint history', async () => {
    taskMirrorStages.mockResolvedValue({
      db: {
        collection: () => ({
          aggregate: () => ({
            toArray: async () => [
              row({
                taskId: '100',
                isSprintTask: true,
                rawStatus: '5',
                bitrixTags: ['bitrixflow:sprint'],
              }),
              row({ taskId: '1', rawStatus: '2', bitrixTags: ['project'] }),
            ],
          }),
        }),
      },
      stages: [],
    });
    frozenSprintHistory.mockResolvedValueOnce(
      new Map([
        [
          '100',
          {
            sizeHours: { XXS: 1, XS: 3, S: 6, M: 18, L: 30 },
            tasks: [{ id: '1', done: false, size: 'S', sizeHours: 6 }],
          },
        ],
      ]),
    );
    const call = vi.fn(async (method: string) => {
      if (method === 'socialnetwork.api.workgroup.get') return { ID: '10' };
      throw new Error(`Unexpected method ${method}`);
    });

    const board = await loadSprintBoard(call as unknown as Call, 'member', '10', '1');

    expect(board.sprints[0].tasks.map((task) => task.id)).toEqual(['1']);
    expect(board.backlog.map((task) => task.id)).toEqual(['1']);
  });

  it('дописывает состав завершённой вручную недели до переноса хвостов', async () => {
    taskMirrorStages.mockResolvedValue({
      db: {
        collection: () => ({
          aggregate: () => ({
            toArray: async () => [
              row({
                taskId: '100',
                isSprintTask: true,
                rawStatus: '5',
                bitrixTags: ['bitrixflow:sprint'],
              }),
              row({ taskId: '1', rawStatus: '2', bitrixTags: ['sprint:100'] }),
            ],
          }),
        }),
      },
      stages: [],
    });
    const hours = { XXS: 1, XS: 3, S: 6, M: 18, L: 30 };
    frozenSprintHistory.mockResolvedValueOnce(new Map([['100', { sizeHours: hours }]]));
    const call = vi.fn(async (method: string) => {
      if (method === 'socialnetwork.api.workgroup.get') return { ID: '10' };
      throw new Error(`Unexpected method ${method}`);
    });

    await loadSprintBoard(call as unknown as Call, 'member', '10', '1');

    expect(backfillSprintTasks).toHaveBeenCalledWith(
      'member',
      '100',
      hours,
      expect.arrayContaining([expect.objectContaining({ id: '1' })]),
    );
  });

  it('restores archived tasks when reopening a completed sprint', async () => {
    frozenSprintHistory.mockResolvedValueOnce(
      new Map([
        [
          '5',
          {
            sizeHours: { XXS: 1, XS: 3, S: 6, M: 18, L: 30 },
            tasks: [{ id: '1', done: false, size: 'S', sizeHours: 6 }],
          },
        ],
      ]),
    );
    let renewed = false;
    const portal = vi.fn(async (method: string, params: any) => {
      if (method === 'tasks.task.get') {
        const id = String(params.taskId);
        if (params['select[0]'])
          return { task: { id, tags: id === '5' ? ['bitrixflow:sprint'] : ['project'] } };
        return {
          task: {
            id,
            groupId: '10',
            status: id === '5' ? (renewed ? '2' : '5') : '2',
          },
        };
      }
      if (method === 'tasks.task.renew') {
        renewed = true;
        return true;
      }
      if (method === 'tasks.task.update') return { task: { id: '1' } };
      if (method === 'tasks.task.chat.message.send') return true;
      throw new Error(`Unexpected method ${method}`);
    });

    await expect(
      reopenSprint(portal as unknown as Call, 'member', '10', '5', '1', true),
    ).resolves.toMatchObject({ restored: 1, restoreFailed: [] });
    expect(portal).toHaveBeenCalledWith(
      'tasks.task.update',
      {
        taskId: 1,
        fields: { TAGS: expect.arrayContaining(['sprint:5']) },
      },
      true,
      true,
    );
  });
});
