import { describe, expect, it, vi } from 'vitest';
import { accessibleSprintTaskIds } from './sprint-acl';
import { SprintError, type Call } from './sprints';

const portalCall = () => vi.fn() as unknown as Call & ReturnType<typeof vi.fn>;

// Кэш модуля живёт между тестами, поэтому у каждого сценария свои
// member/user/candidates: ключи не пересекаются и не тащат чужих результатов.
describe('accessibleSprintTaskIds', () => {
  it('без кандидатов портал не вызывает и возвращает пустой набор', async () => {
    const call = portalCall();

    await expect(accessibleSprintTaskIds(call, 'm-empty', 'u-empty', [])).resolves.toEqual(
      new Set(),
    );
    await expect(accessibleSprintTaskIds(call, 'm-empty', 'u-empty')).resolves.toEqual(new Set());
    expect(call).not.toHaveBeenCalled();
  });

  it('спрашивает портал только по кандидатам фильтром по id', async () => {
    const call = portalCall().mockResolvedValue({ tasks: [{ id: '2' }, { id: '1' }] });

    await expect(
      accessibleSprintTaskIds(call, 'm-basic', 'u-basic', ['1', '2', '3']),
    ).resolves.toEqual(new Set(['1', '2']));

    expect(call).toHaveBeenCalledTimes(1);
    expect(call).toHaveBeenCalledWith(
      'tasks.task.list',
      { select: ['ID'], filter: { ID: ['1', '2', '3'] } },
      false,
      true,
    );
  });

  it('режет чанки по 50 id', async () => {
    const candidates = Array.from({ length: 51 }, (_, i) => String(i + 1));
    const call = portalCall().mockImplementation(
      async (_method: string, params: { filter: { ID: string[] } }) => ({
        tasks: params.filter.ID.map((id) => ({ id })),
      }),
    );

    const ids = await accessibleSprintTaskIds(call, 'm-chunks', 'u-chunks', candidates);

    expect(ids.size).toBe(51);
    expect(call).toHaveBeenCalledTimes(2);
    const sizes = call.mock.calls.map(
      ([, params]) => (params as { filter: { ID: string[] } }).filter.ID.length,
    );
    expect(sizes).toEqual([50, 1]);
  });

  it('не показывает id вне кандидатов, даже если портал их отдал', async () => {
    const call = portalCall().mockResolvedValue({ tasks: [{ id: '1' }, { id: '777' }] });

    await expect(accessibleSprintTaskIds(call, 'm-extra', 'u-extra', ['1', '2'])).resolves.toEqual(
      new Set(['1']),
    );
  });

  it('повторный вызов с теми же кандидатами берёт кэш и не ходит в портал', async () => {
    const call = portalCall().mockResolvedValue({ tasks: [{ id: '5' }] });

    await accessibleSprintTaskIds(call, 'm-cache', 'u-cache', ['5', '6']);
    await expect(
      accessibleSprintTaskIds(call, 'm-cache', 'u-cache', ['6', '5', '5']),
    ).resolves.toEqual(new Set(['5']));

    expect(call).toHaveBeenCalledTimes(1);
  });

  it('новый набор кандидатов не пользуется чужим кэшем', async () => {
    const call = portalCall().mockImplementation(
      async (_method: string, params: { filter: { ID: string[] } }) => ({
        tasks: params.filter.ID.map((id) => ({ id })),
      }),
    );

    await accessibleSprintTaskIds(call, 'm-change', 'u-change', ['10']);
    await expect(
      accessibleSprintTaskIds(call, 'm-change', 'u-change', ['10', '11']),
    ).resolves.toEqual(new Set(['10', '11']));

    expect(call).toHaveBeenCalledTimes(2);
  });

  it('параллельные запросы одного человека делят один расчёт', async () => {
    let release: (value: unknown) => void = () => {};
    const gate = new Promise<unknown>((resolve) => (release = resolve));
    const call = portalCall().mockImplementation(async () => {
      await gate;
      return { tasks: [{ id: '7' }] };
    });

    const first = accessibleSprintTaskIds(call, 'm-par', 'u-par', ['7', '8']);
    const second = accessibleSprintTaskIds(call, 'm-par', 'u-par', ['7', '8']);
    release(null);

    await expect(first).resolves.toEqual(new Set(['7']));
    await expect(second).resolves.toEqual(new Set(['7']));
    expect(call).toHaveBeenCalledTimes(1);
  });

  it('при ошибке портала отклоняет запрос и не кэширует частичный результат', async () => {
    const call = portalCall().mockRejectedValueOnce(new Error('portal unavailable'));
    const failing = accessibleSprintTaskIds(call, 'm-err', 'u-err', ['21']);

    await expect(failing).rejects.toBeInstanceOf(SprintError);
    await expect(failing).rejects.toMatchObject({
      portalCode: 'SPRINT_ACL_FAILED',
      message: 'Не удалось проверить доступ к задачам',
      status: 502,
    });

    call.mockResolvedValue({ tasks: [{ id: '21' }] });
    await expect(accessibleSprintTaskIds(call, 'm-err', 'u-err', ['21'])).resolves.toEqual(
      new Set(['21']),
    );
    expect(call).toHaveBeenCalledTimes(2);
  });

  it('не делит кэш между пользователями', async () => {
    const firstCall = portalCall().mockResolvedValue({ tasks: [{ id: '31' }] });
    const secondCall = portalCall().mockResolvedValue({ tasks: [{ id: '32' }] });

    await expect(
      accessibleSprintTaskIds(firstCall, 'm-users', 'first', ['31', '32']),
    ).resolves.toEqual(new Set(['31']));
    await expect(
      accessibleSprintTaskIds(secondCall, 'm-users', 'second', ['31', '32']),
    ).resolves.toEqual(new Set(['32']));

    expect(firstCall).toHaveBeenCalledTimes(1);
    expect(secondCall).toHaveBeenCalledTimes(1);
  });
});
