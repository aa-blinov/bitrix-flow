import { beforeEach, describe, expect, it, vi } from 'vitest';
import { assertTaskCanComplete, updateTaskWorkflow, WorkflowError } from './task-workflow';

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

function portal(initialTags: string[] = [], status = '2') {
  let task = { id: '1', title: 'Задача', description: '', status, groupId: '10' };
  const tags = new Set(initialTags);
  const comments: string[] = [];
  const call = vi.fn(async (method: string, params: Record<string, any> = {}): Promise<any> => {
    if (method === 'tasks.task.get') return { task: { ...task, tags: [...tags] } };
    if (method === 'tasks.task.update') {
      const fields = params.fields;
      if (Array.isArray(fields.TAGS)) {
        tags.clear();
        fields.TAGS.forEach((tag: string) => tags.add(tag));
      }
      task = { ...task, ...fields, id: task.id };
      return { task: { id: task.id } };
    }
    if (method === 'tasks.task.complete') {
      task = { ...task, status: '5' };
      return { task: { id: task.id } };
    }
    if (method === 'tasks.task.chat.message.send') {
      comments.push(params.fields?.text ?? params.text);
      return { result: true };
    }
    throw new Error(`Unexpected method ${method}`);
  });
  return { call, tags, comments, task: () => task };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.syncTaskMirror.mockResolvedValue(undefined);
  mocks.saveTaskMirror.mockResolvedValue(undefined);
  mocks.withTaskTagLock.mockImplementation(async (_memberId, _taskId, run) => run());
});

describe('task workflow', () => {
  it('stores draft and blocker flags without losing ordinary tags', async () => {
    const { call, tags } = portal(['project']);
    await updateTaskWorkflow(call, 'member-1', '1', { draft: true, blocked: true });
    expect([...tags]).toEqual(expect.arrayContaining(['project', 'flow:draft', 'flow:blocked']));
  });

  it('adds Delivery when DoD is enabled and requires checks before completion', async () => {
    const { call, tags } = portal(['project']);
    await updateTaskWorkflow(call, 'member-1', '1', { dod: { tested: true } });
    expect([...tags]).toEqual(expect.arrayContaining(['flow:delivery', 'dod:tested']));
    await expect(assertTaskCanComplete(call, '1')).rejects.toMatchObject({
      portalCode: 'DOD_INCOMPLETE',
    });
    await updateTaskWorkflow(call, 'member-1', '1', { dod: { accepted: true } });
    await expect(assertTaskCanComplete(call, '1')).resolves.toBeUndefined();
  });

  it('blocks normal completion of drafts and blocked tasks', async () => {
    const draft = portal(['flow:draft']);
    await expect(assertTaskCanComplete(draft.call, '1')).rejects.toMatchObject({
      portalCode: 'DRAFT_CANNOT_COMPLETE',
    });
    const blocked = portal(['flow:blocked']);
    await expect(assertTaskCanComplete(blocked.call, '1')).rejects.toMatchObject({
      portalCode: 'BLOCKED_CANNOT_COMPLETE',
    });
  });

  it('closes an organizational Discovery task and leaves a comment', async () => {
    const { call, tags, comments, task } = portal(['discovery:initiative', 'project']);
    const result = await updateTaskWorkflow(call, 'member-1', '1', { closeOrganizational: true });
    expect(result.completed).toBe(true);
    expect(task().status).toBe('5');
    expect([...tags]).toContain('flow:organizational');
    expect(comments).toEqual(['Закрыто организационно']);
  });

  it('enforces DoD for legacy Delivery tasks without a workflow tag', async () => {
    const { call } = portal(['project']);
    await expect(assertTaskCanComplete(call, '1')).rejects.toMatchObject({
      portalCode: 'DOD_INCOMPLETE',
    });
  });

  it('rejects workflow changes for R&D and service tasks', async () => {
    const rnd = portal(['discovery:rnd', 'rnd:state:active']);
    await expect(
      updateTaskWorkflow(rnd.call, 'member-1', '1', { draft: true }),
    ).rejects.toMatchObject({
      portalCode: 'RND_WORKFLOW_READONLY',
    });
    const conflict = portal(['discovery:rnd', 'discovery:ready', 'rnd:state:active']);
    await expect(
      updateTaskWorkflow(conflict.call, 'member-1', '1', { closeOrganizational: true }),
    ).rejects.toMatchObject({ portalCode: 'RND_WORKFLOW_READONLY' });
    const { call } = portal(['bitrixflow:sprint']);
    await expect(updateTaskWorkflow(call, 'member-1', '1', { draft: true })).rejects.toBeInstanceOf(
      WorkflowError,
    );
  });
});
