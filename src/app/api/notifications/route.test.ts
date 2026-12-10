import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({
  getAuthorizedPerson: vi.fn(),
  countDocuments: vi.fn(),
  find: vi.fn(),
  updateMany: vi.fn(),
  deleteMany: vi.fn(),
}));

vi.mock('@/lib/authorized-member', () => ({
  getAuthorizedPerson: mocks.getAuthorizedPerson,
}));
vi.mock('@/lib/session', () => ({ sessionCookie: { name: 'session' } }));
vi.mock('@/lib/mongo', () => ({
  getDb: async () => ({
    collection: () => ({
      countDocuments: mocks.countDocuments,
      find: mocks.find,
      updateMany: mocks.updateMany,
      deleteMany: mocks.deleteMany,
    }),
  }),
}));

const { GET, DELETE } = await import('./route');

const request = (query = '', method = 'GET') =>
  new NextRequest(`http://localhost/api/notifications${query}`, { method });
const personal = { $or: [{ userIds: '5' }, { type: 'sprint_overload' }] };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getAuthorizedPerson.mockResolvedValue({ memberId: 'member-1', userId: '5' });
  mocks.countDocuments.mockResolvedValue(3);
  mocks.find.mockReturnValue({
    sort: () => ({ skip: () => ({ limit: () => ({ toArray: async () => [] }) }) }),
  });
  mocks.updateMany.mockResolvedValue({ modifiedCount: 3 });
});

describe('notifications summary', () => {
  it('возвращает только счётчик личных и не читает ленту', async () => {
    const response = await GET(request('?summary=1&since=123'));

    expect(await response.json()).toEqual({ notifications: [], total: 0, unread: 3 });
    expect(mocks.countDocuments).toHaveBeenCalledWith({
      member_id: 'member-1',
      $and: [personal],
      created_at: { $gt: new Date(123) },
    });
    expect(mocks.find).not.toHaveBeenCalled();
  });
});

describe('личная лента', () => {
  it('по умолчанию отдаёт только уведомления, адресованные человеку', async () => {
    await GET(request('?important=1'));
    const filter = mocks.find.mock.calls[0][0];
    expect(filter.member_id).toBe('member-1');
    expect(filter.$and).toContainEqual(personal);
    expect(filter.$and).toHaveLength(2);
  });

  it('scope=all показывает весь портал', async () => {
    await GET(request('?scope=all'));
    expect(mocks.find.mock.calls[0][0]).toEqual({ member_id: 'member-1' });
  });

  it('очистка убирает человека из адресатов, а не стирает историю портала', async () => {
    const response = await DELETE(request('', 'DELETE'));
    expect(mocks.deleteMany).not.toHaveBeenCalled();
    expect(mocks.updateMany).toHaveBeenCalledWith(
      { member_id: 'member-1', userIds: '5' },
      { $pull: { userIds: '5' } },
    );
    expect(await response.json()).toEqual({ deleted: 3 });
  });
});
