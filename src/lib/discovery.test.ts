import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  assertDiscoveryTagsUnchanged,
  maybeTransitionDiscovery,
  returnTaskToDiscovery,
  updateDiscoveryTask,
  DiscoveryError,
} from './discovery';

const mocks = vi.hoisted(() => ({
  syncTaskMirror: vi.fn(),
  saveTaskMirror: vi.fn(),
  invalidateByPrefix: vi.fn(),
  withTaskTagLock: vi.fn(),
  withSprintLock: vi.fn(),
}));

vi.mock('./task-mirror', () => ({
  syncTaskMirror: mocks.syncTaskMirror,
  saveTaskMirror: mocks.saveTaskMirror,
}));
vi.mock('./server-cache', () => ({ invalidateByPrefix: mocks.invalidateByPrefix }));
vi.mock('./sprint-lock', () => ({
  withTaskTagLock: mocks.withTaskTagLock,
  withSprintLock: mocks.withSprintLock,
}));

const readyTags = [
  'discovery:ready',
  'P1',
  'Фича',
  'M',
  'dor:acceptance',
  'dor:dependencies',
  'dor:blockers',
  'project',
];

function portal(initial: Record<string, unknown>) {
  let task = {
    id: '1',
    title: 'Задача',
    description: 'Требования описаны',
    status: '2',
    groupId: '10',
    ...initial,
  };
  const tags = new Set(initial.tags as string[]);
  const call = vi.fn(async (method: string, params: Record<string, any> = {}): Promise<any> => {
    if (method === 'tasks.task.get') {
      if (params.select?.[1] === 'TAGS') return { task: { id: task.id, tags: [...tags] } };
      return { task: { ...task, tags: [...tags] } };
    }
    if (method === 'tasks.task.update') {
      const fields = params.fields;
      if (Array.isArray(fields.TAGS)) {
        tags.clear();
        fields.TAGS.forEach((tag: string) => tags.add(tag));
      }
      task = { ...task, ...fields, id: task.id };
      return { task: { id: task.id } };
    }
    throw new Error(`Unexpected method ${method}`);
  });
  return { call, tags, task: () => task };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.syncTaskMirror.mockResolvedValue(undefined);
  mocks.saveTaskMirror.mockResolvedValue(undefined);
  mocks.withTaskTagLock.mockImplementation(async (_memberId, _taskId, run) => run());
  mocks.withSprintLock.mockImplementation(async (_memberId, _key, run) => run());
});

describe('return to Discovery', () => {
  it('removes Delivery membership and resets DoR while keeping ordinary tags', async () => {
    const { call, tags } = portal({
      tags: [
        'flow:delivery',
        'sprint:10',
        'release:20',
        'dor:acceptance',
        'rnd:state:done',
        'dod:tested',
        'project',
      ],
    });
    const result = await returnTaskToDiscovery(
      call,
      'member-1',
      '1',
      'Нужно пересмотреть требования',
    );
    expect(result.discoveryStatus).toBe('initiative');
    expect([...tags]).toEqual(['project', 'discovery:initiative']);
  });

  it('rejects a closed task and a service task', async () => {
    const closed = portal({ status: '5', tags: ['flow:delivery'] });
    await expect(
      returnTaskToDiscovery(closed.call, 'member-1', '1', 'Причина'),
    ).rejects.toMatchObject({
      portalCode: 'DISCOVERY_TASK_CLOSED',
    });
    const service = portal({ tags: ['bitrixflow:sprint'] });
    await expect(
      returnTaskToDiscovery(service.call, 'member-1', '1', 'Причина'),
    ).rejects.toMatchObject({
      portalCode: 'SERVICE_TASK_RETURN',
    });
    const rnd = portal({ tags: ['discovery:rnd', 'rnd:state:active'] });
    await expect(returnTaskToDiscovery(rnd.call, 'member-1', '1', 'Причина')).rejects.toMatchObject(
      {
        portalCode: 'RND_DECISION_REQUIRED',
      },
    );
  });

  it('requires the explicit return action for a Delivery task', async () => {
    const { call } = portal({ tags: ['flow:delivery', 'project'] });
    await expect(
      updateDiscoveryTask(call, 'member-1', '1', { status: 'initiative' }),
    ).rejects.toMatchObject({ portalCode: 'DISCOVERY_RETURN_REQUIRED' });
    await expect(
      updateDiscoveryTask(call, 'member-1', '1', { status: null }),
    ).rejects.toMatchObject({
      portalCode: 'NOT_DISCOVERY',
    });
  });
});

describe('discovery mutations', () => {
  it('moves a complete ready task to Delivery and preserves ordinary tags', async () => {
    const { call, tags } = portal({ tags: readyTags });

    const result = await updateDiscoveryTask(call, 'member-1', '1', {
      checks: { acceptance: true },
    });

    expect(result.transitioned).toBe(true);
    expect([...tags]).toEqual(
      expect.arrayContaining(['P1', 'Фича', 'M', 'project', 'flow:delivery']),
    );
    expect([...tags].some((tag) => tag.startsWith('discovery:'))).toBe(false);
    expect([...tags]).toEqual(
      expect.arrayContaining(['dor:acceptance', 'dor:dependencies', 'dor:blockers']),
    );
    expect(mocks.syncTaskMirror).toHaveBeenCalledWith('member-1', '1', 'ONTASKUPDATE');
  });

  it('removes R&D history when a ready task moves to Delivery', async () => {
    const { call, tags } = portal({
      tags: [...readyTags, 'rnd:state:done', 'rnd:decision:requirements'],
    });
    const result = await updateDiscoveryTask(call, 'member-1', '1', {
      checks: { acceptance: true },
    });
    expect(result.transitioned).toBe(true);
    expect([...tags].some((tag) => tag.startsWith('rnd:'))).toBe(false);
    expect([...tags]).toContain('flow:delivery');
  });

  it('resolves conflicting Discovery statuses through the normal selector', async () => {
    const { call, tags } = portal({ tags: ['discovery:ready', 'discovery:rnd', 'project'] });
    const result = await updateDiscoveryTask(call, 'member-1', '1', { status: 'initiative' });
    expect(result.discoveryStatus).toBe('initiative');
    expect([...tags]).toEqual(['project', 'discovery:initiative']);
  });

  it('removes Discovery and DoR tags when the task leaves Discovery', async () => {
    const { call, tags } = portal({ tags: readyTags });

    const result = await updateDiscoveryTask(call, 'member-1', '1', { status: null });

    expect(result.transitioned).toBe(false);
    expect([...tags]).toEqual(['P1', 'Фича', 'M', 'project']);
  });

  it('keeps an incomplete ready task in Discovery', async () => {
    const { call, tags } = portal({
      tags: ['discovery:ready', 'P1', 'Фича', 'XL', 'project'],
    });

    const result = await updateDiscoveryTask(call, 'member-1', '1', {
      checks: { acceptance: true },
    });

    expect(result.transitioned).toBe(false);
    expect([...tags]).toEqual(['discovery:ready', 'P1', 'Фича', 'XL', 'project', 'dor:acceptance']);
  });

  it('does not write twice after automatic transition', async () => {
    const { call } = portal({ tags: readyTags });
    await maybeTransitionDiscovery('member-1', '1', call);
    const writes = call.mock.calls.filter(([method]) => method === 'tasks.task.update').length;

    expect(await maybeTransitionDiscovery('member-1', '1', call)).toBeNull();
    expect(call.mock.calls.filter(([method]) => method === 'tasks.task.update')).toHaveLength(
      writes,
    );
  });

  it('rejects Discovery changes while the task belongs to a sprint', async () => {
    const { call } = portal({ tags: ['discovery:ready', 'sprint:42', 'M'] });

    await expect(
      updateDiscoveryTask(call, 'member-1', '1', { status: 'requirements' }),
    ).rejects.toMatchObject({ portalCode: 'DISCOVERY_SPRINT_CONFLICT' });
    expect(call.mock.calls.some(([method]) => method === 'tasks.task.update')).toBe(false);
  });

  it('does not advance the mirror when the portal rejects the write', async () => {
    const { call } = portal({ tags: ['discovery:initiative', 'project'] });
    const original = call.getMockImplementation()!;
    call.mockImplementation(async (method, params) =>
      method === 'tasks.task.update' ? false : original(method, params),
    );

    await expect(
      updateDiscoveryTask(call, 'member-1', '1', { status: 'requirements' }),
    ).rejects.toBeInstanceOf(DiscoveryError);
    expect(mocks.syncTaskMirror).not.toHaveBeenCalled();
  });
});

describe('generic tag guard', () => {
  it('allows ordinary tag edits that preserve Discovery metadata', async () => {
    const { call } = portal({ tags: ['discovery:ready', 'dor:acceptance', 'project'] });
    await expect(
      assertDiscoveryTagsUnchanged(call, '1', [
        'discovery:ready',
        'dor:acceptance',
        'project',
        'new',
      ]),
    ).resolves.toBeUndefined();
  });

  it('rejects adding, removing or changing reserved tags through the generic editor', async () => {
    const { call } = portal({ tags: ['discovery:ready', 'dor:acceptance', 'project'] });
    await expect(
      assertDiscoveryTagsUnchanged(call, '1', ['discovery:requirements', 'project']),
    ).rejects.toMatchObject({ portalCode: 'DISCOVERY_TAGS_READONLY' });
  });
});
