// Chrome считает программный focus() «клавиатурным», если сфокусированного элемента уже нет, а
// после закрытия окна он как раз удалён. Из-за этого после тапа по кнопке на ней оставалась рамка
// фокуса. Помним, чем пользовались последним: мышь и палец рамку не получают, клавиатура получает.
let lastInputWasKeyboard = false;
let listening = false;

function listen() {
  if (listening || typeof document === 'undefined') return;
  listening = true;
  document.addEventListener('keydown', () => (lastInputWasKeyboard = true), true);
  document.addEventListener('pointerdown', () => (lastInputWasKeyboard = false), true);
}
listen();

export function restoreFocus(element: HTMLElement | null | undefined) {
  if (!element?.focus) return;
  if (lastInputWasKeyboard) {
    element.focus();
    return;
  }
  element.setAttribute('data-no-ring', '');
  element.addEventListener('blur', () => element.removeAttribute('data-no-ring'), { once: true });
  element.focus({ preventScroll: true });
}
