import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  assertReleaseTagsUnchanged,
  createRelease,
  moveTaskToRelease,
  ReleaseError,
  type Call,
} from './releases';

const mocks = vi.hoisted(() => ({
  saveTaskMirror: vi.fn(),
  invalidateByPrefix: vi.fn(),
  withTaskTagLock: vi.fn(),
  withSprintLock: vi.fn(),
  claimReleaseCreate: vi.fn(),
  completeReleaseCreate: vi.fn(),
  releaseReleaseCreate: vi.fn(),
}));

vi.mock('./task-mirror', () => ({ saveTaskMirror: mocks.saveTaskMirror }));
vi.mock('./task-mirror-query', () => ({
  invalidateTaskMirrorVersion: vi.fn(),
  taskMirrorStages: vi.fn(),
}));
vi.mock('./server-cache', () => ({ invalidateByPrefix: mocks.invalidateByPrefix }));
vi.mock('./sprint-lock', () => ({
  withTaskTagLock: mocks.withTaskTagLock,
  withSprintLock: mocks.withSprintLock,
}));
vi.mock('./release-create-request', () => ({
  claimReleaseCreate: mocks.claimReleaseCreate,
  completeReleaseCreate: mocks.completeReleaseCreate,
  releaseReleaseCreate: mocks.releaseReleaseCreate,
  ReleaseCreatePendingError: class extends Error {},
}));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.saveTaskMirror.mockResolvedValue(undefined);
  mocks.withTaskTagLock.mockImplementation(async (_memberId, _taskId, run) => run());
  mocks.withSprintLock.mockImplementation(async (_memberId, _scope, run) => run());
  mocks.claimReleaseCreate.mockResolvedValue(null);
  mocks.completeReleaseCreate.mockResolvedValue(undefined);
  mocks.releaseReleaseCreate.mockResolvedValue(undefined);
});

function portal(tags: string[], destinationStatus = '2') {
  let currentTags = tags;
  const call = vi.fn(async (method: string, params: any) => {
    if (method === 'sonet_group.get')
      return [{ ID: '99', NAME: 'BitrixFlow: Релизы', KEYWORDS: 'bitrixflow:releases' }];
    if (method === 'sonet_group.user.get') return [{ USER_ID: '1' }];
    if (method === 'sonet_group.user.add') return true;
    if (method === 'tasks.task.get') {
      const id = String(params.taskId);
      if (params['select[0]'])
        return { task: { id, tags: id === '1' ? currentTags : ['bitrixflow:release'] } };
      return {
        task: {
          id,
          title: id === '1' ? 'Задача' : 'Релиз',
          description: '',
          status: id === '1' ? '2' : destinationStatus,
          groupId: id === '1' ? '10' : '99',
        },
      };
    }
    if (method === 'tasks.task.update') {
      currentTags = params.fields.TAGS;
      return { task: { id: '1' } };
    }
    if (method === 'tasks.task.add') return { task: { id: '100', status: '1' } };
    throw new Error(`Unexpected method ${method}`);
  }) as Call;
  return { call, tags: () => currentTags };
}

describe('release moves', () => {
  it('replaces only release membership and preserves sprint and ordinary tags', async () => {
    const { call, tags } = portal(['project', 'sprint:7', 'release:1', 'P1', 'M']);
    await moveTaskToRelease(call, 'member-1', '1', '2');
    expect(tags()).toEqual(['project', 'sprint:7', 'P1', 'M', 'release:2']);
    expect(mocks.saveTaskMirror).toHaveBeenCalled();
  });

  it('rejects Discovery tasks and completed destinations', async () => {
    const discovery = portal(['discovery:ready', 'M']);
    await expect(moveTaskToRelease(discovery.call, 'member-1', '1', '2')).rejects.toMatchObject({
      portalCode: 'DISCOVERY_IN_RELEASE',
    });
    const completed = portal(['project'], '5');
    await expect(moveTaskToRelease(completed.call, 'member-1', '1', '2')).rejects.toMatchObject({
      portalCode: 'RELEASE_COMPLETED',
    });
  });

  it('guards release membership in the generic tag editor', async () => {
    const { call } = portal(['project', 'release:1']);
    await expect(
      assertReleaseTagsUnchanged(call, '1', ['project', 'release:2']),
    ).rejects.toBeInstanceOf(ReleaseError);
    await expect(
      assertReleaseTagsUnchanged(call, '1', ['project', 'release:1', 'new']),
    ).resolves.toBeUndefined();
  });
});

describe('release creation', () => {
  it('creates a Bitrix service task in the hidden release group', async () => {
    const { call } = portal([]);
    const result = await createRelease(
      call,
      'member-1',
      { name: 'Релиз 1', goal: 'Цель', responsibleId: '1', requestId: 'r1' },
      '1',
      true,
    );
    expect(result).toMatchObject({ releaseId: '100', name: 'Релиз 1', status: 'planned' });
    expect(call).toHaveBeenCalledWith(
      'tasks.task.add',
      expect.objectContaining({
        fields: expect.objectContaining({
          GROUP_ID: 99,
          TAGS: expect.arrayContaining(['bitrixflow:release']),
          TITLE: 'Релиз 1',
        }),
      }),
      true,
      true,
    );
    expect(mocks.completeReleaseCreate).toHaveBeenCalled();
  });
});
