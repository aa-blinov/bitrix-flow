import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({
  getAuthorizedMemberId: vi.fn(),
  getDb: vi.fn(),
  taskMirrorStages: vi.fn(),
  postBitrixJson: vi.fn(),
  fetchProjectStagesServer: vi.fn(),
  maybeTransitionDiscovery: vi.fn(),
  transitionDiscoveryBackfill: vi.fn(),
}));

vi.mock('@/lib/authorized-member', () => ({
  getAuthorizedMemberId: mocks.getAuthorizedMemberId,
}));
vi.mock('@/lib/session', () => ({ sessionCookie: { name: 'session' } }));
vi.mock('@/lib/mongo', () => ({ getDb: mocks.getDb }));
vi.mock('@/lib/task-mirror-query', () => ({
  taskMirrorStages: mocks.taskMirrorStages,
  mergedCollection: (memberId: string) => `task_merged_${memberId}`,
}));
vi.mock('@/lib/bitrix-request', () => ({ postBitrixJson: mocks.postBitrixJson }));
vi.mock('@/lib/project-stages-server', () => ({
  fetchProjectStagesServer: mocks.fetchProjectStagesServer,
}));
vi.mock('@/lib/discovery', () => ({
  maybeTransitionDiscovery: mocks.maybeTransitionDiscovery,
}));
vi.mock('@/lib/task-mirror', () => ({
  transitionDiscoveryBackfill: mocks.transitionDiscoveryBackfill,
}));

const { GET } = await import('./route');

describe('board bootstrap cold start', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    let mirrored = false;
    const task = {
      ID: '1',
      TITLE: 'Cold task',
      GROUP_ID: '10',
      STAGE_ID: '100',
      STATUS: '2',
      PRIORITY: '1',
    };
    const aggregate = vi.fn((pipeline: Array<Record<string, any>>) => {
      const facet = pipeline.find((stage) => stage.$facet)?.$facet;
      if (facet?.c0_tasks)
        return {
          next: async () => ({
            c0_tasks: [task],
            c0_total: [{ value: 1 }],
            c1_tasks: [],
            c1_total: [],
          }),
        };
      return { next: async () => ({ tasks: [], total: [] }) };
    });
    mocks.getAuthorizedMemberId.mockResolvedValue('member-1');
    mocks.getDb.mockResolvedValue({
      collection(name: string) {
        return {
          findOne: async () =>
            name === 'user_tokens'
              ? { domain: 'example.bitrix24.ru', access_token: 'token' }
              : mirrored
                ? { _id: 1 }
                : null,
          aggregate,
          bulkWrite: async () => {
            mirrored = true;
            return {};
          },
        };
      },
    });
    mocks.taskMirrorStages.mockResolvedValue({ stages: [] });
    mocks.fetchProjectStagesServer.mockResolvedValue([
      { id: '100', name: 'New', color: '47d1e2', sort: 100, systemType: 'NEW', entityId: '10' },
    ]);
    mocks.postBitrixJson.mockResolvedValue({ result: { tasks: [task] } });
    mocks.maybeTransitionDiscovery.mockResolvedValue({ transitioned: true });
    mocks.transitionDiscoveryBackfill.mockResolvedValue(undefined);
  });

  it('fills an empty mirror before returning bootstrap columns', async () => {
    const response = await GET(
      new NextRequest('http://localhost/api/tasks/all?board=1&bootstrap=1&projectId=10&limit=50'),
    );
    const data = await response.json();

    expect(mocks.postBitrixJson).toHaveBeenCalledTimes(1);
    expect(data.stages).toHaveLength(1);
    expect(data.columns).toHaveLength(2);
    expect(data.columns[0].tasks[0].title).toBe('Cold task');
  });

  it('evaluates ready Discovery tasks recovered by cold start', async () => {
    mocks.postBitrixJson.mockResolvedValue({
      result: {
        tasks: [
          {
            ID: '1',
            TITLE: 'Ready task',
            GROUP_ID: '10',
            STAGE_ID: '100',
            STATUS: '2',
            PRIORITY: '1',
            TAGS: ['discovery:ready', 'P1', 'M'],
          },
        ],
      },
    });

    await GET(new NextRequest('http://localhost/api/tasks/all?board=1&bootstrap=1&projectId=10'));

    expect(mocks.transitionDiscoveryBackfill).toHaveBeenCalledWith(
      'member-1',
      expect.arrayContaining([
        expect.objectContaining({ ID: '1', TAGS: ['discovery:ready', 'P1', 'M'] }),
      ]),
    );
  });

  it('shares one cold start between simultaneous bootstrap requests', async () => {
    let release = () => {};
    let markStarted = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const started = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    mocks.postBitrixJson.mockImplementation(async () => {
      markStarted();
      await gate;
      return {
        result: {
          tasks: [{ ID: '1', TITLE: 'Cold task', GROUP_ID: '10', STAGE_ID: '100', STATUS: '2' }],
        },
      };
    });
    const request = () =>
      GET(
        new NextRequest('http://localhost/api/tasks/all?board=1&bootstrap=1&projectId=10&limit=50'),
      );
    const first = request();
    const second = request();
    await started;
    release();
    const [left, right] = await Promise.all([first, second]);

    expect(mocks.postBitrixJson).toHaveBeenCalledTimes(1);
    expect((await left.json()).columns[0].tasks[0].title).toBe('Cold task');
    expect((await right.json()).columns[0].tasks[0].title).toBe('Cold task');
  });

  it('rechecks the mirror after a delayed stage fetch', async () => {
    let releaseBackfill = () => {};
    let releaseStages = () => {};
    let markBackfillStarted = () => {};
    let markSecondStages = () => {};
    const backfillGate = new Promise<void>((resolve) => {
      releaseBackfill = resolve;
    });
    const stageGate = new Promise<void>((resolve) => {
      releaseStages = resolve;
    });
    const backfillStarted = new Promise<void>((resolve) => {
      markBackfillStarted = resolve;
    });
    const secondStagesStarted = new Promise<void>((resolve) => {
      markSecondStages = resolve;
    });
    let stageCalls = 0;
    mocks.fetchProjectStagesServer.mockImplementation(async () => {
      stageCalls += 1;
      if (stageCalls === 2) {
        markSecondStages();
        await stageGate;
      }
      return [
        { id: '100', name: 'New', color: '47d1e2', sort: 100, systemType: 'NEW', entityId: '10' },
      ];
    });
    mocks.postBitrixJson.mockImplementation(async () => {
      markBackfillStarted();
      await backfillGate;
      return {
        result: {
          tasks: [{ ID: '1', TITLE: 'Cold task', GROUP_ID: '10', STAGE_ID: '100', STATUS: '2' }],
        },
      };
    });
    const request = () =>
      GET(
        new NextRequest('http://localhost/api/tasks/all?board=1&bootstrap=1&projectId=10&limit=50'),
      );
    const first = request();
    await backfillStarted;
    const second = request();
    await secondStagesStarted;
    releaseBackfill();
    await first;
    releaseStages();
    const response = await second;

    expect(mocks.postBitrixJson).toHaveBeenCalledTimes(1);
    expect((await response.json()).columns[0].tasks[0].title).toBe('Cold task');
  });

  it('keeps bootstrap shape when the portal has no tasks', async () => {
    mocks.postBitrixJson.mockResolvedValue({ result: { tasks: [] } });
    const response = await GET(
      new NextRequest('http://localhost/api/tasks/all?board=1&bootstrap=1&projectId=10&limit=50'),
    );
    const data = await response.json();

    expect(data.stages).toHaveLength(1);
    expect(data.columns).toHaveLength(2);
    expect(data.columns.every((column: { tasks: unknown[] }) => column.tasks.length === 0)).toBe(
      true,
    );
    expect(data.tasks).toBeUndefined();
  });
});

describe('list sort', () => {
  let pipeline: Array<Record<string, object>> = [];

  beforeEach(() => {
    vi.clearAllMocks();
    pipeline = [];
    mocks.getAuthorizedMemberId.mockResolvedValue('member-1');
    mocks.taskMirrorStages.mockResolvedValue({ stages: [] });
    mocks.getDb.mockResolvedValue({
      collection: (name: string) => ({
        findOne: async () =>
          name === 'user_tokens'
            ? { domain: 'example.bitrix24.ru', access_token: 'token' }
            : { _id: 1 },
        aggregate: (stages: Array<Record<string, object>>) => {
          pipeline = stages;
          return { next: async () => ({ tasks: [], total: [] }) };
        },
      }),
    });
  });

  const sortStage = () => pipeline.find((stage) => stage.$sort)?.$sort;

  // Приоритет это тег, у большинства задач его нет. Mongo ставит null первым по
  // возрастанию, и клик по «Приоритет» выводил наверх задачи без приоритета.
  it.each(['asc', 'desc'])('keeps tasks without priority last for %s', async (direction) => {
    await GET(new NextRequest(`http://localhost/api/tasks/all?sorts=prio:${direction}`));

    expect(pipeline).toContainEqual({
      $addFields: { noPrio: { $cond: [{ $eq: ['$prio', null] }, 1, 0] } },
    });
    expect(Object.entries(sortStage() ?? {})).toEqual([
      ['noPrio', 1],
      ['prio', direction === 'asc' ? 1 : -1],
      ['taskId', -1],
    ]);
  });

  it('keeps tasks without deadline last', async () => {
    await GET(new NextRequest('http://localhost/api/tasks/all?sorts=deadline:desc'));

    expect(pipeline).toContainEqual({
      $addFields: { noDeadline: { $cond: [{ $eq: ['$deadlineDate', null] }, 1, 0] } },
    });
    expect(Object.entries(sortStage() ?? {})).toEqual([
      ['noDeadline', 1],
      ['deadlineDate', -1],
      ['taskId', -1],
    ]);
  });

  // Доска «По приоритету» внутри одного приоритета ставит ближние сроки выше.
  it('keeps empty values last for priority then deadline', async () => {
    await GET(new NextRequest('http://localhost/api/tasks/all?sorts=prio:asc,deadline:asc'));

    expect(pipeline).toContainEqual({
      $addFields: {
        noPrio: { $cond: [{ $eq: ['$prio', null] }, 1, 0] },
        noDeadline: { $cond: [{ $eq: ['$deadlineDate', null] }, 1, 0] },
      },
    });
    expect(Object.entries(sortStage() ?? {})).toEqual([
      ['noPrio', 1],
      ['prio', 1],
      ['noDeadline', 1],
      ['deadlineDate', 1],
      ['taskId', -1],
    ]);
  });
});

describe('discovery filters', () => {
  let pipeline: Array<Record<string, any>> = [];

  beforeEach(() => {
    vi.clearAllMocks();
    pipeline = [];
    mocks.getAuthorizedMemberId.mockResolvedValue('member-1');
    mocks.taskMirrorStages.mockResolvedValue({ stages: [] });
    mocks.getDb.mockResolvedValue({
      collection: (name: string) => ({
        findOne: async () =>
          name === 'user_tokens'
            ? { domain: 'example.bitrix24.ru', access_token: 'token' }
            : { _id: 1 },
        aggregate: (stages: Array<Record<string, any>>) => {
          pipeline = stages;
          return {
            next: async () => ({
              tasks: [],
              total: [],
              c0_tasks: [],
              c0_total: [],
            }),
          };
        },
      }),
    });
  });

  it('filters open Discovery tasks by normalized status', async () => {
    await GET(new NextRequest('http://localhost/api/tasks/all?discovery=1&discoveryStatus=ready'));

    expect(pipeline).toContainEqual({
      $match: { isDiscoveryTask: true, discoveryStatus: 'ready', rawStatus: { $ne: '5' } },
    });
  });

  it('supports tasks without a Discovery status', async () => {
    await GET(new NextRequest('http://localhost/api/tasks/all?discoveryStatus=none'));

    expect(pipeline).toContainEqual({ $match: { discoveryStatus: null } });
  });

  it('builds Discovery board facets without project stages', async () => {
    const columns = JSON.stringify([{ id: 'ready', discoveryStage: 'ready' }]);
    const response = await GET(
      new NextRequest(
        `http://localhost/api/tasks/all?board=1&discovery=1&columns=${encodeURIComponent(columns)}`,
      ),
    );
    const data = await response.json();
    const facet = pipeline.find((stage) => stage.$facet)?.$facet;

    expect(facet.c0_tasks[0]).toEqual({
      $match: { isDiscoveryTask: true, discoveryStatus: 'ready', rawStatus: { $ne: '5' } },
    });
    expect(data.columns[0]).toMatchObject({ id: 'ready', tasks: [], total: 0 });
  });

  it('combines Initiative and conflicted statuses in one column', async () => {
    const columns = JSON.stringify([
      { id: 'initiative', discoveryStage: 'initiative', includeDiscoveryConflicts: true },
    ]);
    await GET(
      new NextRequest(
        `http://localhost/api/tasks/all?board=1&discovery=1&columns=${encodeURIComponent(columns)}`,
      ),
    );
    const facet = pipeline.find((stage) => stage.$facet)?.$facet;

    expect(facet.c0_tasks[0]).toEqual({
      $match: {
        isDiscoveryTask: true,
        rawStatus: { $ne: '5' },
        $and: [
          {
            $or: [
              { discoveryStatus: 'initiative' },
              { isDiscoveryTask: true, discoveryStatus: null },
            ],
          },
        ],
      },
    });
  });

  it('keeps the combined predicate when loading more Initiative tasks', async () => {
    await GET(
      new NextRequest(
        'http://localhost/api/tasks/all?discovery=1&discoveryStatus=initiative&includeDiscoveryConflicts=1',
      ),
    );

    expect(pipeline).toContainEqual({
      $match: {
        isDiscoveryTask: true,
        rawStatus: { $ne: '5' },
        $and: [
          {
            $or: [
              { discoveryStatus: 'initiative' },
              { isDiscoveryTask: true, discoveryStatus: null },
            ],
          },
        ],
      },
    });
  });

  it('returns conflicted Discovery statuses in an explicit bucket', async () => {
    const columns = JSON.stringify([{ id: 'conflicts', includeDiscoveryConflicts: true }]);
    await GET(
      new NextRequest(
        `http://localhost/api/tasks/all?board=1&discovery=1&columns=${encodeURIComponent(columns)}`,
      ),
    );
    const facet = pipeline.find((stage) => stage.$facet)?.$facet;

    expect(facet.c0_tasks[0]).toEqual({
      $match: { isDiscoveryTask: true, discoveryStatus: null, rawStatus: { $ne: '5' } },
    });
  });

  it('filters tasks by release and accepts no release', async () => {
    await GET(new NextRequest('http://localhost/api/tasks/all?releaseId=42'));
    expect(pipeline).toContainEqual({ $match: { releaseId: '42' } });
    pipeline = [];
    await GET(new NextRequest('http://localhost/api/tasks/all?releaseId=none'));
    expect(pipeline).toContainEqual({ $match: { releaseId: null } });
  });

  it('rejects a malformed release id', async () => {
    const response = await GET(new NextRequest('http://localhost/api/tasks/all?releaseId=42;drop'));
    expect(response.status).toBe(400);
  });

  it('looks up release names and groups by release', async () => {
    await GET(new NextRequest('http://localhost/api/tasks/all?groupBy=release&sorts=release:asc'));
    expect(pipeline).toContainEqual(
      expect.objectContaining({
        $lookup: expect.objectContaining({ localField: 'releaseId', foreignField: 'taskId' }),
      }),
    );
    expect(pipeline).toContainEqual(
      expect.objectContaining({
        $addFields: expect.objectContaining({ groupKey: { $ifNull: ['$releaseId', 'none'] } }),
      }),
    );
    expect(pipeline).toContainEqual({
      $addFields: { noRelease: { $cond: [{ $eq: ['$releaseName', null] }, 1, 0] } },
    });
  });
});
