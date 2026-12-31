'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import { cn } from '@/lib/utils';
import { t } from '@/lib/i18n';
import { Spinner } from './monos/Spinner';

/**
 * Единый лоадер: крутилка с подписью по центру своего контейнера. Появляется с задержкой,
 * чтобы быстрая загрузка проходила без вспышки.
 * Обычный занимает всё место от себя до низа экрана: высоту шапок над ним каждый экран
 * набирает по-своему, и с фиксированной высотой крутилка стояла то выше, то ниже.
 * `compact` занимает контейнер: карточки, колонки чата, сайдбар, окна.
 * `overlay` ложится поверх прежних данных, пока считаются новые.
 */
export default function LoadingState({
  label = t('Загрузка…'),
  compact = false,
  overlay = false,
  className,
}: {
  label?: string;
  compact?: boolean;
  overlay?: boolean;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState<number | null>(null);
  const fill = !compact && !overlay;
  useLayoutEffect(() => {
    if (fill && ref.current) setTop(Math.max(0, ref.current.getBoundingClientRect().top));
  }, [fill]);

  return (
    <div
      ref={ref}
      role="status"
      className={cn(
        'flex items-center justify-center',
        overlay
          ? 'pointer-events-none fixed inset-x-0 top-[var(--page-header-h,0px)] bottom-[var(--bottom-nav)] z-10 lg:bottom-0 lg:left-[var(--sidebar-w,16rem)]'
          : 'h-full min-h-24 flex-1',
        fill && 'min-h-[60dvh] [--below:var(--bottom-nav)] lg:[--below:0px]',
        className,
      )}
      style={
        fill && top !== null
          ? // 3rem: нижний отступ страниц, без него на время загрузки появлялась прокрутка.
            { minHeight: `max(18rem, calc(100dvh - ${top}px - var(--below) - 3rem))` }
          : undefined
      }
    >
      <div className="animate-loader-in text-center">
        <Spinner
          size="xl"
          className="mx-auto mb-3 h-8 w-8 text-ink-soft [&>svg]:h-full [&>svg]:w-full"
        />
        <p className="text-xs uppercase tracking-widest text-ink-faint">{label}</p>
      </div>
    </div>
  );
}
