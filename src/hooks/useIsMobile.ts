import { useLayoutEffect, useState } from 'react';

// Ширина телефона по той же границе, что и Tailwind-префикс md.
// null до гидратации: иначе телефон сначала монтирует тяжёлую десктопную таблицу,
// затем после эффекта заменяет её карточками. Лёгкий лоадер дешевле обоих вариантов.
export function useIsMobile(): boolean | null {
  const [isMobile, setIsMobile] = useState<boolean | null>(null);
  useLayoutEffect(() => {
    const query = window.matchMedia('(max-width: 767px)');
    const apply = () => setIsMobile(query.matches);
    apply();
    query.addEventListener('change', apply);
    return () => query.removeEventListener('change', apply);
  }, []);
  return isMobile;
}
