import { expect, it, vi } from 'vitest';

const mirror = { updateOne: vi.fn() };
const locks = {
  insertOne: vi.fn(async () => ({ acknowledged: true })),
  findOneAndUpdate: vi.fn(async () => null),
  deleteOne: vi.fn(async () => ({ acknowledged: true })),
};
vi.mock('@/lib/mongo', () => ({
  getDb: async () => ({ collection: (name: string) => (name === 'sprint_locks' ? locks : mirror) }),
}));
vi.mock('@/lib/mock-b24', () => ({ isMockEnabled: () => false }));
// bx24OAuth отдаёт data.result: у батча это { result, result_error } без внешней обёртки.
const bx24OAuth = vi.fn(
  async (_m: string, _method: string, params: { cmd: Record<string, string> }) => {
    const keys = Object.keys(params.cmd);
    if (keys[0] === 'g0')
      return {
        result: { g0: { task: { tags: { 7: { id: 7, title: 'P2' } } } } },
        result_error: [],
      };
    return { result: {}, result_error: { u1: { error: '100' } } };
  },
);
vi.mock('@/lib/oauth-client', () => ({ bx24OAuth }));

it('батч пишет теги массивом, сохраняет свежие теги задачи и видит ошибки команд', async () => {
  const { applyClassTags } = await import('./project-class-tags');
  const change = (taskId: string) => ({ taskId, title: '', from: [], to: [] });
  const result = await applyClassTags('m', [change('5'), change('6')], 'internal', null);
  const update = bx24OAuth.mock.calls[1][2].cmd;
  expect(decodeURIComponent(update.u0)).toBe(
    'tasks.task.update?taskId=5&fields[TAGS][0]=P2&fields[TAGS][1]=часы-внутреннее',
  );
  expect(result).toEqual({ done: 1, failed: ['6'] });
});
