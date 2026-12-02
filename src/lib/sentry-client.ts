type SentryModule = typeof import('@sentry/browser');

let pending: Promise<SentryModule | null> | null = null;
const SKIP_PATHS = new Set(['/login', '/install']);
const earlyErrors: Array<{ error: unknown; url: string }> = [];
let listening = false;

function remember(error: unknown) {
  if (earlyErrors.length >= 20 || SKIP_PATHS.has(window.location.pathname)) return;
  earlyErrors.push({ error, url: window.location.href });
}

function onError(event: ErrorEvent) {
  if (event.error) remember(event.error);
}

function onUnhandled(event: PromiseRejectionEvent) {
  remember(event.reason);
}

function flushEarlyErrors(Sentry: SentryModule) {
  window.removeEventListener('error', onError);
  window.removeEventListener('unhandledrejection', onUnhandled);
  listening = false;
  for (const { error, url } of earlyErrors.splice(0))
    Sentry.captureException(error, { tags: { source: 'pre-init' }, extra: { url } });
}

// Пока SDK грузится в свободное время, ошибки обработчиков теряются: React
// boundary их не видит. Держим короткий буфер и отправляем после init.
export function captureEarlyErrors() {
  if (typeof window === 'undefined' || listening) return;
  listening = true;
  window.addEventListener('error', onError);
  window.addEventListener('unhandledrejection', onUnhandled);
}

// SDK не должен попадать в первый экран: раньше 123 КБ gzip грузились даже на странице входа.
// После hydration грузим в свободное время, а ошибку или переход можно дождаться принудительно.
export function loadSentry(target?: string, force = false): Promise<SentryModule | null> {
  if (typeof window === 'undefined' || !process.env.NEXT_PUBLIC_SENTRY_DSN)
    return Promise.resolve(null);
  const path = target ? new URL(target, window.location.origin).pathname : window.location.pathname;
  if (!force && SKIP_PATHS.has(path)) return Promise.resolve(null);
  pending ??= import('@sentry/browser')
    .then((Sentry) => {
      Sentry.init({
        dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
        environment: process.env.NODE_ENV,
        release: process.env.NEXT_PUBLIC_APP_RELEASE,
        integrations: [Sentry.browserTracingIntegration()],
        // Внутренний инструмент на пару десятков человек: 10% трасс хватает, чтобы
        // видеть медленные экраны, и не съедает квоту.
        tracesSampleRate: 0.1,
      });
      flushEarlyErrors(Sentry);
      return Sentry;
    })
    .catch(() => {
      pending = null;
      return null;
    });
  return pending;
}

export function captureException(
  error: unknown,
  context?: Parameters<SentryModule['captureException']>[1],
) {
  void loadSentry(undefined, true).then((Sentry) => Sentry?.captureException(error, context));
}

export function captureRouterTransitionStart(url: string) {
  void loadSentry(url).then((Sentry) =>
    Sentry?.addBreadcrumb({ category: 'navigation', message: url, level: 'info' }),
  );
}
