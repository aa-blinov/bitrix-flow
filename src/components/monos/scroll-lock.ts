let locks = 0;
let previousOverflow = '';
let previousPadding = '';

function scrollbarWidth() {
  return window.innerWidth - document.documentElement.clientWidth;
}

export function lockScroll(): () => void {
  if (typeof document === 'undefined') return () => {};
  if (locks === 0) {
    previousOverflow = document.body.style.overflow;
    previousPadding = document.body.style.paddingInlineEnd;
    const gapBefore = scrollbarWidth();
    const currentPadding = Number.parseFloat(getComputedStyle(document.body).paddingInlineEnd) || 0;
    document.body.style.overflow = 'hidden';
    // При «всегда показывать скроллбары» и scrollbar-gutter полоса остаётся
    // и после блокировки. Тогда компенсировать надо только исчезнувшую часть,
    // иначе лишний отступ сдвигает шапку и контент при открытии любого окна.
    const gap = Math.max(0, gapBefore - scrollbarWidth());
    if (gap > 0) document.body.style.paddingInlineEnd = `${currentPadding + gap}px`;
  }
  locks += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    locks = Math.max(0, locks - 1);
    if (locks === 0) {
      document.body.style.overflow = previousOverflow;
      document.body.style.paddingInlineEnd = previousPadding;
    }
  };
}
