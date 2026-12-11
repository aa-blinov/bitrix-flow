import { useEffect, useState } from 'react';

/**
 * Виртуальная клавиатура открыта: видимая высота заметно меньше полной.
 * Сравниваем с максимумом высоты за сессию, а не с innerHeight напрямую:
 * на Android с interactive-widget=resizes-content сужается и layout viewport,
 * поэтому innerHeight и visualViewport уменьшаются вместе.
 */
export function useKeyboardOpen(): boolean {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const visual = window.visualViewport;
    let baseline = window.innerHeight;
    let lastWidth = window.innerWidth;

    const update = () => {
      if (window.innerWidth >= 1024) {
        setOpen(false);
        return;
      }
      if (Math.abs(window.innerWidth - lastWidth) > 80) {
        // Поворот телефона: прежний максимум высоты больше не ориентир.
        lastWidth = window.innerWidth;
        baseline = window.innerHeight;
      }
      baseline = Math.max(baseline, window.innerHeight);
      const visible = Math.min(window.innerHeight, visual?.height ?? window.innerHeight);
      setOpen(visible < baseline - 80);
    };

    update();
    window.addEventListener('resize', update);
    visual?.addEventListener('resize', update);
    return () => {
      window.removeEventListener('resize', update);
      visual?.removeEventListener('resize', update);
    };
  }, []);

  return open;
}
