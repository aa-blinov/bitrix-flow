'use client';

import { restoreFocus } from './restore-focus';
import * as React from 'react';
import { cn } from '@/lib/utils';
import { FONT, PAD } from '@/components/monos/scale';
import { IconButton } from './IconButton';
import { t } from '@/lib/i18n';
import { trapTab } from './focus';
import { registerOverlay } from './overlay-stack';
import { lockScroll } from './scroll-lock';

export type DrawerProps = {
  open: boolean;
  onClose: () => void;
  side?: 'left' | 'right' | 'bottom';
  title?: string;
  description?: string;
  closeLabel?: string;
  className?: string;
  children?: React.ReactNode;
};

// Анимация приезда живёт здесь, а не в общих стилях: правило набора
// относится к самому ящику, и в глобальный CSS ему не место.
const DRAWER_CSS = `
.ui-drawer {
  animation: ui-drawer-in var(--ui-duration-base) cubic-bezier(0.2, 0.8, 0.2, 1);
}
.ui-scrim-fade {
  animation: ui-drawer-fade var(--ui-duration-base) ease-out;
}
@keyframes ui-drawer-in {
  from {
    opacity: 0.6;
    transform: var(--ui-drawer-from);
  }
  to {
    opacity: 1;
    transform: translateX(0);
  }
}
@keyframes ui-drawer-fade {
  from {
    opacity: 0;
  }
  to {
    opacity: 1;
  }
}
@media (prefers-reduced-motion: reduce) {
  .ui-drawer,
  .ui-scrim-fade {
    animation: none;
  }
}
`;

/**
 * Ящик — это модальное окно сбоку: фокус заперт внутри, страница не
 * скроллится, Escape и фон закрывают ящик, а фокус возвращается тому, что
 * его открыло.
 */
export function Drawer({
  open,
  onClose,
  side = 'right',
  title = '',
  description = '',
  closeLabel = t('Закрыть'),
  className,
  children,
}: DrawerProps) {
  const panel = React.useRef<HTMLElement | null>(null);
  const lastFocused = React.useRef<HTMLElement | null>(null);
  const wasOpen = React.useRef(false);
  const onCloseRef = React.useRef(onClose);
  React.useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);
  // Свайп вниз по ручке закрывает нижнюю шторку: панель едет за пальцем, дальше 96px закрывается.
  const drag = React.useRef<{ y: number; dy: number } | null>(null);
  const onHandleDown = (event: React.PointerEvent<HTMLDivElement>) => {
    drag.current = { y: event.clientY, dy: 0 };
    event.currentTarget.setPointerCapture(event.pointerId);
    if (panel.current) panel.current.style.animation = 'none';
  };
  const onHandleMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!drag.current || !panel.current) return;
    drag.current.dy = Math.max(0, event.clientY - drag.current.y);
    panel.current.style.transform = `translateY(${drag.current.dy}px)`;
  };
  const onHandleUp = () => {
    const state = drag.current;
    drag.current = null;
    if (!state || !panel.current) return;
    const panelEl = panel.current;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (state.dy > 96 || state.dy === 0) {
      // Закрытие свайпом доигрывает анимацией до края, а не исчезает на месте.
      if (reduced || state.dy === 0) {
        onCloseRef.current();
        return;
      }
      panelEl.style.transition = 'transform 200ms cubic-bezier(0.32, 0.72, 0, 1)';
      panelEl.style.transform = 'translateY(100%)';
      window.setTimeout(() => onCloseRef.current(), 200);
      return;
    }
    // Недотянул до порога: панель плавно возвращается к ручке, а не прыгает.
    // Animation остаётся none до размонтирования: её снятие перезапустит
    // въездную анимацию с translateY(100%).
    if (!reduced) {
      panelEl.style.transition = 'transform 200ms cubic-bezier(0.2, 0.8, 0.2, 1)';
      window.setTimeout(() => {
        panelEl.style.transition = '';
      }, 220);
    }
    panelEl.style.transform = '';
  };
  const uid = React.useId();
  const titleId = `ui-drawer-title-${uid}`;
  const descriptionId = `ui-drawer-description-${uid}`;

  if (open && !wasOpen.current && typeof document !== 'undefined')
    lastFocused.current = document.activeElement as HTMLElement | null;
  wasOpen.current = open;

  React.useEffect(() => {
    if (!open) return;
    const unlock = lockScroll();
    const unregister = registerOverlay((event) => {
      event.preventDefault();
      onCloseRef.current();
    });
    const frame = window.requestAnimationFrame(() => panel.current?.focus({ preventScroll: true }));

    return () => {
      window.cancelAnimationFrame(frame);
      unregister();
      unlock();
      restoreFocus(lastFocused.current);
      lastFocused.current = null;
    };
  }, [open]);

  React.useEffect(() => {
    if (!open) return;
    const onKeydown = (event: KeyboardEvent) => trapTab(event, panel.current);
    document.addEventListener('keydown', onKeydown);
    return () => document.removeEventListener('keydown', onKeydown);
  }, [open]);

  if (!open) return null;

  return (
    <>
      <style>{DRAWER_CSS}</style>
      <div className="fixed inset-0 z-modal">
        <button
          type="button"
          tabIndex={-1}
          aria-label={closeLabel}
          className="ui-scrim-fade absolute inset-0 h-full w-full cursor-default bg-scrim backdrop-blur-sm"
          onClick={onClose}
        />
        <section
          ref={panel}
          role="dialog"
          aria-modal="true"
          aria-labelledby={title ? titleId : undefined}
          aria-describedby={description ? descriptionId : undefined}
          tabIndex={-1}
          className={cn(
            'ui-drawer absolute',
            // Нижняя шторка: на телефоне меню тянется к большому пальцу, а не к краю экрана.
            side === 'bottom'
              ? 'inset-x-0 bottom-0 flex max-h-[85dvh] flex-col overflow-hidden rounded-t-2xl border border-b-0 max-sm:rounded-t-[28px]'
              : cn(
                  'inset-y-0 max-w-md overflow-y-auto',
                  side === 'left' ? 'start-0 border-e' : 'end-0 border-s',
                ),
            'w-full border-line bg-canvas text-ink shadow-overlay outline-none',
            PAD.dialog,
            className,
          )}
          style={
            {
              '--ui-drawer-from':
                side === 'bottom'
                  ? 'translateY(100%)'
                  : side === 'left'
                    ? 'translateX(-100%)'
                    : 'translateX(100%)',
            } as React.CSSProperties
          }
        >
          {side === 'bottom' ? (
            // Ручка по Material 3: тап или свайп вниз закрывает шторку. Зона 48px, полоска 4px.
            <div
              aria-hidden
              className="sticky top-0 z-10 flex h-8 shrink-0 cursor-grab touch-none justify-center bg-canvas pt-3 active:cursor-grabbing"
              onPointerDown={onHandleDown}
              onPointerMove={onHandleMove}
              onPointerUp={onHandleUp}
              onPointerCancel={onHandleUp}
            >
              <span className="h-1 w-8 rounded-full bg-line-strong" />
            </div>
          ) : null}
          <IconButton
            label={closeLabel}
            variant="ghost"
            size="sm"
            tooltipText=""
            // У нижней шторки ручка свайпа — полноширинный sticky z-10 с фоном на h-8:
            // она перекрывала крестик на top-3 (крестик был скрыт под ней, а тап уходил
            // в ручку). Ставим крестик ниже ручки, выше неё по z и с видимым кругом.
            className={cn(
              'absolute end-3 z-20 border border-line-control bg-surface',
              side === 'bottom' ? 'top-9' : 'top-3',
            )}
            onClick={onClose}
          >
            <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path
                d="m6 6 12 12M18 6 6 18"
                stroke="currentColor"
                strokeWidth="1.7"
                strokeLinecap="round"
              />
            </svg>
          </IconButton>

          {title ? (
            <h2 id={titleId} className={cn('pr-16', FONT.dialogTitle)}>
              {title}
            </h2>
          ) : null}
          {description ? (
            <p id={descriptionId} className="mt-1.5 text-xs leading-relaxed text-ink-soft">
              {description}
            </p>
          ) : null}

          <div className={side === 'bottom' ? 'min-h-0 flex-1 overflow-y-auto' : 'mt-4'}>
            {children}
          </div>
        </section>
      </div>
    </>
  );
}
