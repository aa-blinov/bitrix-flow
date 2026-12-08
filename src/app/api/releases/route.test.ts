import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({
  withMessenger: vi.fn(),
  loadReleaseBoard: vi.fn(),
  listReleaseOptions: vi.fn(),
  createRelease: vi.fn(),
  updateRelease: vi.fn(),
  moveTaskToRelease: vi.fn(),
  call: vi.fn(),
}));

vi.mock('@/lib/messenger-api', () => ({ withMessenger: mocks.withMessenger }));
vi.mock('@/lib/releases', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/releases')>();
  return {
    ...actual,
    loadReleaseBoard: mocks.loadReleaseBoard,
    listReleaseOptions: mocks.listReleaseOptions,
    createRelease: mocks.createRelease,
    updateRelease: mocks.updateRelease,
    moveTaskToRelease: mocks.moveTaskToRelease,
  };
});

const { GET, POST } = await import('./route');

const request = (body: unknown) =>
  new NextRequest('http://localhost/api/releases', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.withMessenger.mockImplementation(async (_req, run) =>
    run(mocks.call, 'member-1', 'user-1', { user: { role: 'admin' } }),
  );
  mocks.loadReleaseBoard.mockResolvedValue({ releases: [], canManage: true });
  mocks.listReleaseOptions.mockResolvedValue([{ id: '1', name: 'Релиз', status: 'active' }]);
  mocks.createRelease.mockResolvedValue({ releaseId: '1', name: 'Релиз' });
  mocks.updateRelease.mockResolvedValue({ releaseId: '1', name: 'Релиз' });
  mocks.moveTaskToRelease.mockResolvedValue({ taskId: '2', releaseId: '1', moved: true });
});

describe('GET /api/releases', () => {
  it('returns the board for the authorized person', async () => {
    const response = await GET(new NextRequest('http://localhost/api/releases'));
    expect(response.status).toBe(200);
    expect(mocks.loadReleaseBoard).toHaveBeenCalledWith(mocks.call, 'member-1', 'user-1', true);
  });

  it('returns lightweight options without building the board', async () => {
    const response = await GET(new NextRequest('http://localhost/api/releases?options=1'));
    expect(response.status).toBe(200);
    expect(mocks.listReleaseOptions).toHaveBeenCalledWith(mocks.call, 'member-1');
    expect(mocks.loadReleaseBoard).not.toHaveBeenCalled();
  });
});

describe('POST /api/releases', () => {
  it('creates a release through the person call', async () => {
    const response = await POST(
      request({ action: 'createRelease', name: 'Релиз', responsibleId: '1', requestId: 'r1' }),
    );
    expect(response.status).toBe(200);
    expect(mocks.createRelease).toHaveBeenCalledWith(
      mocks.call,
      'member-1',
      expect.objectContaining({ name: 'Релиз', responsibleId: '1', requestId: 'r1' }),
      'user-1',
      true,
    );
  });

  it('moves a task to a release or removes it', async () => {
    await POST(request({ action: 'moveTask', taskId: '2', to: '1' }));
    await POST(request({ action: 'moveTask', taskId: '2', to: '' }));
    expect(mocks.moveTaskToRelease).toHaveBeenNthCalledWith(1, mocks.call, 'member-1', '2', '1');
    expect(mocks.moveTaskToRelease).toHaveBeenNthCalledWith(2, mocks.call, 'member-1', '2', null);
  });

  it('rejects bad ids and dates before touching the portal', async () => {
    expect((await POST(request({ action: 'moveTask', taskId: '2;drop', to: '1' }))).status).toBe(
      400,
    );
    expect(
      (await POST(request({ action: 'createRelease', responsibleId: '1', dateStart: 'bad' })))
        .status,
    ).toBe(400);
    expect(mocks.createRelease).not.toHaveBeenCalled();
  });

  it('passes explicit date clearing to updateRelease', async () => {
    await POST(
      request({
        action: 'updateRelease',
        releaseId: '1',
        name: 'Релиз',
        responsibleId: '1',
        dateStart: '',
        dateEnd: '',
      }),
    );
    expect(mocks.updateRelease).toHaveBeenCalledWith(
      mocks.call,
      'member-1',
      '1',
      expect.objectContaining({ dateStart: null, dateEnd: null }),
      true,
    );
  });

  it('maps a domain conflict to HTTP 409', async () => {
    const { ReleaseError } = await import('@/lib/releases');
    mocks.moveTaskToRelease.mockRejectedValue(
      new ReleaseError('RELEASE_COMPLETED', 'Релиз завершён', 409),
    );
    const response = await POST(request({ action: 'moveTask', taskId: '2', to: '1' }));
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: 'RELEASE_COMPLETED' });
  });
});
