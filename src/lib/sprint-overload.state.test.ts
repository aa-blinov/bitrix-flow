import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SprintMirrorRow } from './sprints';

let rows: SprintMirrorRow[] = [];
const bx24OAuth = vi.fn(async () => ({}));
vi.mock('./sprints', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./sprints')>()),
  sprintMirrorRows: async () => rows,
}));
vi.mock('./oauth-client', () => ({
  bx24OAuth: (...args: unknown[]) => bx24OAuth(...(args as [])),
}));
vi.mock('./mongo', () => ({ getDb: async () => fakeDb() }));
// Часы размеров в этом тесте не про перегруз: берём значения по умолчанию.
vi.mock('./size-settings', () => ({
  sizeHoursSettings: async () => ({ XXS: 1, XS: 3, S: 6, M: 18, L: 30 }),
}));

type Doc = Record<string, any>;
const store: Record<string, Doc[]> = {};
const matches = (doc: Doc, filter: Doc) =>
  Object.entries(filter).every(([key, value]) =>
    value && typeof value === 'object' && '$in' in value
      ? value.$in.includes(doc[key])
      : doc[key] === value,
  );
function fakeDb() {
  return {
    collection: (name: string) => {
      const list = (store[name] ||= []);
      return {
        find: (filter: Doc) => ({
          toArray: async () => list.filter((doc) => matches(doc, filter)),
        }),
        insertOne: async (doc: Doc) => void list.push(doc),
        deleteMany: async (filter: Doc) => {
          store[name] = list.filter((doc) => !matches(doc, filter));
        },
        bulkWrite: async (ops: Array<{ updateOne: Doc }>) => {
          for (const { updateOne } of ops)
            if (!list.some((doc) => matches(doc, updateOne.filter)))
              list.push({ ...updateOne.update.$setOnInsert });
        },
      };
    },
  } as never;
}

const service = {
  taskId: '50',
  title: 'Спринт 50',
  rawStatus: '3',
  responsibleId: '9',
  responsibleName: 'РП',
  bitrixTags: ['bitrixflow:sprint'],
  isSprintTask: true,
} as SprintMirrorRow;
const task = (id: string, size: string): SprintMirrorRow =>
  ({
    taskId: id,
    title: id,
    rawStatus: '2',
    responsibleId: '1',
    responsibleName: 'Анна',
    bitrixTags: ['sprint:50', size],
    hasSprintTag: true,
  }) as SprintMirrorRow;

describe('checkSprintOverload', () => {
  beforeEach(() => {
    for (const key of Object.keys(store)) delete store[key];
    bx24OAuth.mockClear();
  });

  it('первый проход запоминает существующий перегруз молча', async () => {
    rows = [service, task('1', 'L'), task('2', 'S')];
    const { checkSprintOverload } = await import('./sprint-overload');
    expect(await checkSprintOverload('m')).toEqual([]);
    expect(store.notifications ?? []).toHaveLength(0);
  });

  it('новый перегруз объявляется один раз, снятие и возврат объявляются снова', async () => {
    const { checkSprintOverload } = await import('./sprint-overload');
    rows = [service, task('1', 'L')];
    await checkSprintOverload('m'); // засев, перегруза нет
    rows = [service, task('1', 'L'), task('2', 'S')];
    expect(await checkSprintOverload('m')).toHaveLength(1);
    expect(store.notifications).toHaveLength(1);
    expect(bx24OAuth).toHaveBeenCalledTimes(1);
    // Сообщение уходит в чат служебной задачи спринта и упоминает ответственного.
    expect(bx24OAuth).toHaveBeenCalledWith(
      'm',
      'tasks.task.chat.message.send',
      {
        fields: {
          taskId: 50,
          text: '[USER=9]РП[/USER], перегруз: Анна: 36 ч при лимите 30 ч в «Спринт 50». Проверьте план спринта.',
        },
      },
      { json: true, v3: true },
    );
    expect(await checkSprintOverload('m')).toEqual([]); // та же правка не шлёт повторно
    expect(store.notifications).toHaveLength(1);
    rows = [service, task('1', 'L')];
    await checkSprintOverload('m'); // перегруз снят
    rows = [service, task('1', 'L'), task('2', 'S')];
    expect(await checkSprintOverload('m')).toHaveLength(1);
    expect(store.notifications).toHaveLength(2);
  });

  it('сбой чата портала не отменяет запись в историю', async () => {
    const { checkSprintOverload } = await import('./sprint-overload');
    rows = [service, task('1', 'L')];
    await checkSprintOverload('m');
    bx24OAuth.mockRejectedValueOnce(new Error('portal down'));
    rows = [service, task('1', 'L'), task('2', 'S')];
    await expect(checkSprintOverload('m')).resolves.toHaveLength(1);
    expect(store.notifications).toHaveLength(1);
  });
});
