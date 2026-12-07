import { beforeEach, describe, expect, it, vi } from 'vitest';

const { sprintsGet, sprintsPost } = vi.hoisted(() => ({
  sprintsGet: vi.fn(),
  sprintsPost: vi.fn(),
}));
vi.mock('@/app/api/sprints/route', () => ({
  GET: sprintsGet,
  POST: sprintsPost,
}));

import { TOOLS } from './tools';

describe('MCP sprint tools', () => {
  beforeEach(() => {
    sprintsGet.mockReset();
    sprintsPost.mockReset();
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
});
