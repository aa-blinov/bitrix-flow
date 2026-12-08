import { expect, it, vi } from 'vitest';

it('mock persists release service task fields, membership and lifecycle', async () => {
  vi.stubEnv('MOCK_B24', '1');
  vi.resetModules();
  try {
    const { mockHandle } = await import('./mock-b24');
    const created = mockHandle('tasks.task.add', {
      fields: {
        TITLE: 'Релиз',
        DESCRIPTION: 'Цель',
        GROUP_ID: '20',
        RESPONSIBLE_ID: '1',
        TAGS: ['bitrixflow:release'],
        START_DATE_PLAN: '2026-12-01T00:00:00+03:00',
        END_DATE_PLAN: '2026-12-31T23:59:59+03:00',
      },
    } as any) as { task: { id: string } };
    const read = () => mockHandle('tasks.task.get', { taskId: created.task.id } as any) as any;
    expect(read()).toMatchObject({ title: 'Релиз', status: '2', tags: ['bitrixflow:release'] });
    mockHandle('tasks.task.start', { taskId: created.task.id } as any);
    expect(read().status).toBe('3');
    mockHandle('tasks.task.update', {
      taskId: created.task.id,
      fields: { TITLE: 'Релиз 2', DESCRIPTION: 'Новая цель', RESPONSIBLE_ID: '2' },
    } as any);
    expect(read()).toMatchObject({
      title: 'Релиз 2',
      description: 'Новая цель',
      responsibleId: '2',
    });
    mockHandle('tasks.task.complete', { taskId: created.task.id } as any);
    expect(read().status).toBe('5');
    mockHandle('tasks.task.renew', { taskId: created.task.id } as any);
    expect(read().status).toBe('2');

    mockHandle('tasks.task.update', {
      taskId: '1001',
      fields: { TAGS: ['project', 'release:100', 'sprint:7'] },
    } as any);
    expect((mockHandle('tasks.task.get', { taskId: '1001' } as any) as any).tags).toEqual([
      'project',
      'release:100',
      'sprint:7',
    ]);
  } finally {
    vi.unstubAllEnvs();
    vi.resetModules();
  }
});
