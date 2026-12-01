type Overlay = { onEscape: (event: KeyboardEvent) => void };

const stack: Overlay[] = [];
let listening = false;

function onKeydown(event: KeyboardEvent) {
  if (event.key !== 'Escape' || event.defaultPrevented) return;
  stack.at(-1)?.onEscape(event);
}

/** Регистрирует слой. Escape получает только верхний и только если его не съел ребенок. */
export function registerOverlay(onEscape: Overlay['onEscape']): () => void {
  if (typeof document === 'undefined') return () => {};
  const overlay = { onEscape };
  stack.push(overlay);
  if (!listening) {
    document.addEventListener('keydown', onKeydown);
    listening = true;
  }
  return () => {
    const index = stack.indexOf(overlay);
    if (index >= 0) stack.splice(index, 1);
    if (!stack.length && listening) {
      document.removeEventListener('keydown', onKeydown);
      listening = false;
    }
  };
}
