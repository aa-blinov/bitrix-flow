import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({
  withMessenger: vi.fn(),
  updateDiscoveryTask: vi.fn(),
  call: vi.fn(),
}));

vi.mock('@/lib/messenger-api', () => ({ withMessenger: mocks.withMessenger }));
vi.mock('@/lib/discovery', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/discovery')>();
  return { ...actual, updateDiscoveryTask: mocks.updateDiscoveryTask };
});

const { POST } = await import('./route');

const request = (body: unknown) =>
  new NextRequest('http://localhost/api/discovery', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.withMessenger.mockImplementation(async (_req, run) =>
    run(mocks.call, 'member-1', 'user-1', { user: { role: 'member' } }),
  );
  mocks.updateDiscoveryTask.mockResolvedValue({ taskId: '1', transitioned: false });
});

describe('POST /api/discovery', () => {
  it('updates status and DoR checks through the authorized person call', async () => {
    const response = await POST(
      request({ taskId: '1', status: 'ready', checks: { acceptance: true } }),
    );

    expect(response.status).toBe(200);
    expect(mocks.updateDiscoveryTask).toHaveBeenCalledWith(mocks.call, 'member-1', '1', {
      status: 'ready',
      checks: { acceptance: true },
    });
  });

  it('rejects a bad task id before touching the portal', async () => {
    const response = await POST(request({ taskId: '1;drop', status: 'ready' }));
    expect(response.status).toBe(400);
    expect(mocks.updateDiscoveryTask).not.toHaveBeenCalled();
  });

  it('rejects an unknown status and check', async () => {
    expect((await POST(request({ taskId: '1', status: 'archived' }))).status).toBe(400);
    expect((await POST(request({ taskId: '1', checks: { unknown: true } }))).status).toBe(400);
  });

  it('returns a conflict when Discovery changes are not allowed', async () => {
    const { DiscoveryError } = await import('@/lib/discovery');
    mocks.updateDiscoveryTask.mockRejectedValue(
      new DiscoveryError('DISCOVERY_SPRINT_CONFLICT', 'Сначала верните задачу в бэклог'),
    );
    const response = await POST(request({ taskId: '1', status: 'ready' }));
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: 'DISCOVERY_SPRINT_CONFLICT' });
  });
});
