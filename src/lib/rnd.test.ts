import { beforeEach, describe, expect, it, vi } from 'vitest';
import { RndError, assertRndFieldsUnchanged, updateRndTask } from './rnd';

const mocks = vi.hoisted(() => ({
  syncTaskMirror: vi.fn(),
  saveTaskMirror: vi.fn(),
  invalidateByPrefix: vi.fn(),
  withTaskTagLock: vi.fn(),
}));

vi.mock('./task-mirror', () => ({
  syncTaskMirror: mocks.syncTaskMirror,
  saveTaskMirror: mocks.saveTaskMirror,
}));
vi.mock('./server-cache', () => ({ invalidateByPrefix: mocks.invalidateByPrefix }));
vi.mock('./sprint-lock', () => ({ withTaskTagLock: mocks.withTaskTagLock }));
vi.mock('./mock-b24', () => ({ isMockEnabled: () => false, mockHandle: vi.fn() }));

function portal(initial: Record<string, unknown> = {}) {
  let task = {
    id: '1',
    title: 'Исследование',
    description: 'Описание',
    status: '2',
    groupId: '10',
    responsibleId: '9',
    ...initial,
  };
  const tags = new Set((initial.tags || ['discovery:rnd']) as string[]);
  const call = vi.fn(async (method: string, params: Record<string, any> = {}): Promise<any> => {
    if (method === 'tasks.task.get') return { task: { ...task, tags: [...tags] } };
    if (method === 'tasks.task.update') {
      const fields = params.fields;
      if (Array.isArray(fields.TAGS)) {
        tags.clear();
        fields.TAGS.forEach((tag: string) => tags.add(tag));
      }
      task = {
        ...task,
        ...fields,
        ...(fields.DESCRIPTION !== undefined ? { description: fields.DESCRIPTION } : {}),
        id: task.id,
      };
      return { task: { id: task.id } };
    }
    if (method === 'tasks.task.complete') {
      task = { ...task, status: '5' };
      return { task: { id: task.id } };
    }
    throw new Error(`Unexpected method ${method}`);
  });
  return { call, tags, task: () => task };
}

const brief = {
  source: 'tech' as const,
  limitHours: 16,
  initiatorId: '9',
  acceptorId: '10',
  goal: 'Проверить гипотезу',
  questions: 'Работает ли решение на русском?',
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.syncTaskMirror.mockResolvedValue(undefined);
  mocks.saveTaskMirror.mockResolvedValue(undefined);
  mocks.withTaskTagLock.mockImplementation(async (_memberId, _taskId, run) => run());
});

describe('R&D workflow', () => {
  it('starts only with a complete brief and stores scalar tags plus description sections', async () => {
    const { call, tags, task } = portal();
    const result = await updateRndTask(call, 'member-1', '1', { ...brief, state: 'active' });

    expect(result.rndState).toBe('active');
    expect(result.rndLimit).toBe(16);
    expect([...tags]).toEqual(
      expect.arrayContaining([
        'discovery:rnd',
        'rnd:state:active',
        'rnd:source:tech',
        'rnd:limit:16',
        'rnd:initiator:9',
        'rnd:acceptor:10',
      ]),
    );
    expect(task().description).toContain('[RND_GOAL]Проверить гипотезу[/RND_GOAL]');
  });

  it('rejects an incomplete brief', async () => {
    const { call } = portal();
    await expect(updateRndTask(call, 'member-1', '1', { state: 'active' })).rejects.toBeInstanceOf(
      RndError,
    );
  });

  it('requires a report for review and completion', async () => {
    const { call } = portal();
    await expect(
      updateRndTask(call, 'member-1', '1', { ...brief, state: 'active' }),
    ).resolves.toBeTruthy();
    await expect(updateRndTask(call, 'member-1', '1', { state: 'review' })).rejects.toMatchObject({
      portalCode: 'RND_REPORT_REQUIRED',
    });
    await expect(
      updateRndTask(call, 'member-1', '1', { state: 'review', report: 'Короткий отчёт' }),
    ).resolves.toMatchObject({ rndState: 'review' });
  });

  it('moves a positive result to Requirements', async () => {
    const { call, tags } = portal();
    await updateRndTask(call, 'member-1', '1', {
      ...brief,
      state: 'done',
      report: 'Гипотеза подтверждена',
      decision: 'requirements',
    });
    expect([...tags]).toEqual(
      expect.arrayContaining(['discovery:requirements', 'rnd:decision:requirements']),
    );
  });

  it('moves a DoR-ready result straight to Delivery', async () => {
    const { call, tags } = portal({
      tags: [
        'discovery:rnd',
        'P1',
        'Фича',
        'M',
        'dor:acceptance',
        'dor:dependencies',
        'dor:blockers',
        'flow:blocked',
      ],
    });
    const result = await updateRndTask(call, 'member-1', '1', {
      ...brief,
      state: 'done',
      report: 'Готово к реализации',
      decision: 'delivery',
    });
    expect(result.transitioned).toBe(true);
    expect([...tags]).toContain('flow:delivery');
    expect([...tags]).toContain('flow:blocked');
    expect([...tags]).toEqual(
      expect.arrayContaining(['dor:acceptance', 'dor:dependencies', 'dor:blockers']),
    );
    expect([...tags].some((tag) => tag.startsWith('discovery:'))).toBe(false);
  });

  it('requires the done state before applying a decision', async () => {
    const { call } = portal();
    await expect(
      updateRndTask(call, 'member-1', '1', { decision: 'closed' }),
    ).rejects.toMatchObject({ portalCode: 'RND_STATE_CONFLICT' });
  });

  it('clears the decision tag when research leaves done', async () => {
    const { call, tags } = portal();
    await updateRndTask(call, 'member-1', '1', {
      ...brief,
      state: 'done',
      report: 'Гипотеза не подтверждена',
      decision: 'closed',
    });
    const result = await updateRndTask(call, 'member-1', '1', { state: 'active' });
    expect(result.rndDecision).toBeNull();
    expect([...tags]).not.toContain('rnd:decision:closed');
  });

  it('blocks generic status, estimate and description edits', async () => {
    const { call } = portal({ tags: ['discovery:rnd', 'discovery:ready', 'rnd:state:active'] });
    await expect(assertRndFieldsUnchanged(call, '1', { status: true })).rejects.toMatchObject({
      portalCode: 'RND_STATUS_READONLY',
    });
    await expect(assertRndFieldsUnchanged(call, '1', { estimate: true })).rejects.toMatchObject({
      portalCode: 'RND_ESTIMATE_READONLY',
    });
    await expect(assertRndFieldsUnchanged(call, '1', { description: true })).rejects.toMatchObject({
      portalCode: 'RND_DESCRIPTION_READONLY',
    });
  });

  it('closes the task for a negative result', async () => {
    const { call, task } = portal();
    const result = await updateRndTask(call, 'member-1', '1', {
      ...brief,
      state: 'done',
      report: 'Гипотеза не подтверждена',
      decision: 'closed',
    });
    expect(result.completed).toBe(true);
    expect(task().status).toBe('5');
  });
});
