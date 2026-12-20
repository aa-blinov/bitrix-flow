import { useEffect, useState } from 'react';

/**
 * Высота панели браузера внизу экрана (Chrome на телефоне): layout viewport
 * включает её зону, visual viewport — нет, поэтому fixed-элементы с bottom-0
 * уезжают под кнопки браузера. Разница высот это и есть панель; на десктопе
 * её нет. Общий хук для нижней навигации и плашки обновления.
 */
export function useVisualViewportBottom(): number {
  const [offset, setOffset] = useState(0);

  useEffect(() => {
    const visual = window.visualViewport;
    if (!visual) return;
    const update = () => {
      if (window.innerWidth >= 1024) {
        setOffset(0);
        return;
      }
      setOffset(Math.max(0, window.innerHeight - (visual.height + visual.offsetTop)));
    };
    update();
    visual.addEventListener('resize', update);
    visual.addEventListener('scroll', update);
    return () => {
      visual.removeEventListener('resize', update);
      visual.removeEventListener('scroll', update);
    };
  }, []);

  return offset;
}
