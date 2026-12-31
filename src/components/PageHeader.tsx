'use client';

import { useEffect, useRef, type ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { FONT } from '@/components/monos/scale';

export const PAGE_HEADER_SLOT = 'page-header-slot';

type PageHeaderProps = {
  title: string;
  description: string;
  actions?: ReactNode;
  className?: string;
};

export default function PageHeader({ title, description, actions, className }: PageHeaderProps) {
  const ref = useRef<HTMLElement>(null);

  // Липкие панели внутри страницы должны вставать под шапкой, а не уходить под неё:
  // высота шапки разная на телефоне и на компьютере, поэтому меряем её, а не угадываем.
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const apply = () =>
      document.documentElement.style.setProperty(
        '--page-header-h',
        `${Math.round(element.getBoundingClientRect().height)}px`,
      );
    apply();
    const observer = new ResizeObserver(apply);
    observer.observe(element);
    return () => {
      observer.disconnect();
      document.documentElement.style.removeProperty('--page-header-h');
    };
  }, []);

  return (
    <header
      ref={ref}
      className={cn(
        'sticky top-0 z-menu border-b border-line bg-canvas/95 backdrop-blur',
        // Компактная шапка: она липнет к верху, и каждая лишняя строка съедает экран.
        'px-4 py-2.5 lg:px-6 lg:py-3',
        className,
      )}
    >
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className={cn(FONT.pageTitle, 'truncate max-sm:text-base')}>{title}</h1>
          {/* На телефоне описание прячем: заголовка хватает, а две строки пояснения вдвое увеличивали шапку. */}
          <p className={cn('mt-0.5 truncate max-sm:hidden', FONT.body)} title={description}>
            {description}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {/* Сюда список задач на телефоне выносит порталом лупу: поиском владеет он, а место в шапке. */}
          <span id={PAGE_HEADER_SLOT} className="contents" />
          {actions}
        </div>
      </div>
    </header>
  );
}

export { PageHeader };
