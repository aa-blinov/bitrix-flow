import { expect, it, vi } from 'vitest';

it('mock creates the global sprint group and persists membership', async () => {
  vi.stubEnv('MOCK_B24', '1');
  vi.resetModules();
  try {
    const { mockHandle } = await import('./mock-b24');
    const created = mockHandle('sonet_group.create', {
      NAME: 'BitrixFlow: Спринты',
      PROJECT: 'Y',
      KEYWORDS: 'bitrixflow:sprints',
    } as any) as { ID: string; KEYWORDS: string };
    expect(created.KEYWORDS).toBe('bitrixflow:sprints');
    expect(mockHandle('sonet_group.get', {})).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ ID: created.ID, KEYWORDS: created.KEYWORDS }),
      ]),
    );
    mockHandle('sonet_group.user.add', {
      GROUP_ID: created.ID,
      USER_ID: '2',
      ROLE: 'USER',
    } as any);
    expect(mockHandle('sonet_group.user.get', { ID: created.ID })).toEqual(
      expect.arrayContaining([expect.objectContaining({ USER_ID: '2', ROLE: 'USER' })]),
    );
  } finally {
    vi.unstubAllEnvs();
    vi.resetModules();
  }
});

it('mock persists numeric sprint tasks, tags, plan dates and status overrides', async () => {
  vi.stubEnv('MOCK_B24', '1');
  vi.resetModules();
  try {
    const { mockHandle } = await import('./mock-b24');
    const created = mockHandle('tasks.task.add', {
      fields: {
        TITLE: 'Спринт',
        DESCRIPTION: 'Цель',
        GROUP_ID: '10',
        RESPONSIBLE_ID: '1',
        TAGS: ['bitrixflow:sprint'],
        START_DATE_PLAN: '2026-11-30T00:00:00+03:00',
        END_DATE_PLAN: '2026-12-06T23:59:59+03:00',
        PRIORITY: '1',
      },
    } as any) as { task: { id: string } };
    expect(created.task.id).toMatch(/^\d+$/);

    const read = () =>
      mockHandle('tasks.task.get', { taskId: created.task.id } as any) as {
        tags: string[];
        startDatePlan: string;
        endDatePlan: string;
        status: string;
      };
    expect(read()).toMatchObject({
      tags: ['bitrixflow:sprint'],
      startDatePlan: '2026-11-30T00:00:00+03:00',
      endDatePlan: '2026-12-06T23:59:59+03:00',
      status: '2',
    });

    mockHandle('tasks.task.start', { taskId: created.task.id } as any);
    expect(read().status).toBe('3');
    mockHandle('tasks.task.complete', { taskId: created.task.id } as any);
    expect(read().status).toBe('5');

    mockHandle('tasks.task.update', {
      taskId: '1001',
      fields: { TAGS: ['project', 'size:M', 'sprint:100'] },
    } as any);
    const listed = mockHandle('tasks.task.list', {
      'filter[GROUP_ID]': '10',
    } as any) as { tasks: Array<{ id: string; tags?: string[] }> };
    expect(listed.tasks.find((task) => task.id === '1001')?.tags).toEqual([
      'project',
      'size:M',
      'sprint:100',
    ]);

    const regularStatus = (
      mockHandle('tasks.task.get', { taskId: '1001' } as any) as { status: string }
    ).status;
    mockHandle('tasks.task.start', { taskId: '1001' } as any);
    expect(
      (mockHandle('tasks.task.get', { taskId: '1001' } as any) as { status: string }).status,
    ).toBe(regularStatus);
  } finally {
    vi.unstubAllEnvs();
    vi.resetModules();
  }
});
