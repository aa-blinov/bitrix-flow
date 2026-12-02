import { captureEarlyErrors, captureRouterTransitionStart, loadSentry } from '@/lib/sentry-client';

if (typeof window !== 'undefined') {
  captureEarlyErrors();
  const start = () => void loadSentry();
  if (typeof window.requestIdleCallback === 'function')
    window.requestIdleCallback(start, { timeout: 2000 });
  else window.setTimeout(start, 0);
}

export const onRouterTransitionStart = captureRouterTransitionStart;
