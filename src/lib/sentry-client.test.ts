import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const sentry = vi.hoisted(() => ({
  init: vi.fn(),
  captureException: vi.fn(),
  addBreadcrumb: vi.fn(),
  browserTracingIntegration: vi.fn(() => ({ name: 'BrowserTracing' })),
}));

vi.mock('@sentry/browser', () => sentry);

const listeners = new Map<string, Set<(event: unknown) => void>>();
const windowMock = {
  location: { origin: 'http://localhost', pathname: '/', href: 'http://localhost/' },
  addEventListener(type: string, listener: (event: unknown) => void) {
    if (!listeners.has(type)) listeners.set(type, new Set());
    listeners.get(type)!.add(listener);
  },
  removeEventListener(type: string, listener: (event: unknown) => void) {
    listeners.get(type)?.delete(listener);
  },
};
const originalDsn = process.env.NEXT_PUBLIC_SENTRY_DSN;

describe('lazy Sentry client', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    listeners.clear();
    windowMock.location.pathname = '/';
    process.env.NEXT_PUBLIC_SENTRY_DSN = 'https://public@example.com/1';
    vi.stubGlobal('window', windowMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    if (originalDsn === undefined) delete process.env.NEXT_PUBLIC_SENTRY_DSN;
    else process.env.NEXT_PUBLIC_SENTRY_DSN = originalDsn;
  });

  it('keeps tracing and flushes errors captured before initialization', async () => {
    const { captureEarlyErrors, loadSentry } = await import('./sentry-client');
    captureEarlyErrors();
    const error = new Error('early');
    for (const listener of listeners.get('error') || []) listener({ error });

    windowMock.location.pathname = '/login';
    expect(await loadSentry()).toBeNull();
    windowMock.location.pathname = '/';
    expect(await loadSentry()).not.toBeNull();
    expect(sentry.init).toHaveBeenCalledWith(
      expect.objectContaining({
        tracesSampleRate: 0.1,
        integrations: [{ name: 'BrowserTracing' }],
      }),
    );
    expect(sentry.captureException).toHaveBeenCalledWith(error, {
      tags: { source: 'pre-init' },
      extra: { url: 'http://localhost/' },
    });
    expect(listeners.get('error')?.size).toBe(0);
  });

  it('does not load on public pages', async () => {
    windowMock.location.pathname = '/login';
    const { loadSentry } = await import('./sentry-client');

    expect(await loadSentry()).toBeNull();
    expect(sentry.init).not.toHaveBeenCalled();
  });

  it('retries after a failed initialization', async () => {
    sentry.init.mockImplementationOnce(() => {
      throw new Error('temporary failure');
    });
    const { loadSentry } = await import('./sentry-client');

    expect(await loadSentry()).toBeNull();
    expect(await loadSentry()).not.toBeNull();
    expect(sentry.init).toHaveBeenCalledTimes(2);
  });
});
