import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

function mockViewport({ lockedClientWidth = 1000 }: { lockedClientWidth?: number } = {}) {
  const bodyStyle = { overflow: 'auto', paddingInlineEnd: '2px' };
  const clientWidth = 994;
  vi.stubGlobal('window', { innerWidth: 1000 });
  vi.stubGlobal('document', {
    body: { style: bodyStyle },
    documentElement: {
      get clientWidth() {
        return bodyStyle.overflow === 'hidden' ? lockedClientWidth : clientWidth;
      },
    },
  });
  vi.stubGlobal('getComputedStyle', () => ({ paddingInlineEnd: bodyStyle.paddingInlineEnd }));
}

beforeEach(() => {
  vi.resetModules();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('lockScroll', () => {
  it('compensates only the scrollbar space that disappears', async () => {
    mockViewport();
    const { lockScroll } = await import('./scroll-lock');

    const unlock = lockScroll();

    expect(document.body.style.overflow).toBe('hidden');
    expect(document.body.style.paddingInlineEnd).toBe('8px');
    unlock();
    expect(document.body.style.overflow).toBe('auto');
    expect(document.body.style.paddingInlineEnd).toBe('2px');
  });

  it('does not add padding when the scrollbar gutter stays in place', async () => {
    mockViewport({ lockedClientWidth: 994 });
    const { lockScroll } = await import('./scroll-lock');

    const unlock = lockScroll();

    expect(document.body.style.paddingInlineEnd).toBe('2px');
    unlock();
  });

  it('keeps the lock until the last overlay closes', async () => {
    mockViewport();
    const { lockScroll } = await import('./scroll-lock');

    const unlockFirst = lockScroll();
    const unlockSecond = lockScroll();
    unlockFirst();
    expect(document.body.style.overflow).toBe('hidden');

    unlockSecond();
    expect(document.body.style.overflow).toBe('auto');
    expect(document.body.style.paddingInlineEnd).toBe('2px');
  });
});
