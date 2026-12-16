import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { assertRndFieldsUnchanged, createRndTask, updateRndTask } from './rnd';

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
    if (method === 'task.commentitem.add') return 1;
    if (method === 'tasks.task.complete') {
      task = { ...task, status: '5' };
      return { task: { id: task.id } };
    }
    throw new Error(`Unexpected method ${method}`);
  });
  return { call, tags, task: () => task };
}

const brief = {
  source: 'product' as const,
  why: 'Клиенты просят работу в браузере',
  decide: 'Работает в контуре — делаем для обоих продуктов',
  constraints: 'Закрытый контур, модели банка',
};

const design = {
  kind: 'check' as const,
  question: 'Проходит ли агент сценарий в закрытом контуре?',
  questionType: 'feasibility' as const,
  known: 'Есть два фреймворка',
  hypotheses: 'Агент проходит 8 из 10 прогонов',
  successThreshold: '80% прогонов',
  stopThreshold: 'меньше 50%',
  checkpoint: 'Браузер поднимается без интернета',
  limitHours: 16,
  deliverables: ['report' as const],
};

const result = {
  answer: 'Да',
  confidence: 'high' as const,
  hypothesesResult: 'Подтверждена: 9 из 10',
  recommendation: 'closed' as const,
  materials: 'https://example.com/report',
  risks: 'Не проверяли на Windows',
};

// Задача, прошедшая постановку, дизайн и подтверждение инициатором (id 9).
async function researching(initial: Record<string, unknown> = {}) {
  const env = portal({ createdBy: '9', ...initial });
  await updateRndTask(env.call, 'member-1', '1', { ...brief, ...design, state: 'confirm' });
  await updateRndTask(env.call, 'member-1', '1', { confirm: true }, '9');
  await updateRndTask(env.call, 'member-1', '1', { state: 'active' }, '35');
  return env;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('RND_LEAD_USER_ID', '35');
  mocks.syncTaskMirror.mockResolvedValue(undefined);
  mocks.saveTaskMirror.mockResolvedValue(undefined);
  mocks.withTaskTagLock.mockImplementation(async (_memberId, _taskId, run) => run());
});

afterEach(() => vi.unstubAllEnvs());

describe('R&D workflow', () => {
  it('leaves the queue only with a complete brief and stores readable sections', async () => {
    const { call, tags, task } = portal({ createdBy: '9' });
    await expect(updateRndTask(call, 'member-1', '1', { state: 'design' })).rejects.toMatchObject({
      portalCode: 'RND_FIELDS_REQUIRED',
    });

    const updated = await updateRndTask(call, 'member-1', '1', { ...brief, state: 'design' });
    expect(updated.rndState).toBe('design');
    expect([...tags]).toEqual(
      expect.arrayContaining([
        'discovery:rnd',
        'rnd:state:design',
        'rnd:source:product',
        'rnd:initiator:9',
        'rnd:acceptor:35',
      ]),
    );
    expect(task().description).toContain('[B]Зачем[/B]');
    expect(task().description).toContain('[RND_WHY]Клиенты просят работу в браузере[/RND_WHY]');
  });

  it('makes the R&D lead initiator and acceptor of a technology task', async () => {
    const { call, tags } = portal({ createdBy: '9' });
    await updateRndTask(call, 'member-1', '1', { ...brief, source: 'tech', initiatorId: '9' });
    expect([...tags]).toEqual(expect.arrayContaining(['rnd:initiator:35', 'rnd:acceptor:35']));
    expect([...tags]).not.toContain('rnd:initiator:9');
  });

  it('starts research only after the initiator confirmed the design', async () => {
    const { call, tags } = portal({ createdBy: '9' });
    await updateRndTask(call, 'member-1', '1', { ...brief, ...design, state: 'confirm' });
    await expect(
      updateRndTask(call, 'member-1', '1', { state: 'active' }, '35'),
    ).rejects.toMatchObject({ portalCode: 'RND_FIELDS_REQUIRED' });
    await expect(
      updateRndTask(call, 'member-1', '1', { confirm: true }, '35'),
    ).rejects.toMatchObject({ portalCode: 'RND_CONFIRM_FORBIDDEN' });

    await updateRndTask(call, 'member-1', '1', { confirm: true }, '9');
    expect([...tags]).toContain('rnd:confirmed');
    expect(call).toHaveBeenCalledWith(
      'task.commentitem.add',
      expect.objectContaining({
        TASKID: 1,
        FIELDS: { POST_MESSAGE: expect.stringContaining('80% прогонов') },
      }),
      true,
    );
    await expect(
      updateRndTask(call, 'member-1', '1', { state: 'active' }, '35'),
    ).resolves.toMatchObject({ rndState: 'active' });
  });

  it('drops the confirmation when the design returns or the question changes', async () => {
    const { call, tags } = portal({ createdBy: '9' });
    await updateRndTask(call, 'member-1', '1', { ...brief, ...design, state: 'confirm' });
    await updateRndTask(call, 'member-1', '1', { confirm: true }, '9');
    await updateRndTask(call, 'member-1', '1', { question: 'Другой вопрос?' });
    expect([...tags]).not.toContain('rnd:confirmed');

    await updateRndTask(call, 'member-1', '1', { confirm: true }, '9');
    await updateRndTask(call, 'member-1', '1', { state: 'design' });
    expect([...tags]).not.toContain('rnd:confirmed');
  });

  it('does not let a request appoint its own author to confirm or decide', async () => {
    const { call, tags } = portal({ createdBy: '9' });
    await updateRndTask(call, 'member-1', '1', { ...brief, ...design, state: 'confirm' });
    await expect(
      updateRndTask(call, 'member-1', '1', { initiatorId: '50', confirm: true }, '50'),
    ).rejects.toMatchObject({ portalCode: 'RND_ROLE_FORBIDDEN' });
    await expect(
      updateRndTask(call, 'member-1', '1', { initiatorId: '50' }, '50'),
    ).rejects.toMatchObject({ portalCode: 'RND_ROLE_FORBIDDEN' });
    expect([...tags]).toContain('rnd:initiator:9');
    expect([...tags]).not.toContain('rnd:confirmed');
    // Неизменённые роли из формы не требуют прав: их шлёт каждое сохранение карточки.
    await expect(
      updateRndTask(call, 'member-1', '1', { initiatorId: '9', acceptorId: '35' }, '50'),
    ).resolves.toBeTruthy();
    // Лид R&D может переназначить инициатора.
    await updateRndTask(call, 'member-1', '1', { initiatorId: '50' }, '35');
    expect([...tags]).toContain('rnd:initiator:50');
  });

  it('lets a researcher save a task that has no role tags yet', async () => {
    const { call, tags } = portal({ createdBy: '9' });
    // Карточка шлёт пустые роли, пока тегов нет: это не смена роли.
    await expect(
      updateRndTask(call, 'member-1', '1', { ...brief, initiatorId: null, acceptorId: null }, '50'),
    ).resolves.toBeTruthy();
    expect([...tags]).toContain('rnd:initiator:9');
    expect([...tags]).toContain('rnd:acceptor:35');
  });

  it('drops the confirmation when the question changes on the way to research', async () => {
    const { call, tags } = portal({ createdBy: '9' });
    await updateRndTask(call, 'member-1', '1', { ...brief, ...design, state: 'confirm' });
    await updateRndTask(call, 'member-1', '1', { confirm: true }, '9');
    expect([...tags]).toContain('rnd:confirmed');
    await expect(
      updateRndTask(call, 'member-1', '1', { state: 'active', question: 'Другой вопрос?' }, '35'),
    ).rejects.toMatchObject({ portalCode: 'RND_FIELDS_REQUIRED' });
    expect([...tags]).toContain('rnd:confirmed');
  });

  it('keeps the confirmation when the question is corrected during research', async () => {
    const { call, tags } = await researching();
    await expect(
      updateRndTask(call, 'member-1', '1', { question: 'Исправленный вопрос?' }, '35'),
    ).resolves.toMatchObject({ rndState: 'active' });
    expect([...tags]).toContain('rnd:confirmed');
  });

  it('gives the initiator role back to the creator when a task leaves Technology', async () => {
    const { call, tags } = portal({ createdBy: '9' });
    await updateRndTask(call, 'member-1', '1', { ...brief, source: 'tech' });
    expect([...tags]).toContain('rnd:initiator:35');
    await updateRndTask(call, 'member-1', '1', { source: 'market', initiatorId: '35' }, '9');
    expect([...tags]).toContain('rnd:initiator:9');
    expect([...tags]).toContain('rnd:acceptor:35');
    // Явно выбранный инициатор при смене источника не затирается.
    await updateRndTask(call, 'member-1', '1', { source: 'tech' }, '35');
    await updateRndTask(call, 'member-1', '1', { source: 'product', initiatorId: '50' }, '35');
    expect([...tags]).toContain('rnd:initiator:50');
  });

  it('saves the confirmation before writing the comment', async () => {
    const { call, tags } = portal({ createdBy: '9' });
    await updateRndTask(call, 'member-1', '1', { ...brief, ...design, state: 'confirm' });
    const order: string[] = [];
    const base = call.getMockImplementation()!;
    call.mockImplementation(async (method: string, params?: Record<string, any>) => {
      order.push(method);
      if (method === 'task.commentitem.add') throw new Error('portal down');
      return base(method, params);
    });
    const confirmed = await updateRndTask(call, 'member-1', '1', { confirm: true }, '9');
    expect(order.indexOf('tasks.task.update')).toBeLessThan(order.indexOf('task.commentitem.add'));
    expect([...tags]).toContain('rnd:confirmed');
    expect(confirmed.commentSaved).toBe(false);
  });

  it('lets a technology task skip the confirmation', async () => {
    const { call } = portal({ createdBy: '9' });
    await expect(
      updateRndTask(call, 'member-1', '1', {
        ...brief,
        ...design,
        source: 'tech',
        state: 'active',
      }),
    ).resolves.toMatchObject({ rndState: 'active' });
  });

  it('requires the result for acceptance', async () => {
    const { call } = await researching();
    await expect(updateRndTask(call, 'member-1', '1', { state: 'review' })).rejects.toMatchObject({
      portalCode: 'RND_FIELDS_REQUIRED',
      message: expect.stringContaining('Ответ'),
    });
    await expect(
      updateRndTask(call, 'member-1', '1', { ...result, state: 'review' }),
    ).resolves.toMatchObject({ rndState: 'review' });
  });

  it('lets only the initiator apply the decision', async () => {
    const { call, task } = await researching();
    await updateRndTask(call, 'member-1', '1', { ...result, state: 'review' });
    await expect(
      updateRndTask(call, 'member-1', '1', { state: 'done', decision: 'closed' }, '35'),
    ).rejects.toMatchObject({ portalCode: 'RND_INITIATOR_MISMATCH' });
    await expect(
      updateRndTask(call, 'member-1', '1', { state: 'done' }, '9'),
    ).rejects.toMatchObject({ portalCode: 'RND_FIELDS_REQUIRED' });

    const closed = await updateRndTask(
      call,
      'member-1',
      '1',
      { state: 'done', decision: 'closed' },
      '9',
    );
    expect(closed.completed).toBe(true);
    expect(task().status).toBe('5');
  });

  it('moves a positive result to Requirements', async () => {
    const { call, tags } = await researching();
    await updateRndTask(call, 'member-1', '1', {
      ...result,
      recommendation: 'requirements',
      estimate: 'Две недели',
      state: 'review',
    });
    await updateRndTask(call, 'member-1', '1', { state: 'done', decision: 'requirements' }, '9');
    expect([...tags]).toEqual(
      expect.arrayContaining(['discovery:requirements', 'rnd:decision:requirements']),
    );
  });

  it('moves a DoR-ready result straight to Delivery', async () => {
    const { call, tags } = await researching({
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
    await updateRndTask(call, 'member-1', '1', {
      ...result,
      recommendation: 'delivery',
      estimate: 'Неделя',
      state: 'review',
    });
    const done = await updateRndTask(
      call,
      'member-1',
      '1',
      { state: 'done', decision: 'delivery' },
      '9',
    );
    expect(done.transitioned).toBe(true);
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
    const { call, tags } = await researching();
    await updateRndTask(call, 'member-1', '1', { ...result, state: 'review' });
    await updateRndTask(call, 'member-1', '1', { state: 'done', decision: 'initiative' }, '9');
    const back = await updateRndTask(call, 'member-1', '1', { state: 'active' });
    expect(back.rndDecision).toBeNull();
    expect([...tags]).not.toContain('rnd:decision:initiative');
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
});

describe('R&D task creation', () => {
  function creator() {
    const added: Record<string, any>[] = [];
    const call = vi.fn(async (method: string, params: Record<string, any> = {}): Promise<any> => {
      if (method === 'tasks.task.add') {
        added.push(params.fields);
        return { task: { id: '77' } };
      }
      throw new Error(`Unexpected method ${method}`);
    });
    return { call, added };
  }

  it('creates a queued task with the brief, roles and the R&D lead as assignee', async () => {
    const { call, added } = creator();
    const created = await createRndTask(call, 'member-1', '9', {
      title: 'Дать агенту работать в браузере',
      projectId: '10',
      deadline: '2027-01-20',
      ...brief,
      context: 'https://example.com/prev',
    });
    expect(created.taskId).toBe('77');
    expect(added[0]).toMatchObject({
      TITLE: 'Дать агенту работать в браузере',
      GROUP_ID: 10,
      RESPONSIBLE_ID: 35,
      DEADLINE: '2027-01-20',
    });
    expect(added[0].TAGS).toEqual(
      expect.arrayContaining([
        'discovery:rnd',
        'rnd:state:queue',
        'rnd:source:product',
        'rnd:initiator:9',
        'rnd:acceptor:35',
      ]),
    );
    expect(added[0].DESCRIPTION).toContain('[RND_CONTEXT]https://example.com/prev[/RND_CONTEXT]');
    expect(mocks.syncTaskMirror).toHaveBeenCalledWith('member-1', '77', 'ONTASKADD');
  });

  it('refuses a brief without the decision the answer drives', async () => {
    const { call } = creator();
    await expect(
      createRndTask(call, 'member-1', '9', {
        title: 'Хотелка',
        projectId: '10',
        ...brief,
        decide: ' ',
      }),
    ).rejects.toMatchObject({ portalCode: 'RND_FIELDS_REQUIRED' });
    expect(call).not.toHaveBeenCalled();
  });
});
