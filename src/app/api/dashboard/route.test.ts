import { expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const { mockHandle } = vi.hoisted(() => ({ mockHandle: vi.fn() }));
vi.mock('@/lib/mock-b24', () => ({
  isMockEnabled: () => true,
  mockHandle,
}));

import { GET } from './route';

it('hides the sprint service group from the mock dashboard', async () => {
  mockHandle.mockImplementation((method: string) => {
    if (method === 'sonet_group.get')
      return [
        { ID: '10', NAME: 'Проект', KEYWORDS: 'hours:8' },
        { ID: '99', NAME: 'BitrixFlow: Спринты', KEYWORDS: 'bitrixflow:sprints' },
      ];
    if (method === 'user.get') return [];
    if (method === 'user.current') return null;
    throw new Error(`Unexpected method ${method}`);
  });

  const response = await GET(new NextRequest('http://localhost/api/dashboard'));
  const body = await response.json();

  expect(response.status).toBe(200);
  expect(body.projects).toEqual([expect.objectContaining({ id: '10', name: 'Проект' })]);
});
