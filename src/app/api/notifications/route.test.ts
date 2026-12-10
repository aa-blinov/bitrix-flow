import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({
  getAuthorizedMemberId: vi.fn(),
  countDocuments: vi.fn(),
  find: vi.fn(),
}));

vi.mock('@/lib/authorized-member', () => ({
  getAuthorizedMemberId: mocks.getAuthorizedMemberId,
}));
vi.mock('@/lib/session', () => ({ sessionCookie: { name: 'session' } }));
vi.mock('@/lib/mongo', () => ({
  getDb: async () => ({
    collection: () => ({ countDocuments: mocks.countDocuments, find: mocks.find }),
  }),
}));

const { GET } = await import('./route');

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getAuthorizedMemberId.mockResolvedValue('member-1');
  mocks.countDocuments.mockResolvedValue(3);
});

describe('notifications summary', () => {
  it('возвращает только счётчик и не читает ленту', async () => {
    const response = await GET(
      new NextRequest('http://localhost/api/notifications?summary=1&since=123'),
    );

    expect(await response.json()).toEqual({ notifications: [], total: 0, unread: 3 });
    expect(mocks.countDocuments).toHaveBeenCalledWith({
      member_id: 'member-1',
      created_at: { $gt: new Date(123) },
    });
    expect(mocks.find).not.toHaveBeenCalled();
  });
});
