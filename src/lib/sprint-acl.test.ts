import { beforeEach, describe, expect, it, vi } from 'vitest';
import { accessibleSprintTaskIds } from './sprint-acl';
import { SprintError, type Call } from './sprints';

const { cacheGet, cacheSet } = vi.hoisted(() => ({
  cacheGet: vi.fn(),
  cacheSet: vi.fn(),
}));

vi.mock('./mongo', () => ({
  cacheGet,
  cacheSet,
  getDb: vi.fn(),
}));

const portalCall = () => vi.fn() as unknown as Call & ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.clearAllMocks();
  cacheGet.mockResolvedValue(null);
  cacheSet.mockResolvedValue(undefined);
});

describe('accessibleSprintTaskIds', () => {
  it('на попадании в кэш не вызывает портал', async () => {
    cacheGet.mockResolvedValue(['1', '2']);
    const call = portalCall();

    await expect(accessibleSprintTaskIds(call, 'member', 'user')).resolves.toEqual(
      new Set(['1', '2']),
    );

    expect(cacheGet).toHaveBeenCalledWith('sprint-acl:member:user');
    expect(call).not.toHaveBeenCalled();
    expect(cacheSet).not.toHaveBeenCalled();
  });

  it('на промахе кэша пагинирует задачи и кэширует все ID', async () => {
    const firstPage = Array.from({ length: 50 }, (_, index) => ({ id: String(index + 1) }));
    const call = portalCall().mockImplementation(
      async (_method: string, params: { start: number }) => {
        if (params.start === 0) return { tasks: firstPage, next: 50 };
        if (params.start === 50) return { tasks: [{ ID: '51' }] };
        return { tasks: [] };
      },
    );

    const ids = await accessibleSprintTaskIds(call, 'member', 'user');

    expect(ids).toEqual(new Set([...firstPage.map((task) => task.id), '51']));
    expect(call).toHaveBeenCalledWith('tasks.task.list', { select: ['ID'], start: 0 }, false, true);
    expect(call).toHaveBeenCalledWith(
      'tasks.task.list',
      { select: ['ID'], start: 50 },
      false,
      true,
    );
    expect(cacheSet).toHaveBeenCalledWith(
      'sprint-acl:member:user',
      [...firstPage.map((task) => task.id), '51'],
      600,
    );
  });

  it('параллельные запросы одного человека делят один расчёт', async () => {
    let release: (value: unknown) => void = () => {};
    const gate = new Promise<unknown>((resolve) => (release = resolve));
    const call = portalCall().mockImplementation(async () => {
      await gate;
      return { tasks: [{ id: '1' }] };
    });

    const first = accessibleSprintTaskIds(call, 'member', 'user');
    const second = accessibleSprintTaskIds(call, 'member', 'user');
    release(null);

    await expect(first).resolves.toEqual(new Set(['1']));
    await expect(second).resolves.toEqual(new Set(['1']));
    expect(call).toHaveBeenCalledTimes(1);
  });

  it('при ошибке портала отклоняет запрос и не кэширует частичный результат', async () => {
    const call = portalCall().mockRejectedValue(new Error('portal unavailable'));

    const result = accessibleSprintTaskIds(call, 'member', 'user');

    await expect(result).rejects.toBeInstanceOf(SprintError);
    await expect(result).rejects.toMatchObject({
      portalCode: 'SPRINT_ACL_FAILED',
      message: 'Не удалось проверить доступ к задачам',
      status: 502,
    });
    expect(cacheSet).not.toHaveBeenCalled();
  });

  it('не делит кэш между пользователями', async () => {
    const values = new Map<string, string[]>();
    cacheGet.mockImplementation(async (key: string) => values.get(key) ?? null);
    cacheSet.mockImplementation(async (key: string, ids: string[]) => {
      values.set(key, ids);
    });
    const firstUserCall = portalCall().mockResolvedValue({ tasks: [{ id: '1' }] });
    const secondUserCall = portalCall().mockResolvedValue({ tasks: [{ id: '2' }] });

    await expect(accessibleSprintTaskIds(firstUserCall, 'member', 'first')).resolves.toEqual(
      new Set(['1']),
    );
    await expect(accessibleSprintTaskIds(firstUserCall, 'member', 'first')).resolves.toEqual(
      new Set(['1']),
    );
    await expect(accessibleSprintTaskIds(secondUserCall, 'member', 'second')).resolves.toEqual(
      new Set(['2']),
    );

    expect(firstUserCall).toHaveBeenCalledTimes(1);
    expect(secondUserCall).toHaveBeenCalledTimes(1);
    expect(cacheGet).toHaveBeenCalledWith('sprint-acl:member:first');
    expect(cacheGet).toHaveBeenCalledWith('sprint-acl:member:second');
    expect(cacheSet).toHaveBeenCalledWith('sprint-acl:member:first', ['1'], 600);
    expect(cacheSet).toHaveBeenCalledWith('sprint-acl:member:second', ['2'], 600);
  });
});
