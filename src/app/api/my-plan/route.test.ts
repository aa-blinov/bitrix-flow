import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ call: vi.fn() }));

vi.mock('@/lib/messenger-api', () => ({
  // Имитация продового createPersonCall: bx24OAuth возвращает body.result портала,
  // без лишней обёртки { result: ... } снаружи.
  withMessenger: async (
    _req: unknown,
    run: (call: unknown, memberId: string, userId: string) => unknown,
  ) => run(mocks.call, 'member-1', '9'),
}));
vi.mock('@/lib/server-cache', () => ({
  serverCache: (_key: string, fn: () => unknown) => fn(),
}));

import { GET } from './route';

describe('GET /api/my-plan в боевом формате портала', () => {
  beforeEach(() => {
    mocks.call.mockReset();
    mocks.call.mockImplementation(async (method: string, params: any) => {
      if (method === 'task.stages.get') {
        return [
          { ID: '31', TITLE: 'Не спланированы', SORT: '100', COLOR: '00C4FB' },
          { ID: '33', TITLE: 'Сделаю на неделе', SORT: '200', COLOR: '47D1E2' },
        ];
      }
      if (method === 'batch') {
        const keys = Object.keys(params?.cmd || {});
        // Портал внутри batch result возвращает словарь по ключам команд.
        const out: Record<string, unknown> = {};
        for (const key of keys) {
          out[key] =
            key === 's31'
              ? [{ id: '101', title: 'Первая задача плана', deadline: '', groupId: '35', tags: [] }]
              : key === 's33'
                ? [{ id: '102', title: 'На этой неделе', deadline: '', groupId: '35', tags: [] }]
                : [];
        }
        return out;
      }
      if (method === 'tasks.task.list') return [];
      return [];
    });
  });

  it('раскладывает первую страницу batch по колонкам, когда batch вернул словарь без внешнего result', async () => {
    const res = await GET(new NextRequest('http://localhost/api/my-plan'));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.stages).toHaveLength(2);
    expect(body.stages[0].tasks.map((t: any) => t.id)).toEqual(['101']);
    expect(body.stages[0].tasks[0].title).toBe('Первая задача плана');
    expect(body.stages[1].tasks.map((t: any) => t.id)).toEqual(['102']);
  });

  it('понимает и обёрнутый ответ мока ({result: {s31}})', async () => {
    mocks.call.mockImplementation(async (method: string, params: any) => {
      if (method === 'task.stages.get')
        return [{ ID: '31', TITLE: 'Не спланированы', SORT: '100', COLOR: '00C4FB' }];
      if (method === 'batch') {
        return {
          result: { s31: { tasks: [{ id: '201', title: 'Из мока', groupId: '1' }], total: 1 } },
        };
      }
      return [];
    });
    const res = await GET(new NextRequest('http://localhost/api/my-plan'));
    const body = await res.json();
    expect(body.stages[0].tasks.map((t: any) => t.id)).toEqual(['201']);
  });
});
