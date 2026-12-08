import { describe, expect, it, vi } from 'vitest';
import {
  assertServiceTaskNotDeleted,
  assertServiceTaskStatusNotChanged,
  assertServiceTaskTagUpdate,
  isServiceGroup,
  isServiceSystemTag,
  isServiceTask,
} from './service-tasks';

describe('service tasks', () => {
  it('recognizes sprint and release service metadata', () => {
    expect(isServiceTask(['bitrixflow:sprint'])).toBe(true);
    expect(isServiceTask(['bitrixflow:release'])).toBe(true);
    expect(isServiceTask(['#bitrixflow:release'])).toBe(false);
    expect(isServiceSystemTag('sprint:1')).toBe(true);
    expect(isServiceSystemTag('release:1')).toBe(true);
    expect(isServiceSystemTag('project')).toBe(false);
    expect(isServiceGroup({ NAME: 'BitrixFlow: Релизы' })).toBe(true);
    expect(isServiceGroup({ NAME: 'BitrixFlow: Спринты' })).toBe(true);
    expect(isServiceGroup({ NAME: 'Обычный проект' })).toBe(false);
  });

  it('blocks ordinary edits of release service tasks', async () => {
    const call = vi.fn(async (method: string, params: Record<string, unknown> = {}) => {
      if (params['select[0]']) return { task: { id: '1', tags: ['bitrixflow:release'] } };
      return { task: { id: '1', status: '2', groupId: '99' } };
    });
    await expect(assertServiceTaskNotDeleted(call, '1')).rejects.toMatchObject({
      portalCode: 'SERVICE_TASK_DELETE',
    });
    await expect(assertServiceTaskStatusNotChanged(call, '1')).rejects.toMatchObject({
      portalCode: 'SERVICE_TASK_STATUS_CHANGE',
    });
    await expect(
      assertServiceTaskTagUpdate(call, '1', ['bitrixflow:release', 'new']),
    ).rejects.toMatchObject({
      portalCode: 'SERVICE_TASK_TAG_UPDATE',
    });
  });
});
