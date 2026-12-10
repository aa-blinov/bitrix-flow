import { beforeEach, describe, expect, it, vi } from 'vitest';

const { sprintsGet, sprintsPost, getSessionPerson, findOne } = vi.hoisted(() => ({
  sprintsGet: vi.fn(),
  sprintsPost: vi.fn(),
  getSessionPerson: vi.fn(),
  findOne: vi.fn(),
}));
vi.mock('@/app/api/sprints/route', () => ({
  GET: sprintsGet,
  POST: sprintsPost,
}));
vi.mock('@/lib/people', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/people')>()),
  getSessionPerson,
}));
vi.mock('@/lib/mongo', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/mongo')>()),
  getDb: async () => ({ collection: () => ({ findOne }) }),
}));

import { TOOLS } from './tools';

describe('MCP sprint tools', () => {
  beforeEach(() => {
    sprintsGet.mockReset();
    sprintsPost.mockReset();
    getSessionPerson.mockReset();
    findOne.mockReset();
  });

  it('отдаёт актуальные часы размеров и признак неполного бэклога', async () => {
    sprintsGet.mockResolvedValue(
      Response.json({
        scope: 'global',
        sizeHours: { XS: 3, S: 6, M: 18, L: 30 },
        sprints: [],
        backlog: [],
        backlogStats: { tasks: 0, done: 0, plannedHours: 0, doneHours: 0, unsized: 0, people: [] },
        backlogPartial: true,
      }),
    );
    const tool = TOOLS.find((item) => item.name === 'sprint_board')!;

    await expect(tool.run({}, 'cookie')).resolves.toMatchObject({
      sizeHours: { XS: 3, S: 6, M: 18, L: 30 },
      backlog: { partial: true },
    });
  });

  it('создаёт спринт через общий роут и возвращает результат', async () => {
    sprintsPost.mockResolvedValue(
      Response.json({ sprintId: '9', name: 'Неделя', status: 'planned' }),
    );
    const tool = TOOLS.find((item) => item.name === 'create_sprint')!;

    await expect(
      tool.run({ name: 'Неделя', goal: 'Цель', responsible_id: '1' }, 'cookie'),
    ).resolves.toEqual({ sprintId: '9', name: 'Неделя', status: 'planned' });
    expect(await sprintsPost.mock.calls[0][0].json()).toMatchObject({
      action: 'createSprint',
      name: 'Неделя',
      goal: 'Цель',
      responsibleId: '1',
    });
  });

  it('возвращает фактический перенос, а не задача-как-булево', async () => {
    sprintsPost.mockResolvedValue(
      Response.json({ taskId: '1', sprintId: '2', historySaved: true, moved: false }),
    );
    const tool = TOOLS.find((item) => item.name === 'move_task_to_sprint')!;

    await expect(tool.run({ task_id: '1', to: '2' }, 'cookie')).resolves.toEqual({
      task: '1',
      to: '2',
      moved: false,
      historySaved: true,
    });
  });

  it('ищет задачу в кэше только внутри портала владельца токена', async () => {
    getSessionPerson.mockResolvedValue({ memberId: 'member-1', userId: '1', user: {} });
    findOne.mockResolvedValueOnce(null).mockResolvedValueOnce({
      data: { id: '7', title: 'Задача из кэша' },
    });
    const tool = TOOLS.find((item) => item.name === 'get_task')!;

    await expect(tool.run({ id: '7' }, 'cookie')).resolves.toMatchObject({
      id: '7',
      title: 'Задача из кэша',
    });
    expect(findOne).toHaveBeenNthCalledWith(2, {
      member_id: 'member-1',
      id: { $in: ['7', 7] },
    });
  });
});
