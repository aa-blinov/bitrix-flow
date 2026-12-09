import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  // @ts-expect-error vitest эмулирует window для браузерного кэша bitrix24
  globalThis.window = { location: { search: '' } };
  const mem: Record<string, string> = {};
  globalThis.localStorage = {
    getItem: (key: string) => mem[key] ?? null,
    setItem: (key: string, value: string) => (mem[key] = value),
    removeItem: (key: string) => delete mem[key],
    clear: () => Object.keys(mem).forEach((key) => delete mem[key]),
    key: (index: number) => Object.keys(mem)[index] ?? null,
    get length() {
      return Object.keys(mem).length;
    },
  } as Storage;
});

vi.mock('@/lib/bitrix24', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/bitrix24')>();
  return { ...actual, createProject: vi.fn(), updateProject: vi.fn() };
});

import { createProject, updateProject as bxUpdateProject } from '@/lib/bitrix24';
import { forgetPendingProject, useKanbanStore } from './kanban';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  vi.clearAllMocks();
  useKanbanStore.setState({
    projects: [],
    users: [],
    hiddenUsers: [],
    currentUser: { id: '1', name: 'Я' },
    isLoadingProjects: false,
    projectsError: null,
  });
  vi.mocked(createProject).mockResolvedValue('999');
  vi.mocked(bxUpdateProject).mockResolvedValue(undefined);
});

describe('createProject', () => {
  it('shows the project before the dashboard refresh finishes', async () => {
    const dashboard = deferred<Response>();
    const fetchSpy = vi.fn(() => dashboard.promise);
    vi.stubGlobal('fetch', fetchSpy);

    const id = await useKanbanStore.getState().createProject({ name: 'Новый проект' });

    expect(id).toBe('999');
    expect(useKanbanStore.getState().projects).toEqual([
      expect.objectContaining({ id: '999', name: 'Новый проект' }),
    ]);
    expect(fetchSpy).toHaveBeenCalledWith(
      '/api/dashboard?force=1&projectId=999',
      expect.any(Object),
    );
    dashboard.resolve(
      Response.json({
        projects: [],
        users: [],
        hiddenUsers: [],
        currentUser: { id: '1', name: 'Я' },
      }),
    );
    await vi.waitFor(() => expect(useKanbanStore.getState().isLoadingProjects).toBe(false));
  });

  it('persists the pending marker for a reload while the portal list is stale', async () => {
    const dashboard = deferred<Response>();
    vi.stubGlobal(
      'fetch',
      vi.fn(() => dashboard.promise),
    );
    await useKanbanStore.getState().createProject({ name: 'Новый проект' });
    const cached = JSON.parse(localStorage.getItem('bitrix-kanban-cache') || '{}');
    expect(cached.pendingProjects?.['999']?.project?.name).toBe('Новый проект');
    dashboard.resolve(
      Response.json({
        projects: [],
        users: [],
        hiddenUsers: [],
        currentUser: { id: '1', name: 'Я' },
      }),
    );
    await vi.waitFor(() => expect(useKanbanStore.getState().isLoadingProjects).toBe(false));
  });

  it('does not turn a background refresh into a board spinner or global error', async () => {
    useKanbanStore.setState({
      projects: [{ id: '1', name: 'Готовый проект', description: '', membersCount: 1 }],
      isLoading: true,
      error: 'task error',
    });
    const dashboard = deferred<Response>();
    vi.stubGlobal(
      'fetch',
      vi.fn(() => dashboard.promise),
    );
    const loading = useKanbanStore.getState().loadProjects(true);
    expect(useKanbanStore.getState().isLoadingProjects).toBe(true);
    expect(useKanbanStore.getState().isLoading).toBe(true);
    dashboard.reject(new Error('portal unavailable'));
    await loading;
    expect(useKanbanStore.getState().projectsError).toBeNull();
    expect(useKanbanStore.getState().error).toBe('task error');
    expect(useKanbanStore.getState().isLoading).toBe(true);
  });

  it('reports an initial project failure without touching task state', async () => {
    useKanbanStore.setState({ projects: [], isLoading: false, error: null });
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('portal unavailable')));

    await useKanbanStore.getState().loadProjects(true);

    expect(useKanbanStore.getState().projectsError).toBe('portal unavailable');
    expect(useKanbanStore.getState().isLoadingProjects).toBe(false);
    expect(useKanbanStore.getState().error).toBeNull();
    expect(useKanbanStore.getState().isLoading).toBe(false);
  });

  it('does not let an older in-flight refresh overwrite a forced one', async () => {
    const old = deferred<Response>();
    const fresh = deferred<Response>();
    const fetchSpy = vi
      .fn()
      .mockImplementationOnce(() => old.promise)
      .mockImplementationOnce(() => fresh.promise);
    vi.stubGlobal('fetch', fetchSpy);

    const oldLoad = useKanbanStore.getState().loadProjects(true);
    const freshLoad = useKanbanStore.getState().loadProjects(true, '999');
    fresh.resolve(
      Response.json({
        projects: [{ id: '999', name: 'Свежий проект' }],
        users: [],
        hiddenUsers: [],
        currentUser: { id: '1', name: 'Я' },
      }),
    );
    await freshLoad;
    old.resolve(
      Response.json({
        projects: [{ id: '999', name: 'Старый проект' }],
        users: [],
        hiddenUsers: [],
        currentUser: { id: '1', name: 'Я' },
      }),
    );
    await oldLoad;
    expect(useKanbanStore.getState().projects[0]?.name).toBe('Свежий проект');
  });

  it('keeps a pending project when the portal list is still stale', async () => {
    const dashboard = deferred<Response>();
    vi.stubGlobal(
      'fetch',
      vi.fn(() => dashboard.promise),
    );
    await useKanbanStore.getState().createProject({ name: 'Новый проект' });

    dashboard.resolve(
      Response.json({
        projects: [],
        users: [],
        hiddenUsers: [],
        currentUser: { id: '1', name: 'Я' },
      }),
    );
    await vi.waitFor(() => expect(useKanbanStore.getState().isLoadingProjects).toBe(false));
    expect(useKanbanStore.getState().projects.map((project) => project.id)).toContain('999');
  });

  it('keeps edits to a pending project when the portal list is still stale', async () => {
    const first = deferred<Response>();
    const second = deferred<Response>();
    const fetchSpy = vi
      .fn()
      .mockImplementationOnce(() => first.promise)
      .mockImplementationOnce(() => second.promise);
    vi.stubGlobal('fetch', fetchSpy);
    await useKanbanStore.getState().createProject({ name: 'Старое имя' });
    first.resolve(
      Response.json({
        projects: [],
        users: [],
        hiddenUsers: [],
        currentUser: { id: '1', name: 'Я' },
      }),
    );
    await vi.waitFor(() => expect(useKanbanStore.getState().isLoadingProjects).toBe(false));

    const update = useKanbanStore
      .getState()
      .updateProject('999', { name: 'Новое имя', archived: true });
    await vi.waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(2));
    second.resolve(
      Response.json({
        projects: [],
        users: [],
        hiddenUsers: [],
        currentUser: { id: '1', name: 'Я' },
      }),
    );
    await update;
    expect(useKanbanStore.getState().projects[0]).toEqual(
      expect.objectContaining({ name: 'Новое имя', isArchived: true }),
    );
  });

  it('clears a previous task error when tasks reload', async () => {
    useKanbanStore.setState({ selectedProjectId: '1', error: 'old task error' });
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(Response.json({ tasks: [], nextOffset: null })),
    );

    await useKanbanStore.getState().loadTasks('1');

    expect(useKanbanStore.getState().error).toBeNull();
  });

  it('does not restore a pending project after deletion', async () => {
    const dashboard = deferred<Response>();
    vi.stubGlobal(
      'fetch',
      vi.fn(() => dashboard.promise),
    );
    await useKanbanStore.getState().createProject({ name: 'Удалённый проект' });
    forgetPendingProject('999');

    dashboard.resolve(
      Response.json({
        projects: [],
        users: [],
        hiddenUsers: [],
        currentUser: { id: '1', name: 'Я' },
      }),
    );
    await vi.waitFor(() => expect(useKanbanStore.getState().isLoadingProjects).toBe(false));
    expect(useKanbanStore.getState().projects.map((project) => project.id)).not.toContain('999');
  });
});
