import { useRef, type MouseEvent, type TouchEvent } from 'react';

const HOLD_MS = 450;
// Палец дрожит: сдвиг меньше этого ещё не прокрутка.
const MOVE_PX = 10;

/**
 * Долгое нажатие на строке. Safari на iPhone не шлёт contextmenu, поэтому держим таймер
 * сами; правый клик мышью и Android ведут туда же. Клик, которым заканчивается удержание,
 * гасится, иначе под открытым меню открывался бы и сам элемент.
 */
export function useLongPress(onHold: (element: HTMLElement) => void) {
  const timer = useRef(0);
  const start = useRef({ x: 0, y: 0 });
  const held = useRef(false);
  const cancel = () => window.clearTimeout(timer.current);
  // Меню строки рисуется порталом, но его события React всё равно поднимает до строки.
  const foreign = (event: { currentTarget: HTMLElement; target: EventTarget }) =>
    !event.currentTarget.contains(event.target as Node);
  return {
    onPointerDown() {
      held.current = false;
    },
    onTouchStart(event: TouchEvent<HTMLElement>) {
      if (foreign(event)) return;
      const element = event.currentTarget;
      const touch = event.touches[0];
      start.current = { x: touch.clientX, y: touch.clientY };
      cancel();
      timer.current = window.setTimeout(() => {
        held.current = true;
        onHold(element);
      }, HOLD_MS);
    },
    onTouchMove(event: TouchEvent<HTMLElement>) {
      const touch = event.touches[0];
      if (
        Math.abs(touch.clientX - start.current.x) > MOVE_PX ||
        Math.abs(touch.clientY - start.current.y) > MOVE_PX
      )
        cancel();
    },
    onTouchEnd(event: TouchEvent<HTMLElement>) {
      cancel();
      if (held.current) event.preventDefault();
    },
    onTouchCancel: cancel,
    onContextMenu(event: MouseEvent<HTMLElement>) {
      if (foreign(event)) return;
      event.preventDefault();
      cancel();
      if (held.current) return;
      held.current = true;
      onHold(event.currentTarget);
    },
  };
}
