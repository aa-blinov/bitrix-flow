'use client';

import * as React from 'react';
import { ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils';
import { registerOverlay } from './overlay-stack';

export type PopoverProps = {
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Якорь. Если его нет, компонент рисует свою кнопку. */
  trigger?: React.ReactElement;
  placement?: 'top' | 'bottom' | 'left' | 'right';
  /**
   * К какому краю кнопки прижать панель: start к верхнему или левому, end к нижнему или
   * правому. Боковой панели у низа экрана нужен end, иначе она уходит за нижний край.
   */
  align?: 'start' | 'end';
  /** Доступное имя панели. */
  label?: string;
  className?: string;
  /** Для самой панели: ширина и отступы, если списку внутри нужны свои. */
  panelClassName?: string;
  children?: React.ReactNode;
};

/** То, что триггер получает при клонировании. */
type TriggerProps = {
  id?: string;
  onClick?: (event: React.MouseEvent<HTMLElement>) => void;
  'aria-haspopup'?: React.AriaAttributes['aria-haspopup'];
  'aria-expanded'?: React.AriaAttributes['aria-expanded'];
  'aria-controls'?: React.AriaAttributes['aria-controls'];
  ref?: React.Ref<HTMLElement>;
};

const POSITIONS: Record<'top' | 'bottom' | 'left' | 'right', string> = {
  top: 'bottom-full mb-2',
  bottom: 'top-full mt-2',
  left: 'right-full mr-2',
  right: 'left-full ml-2',
};

// Зазор между триггером и панелью.
const GAP = 8;

const OPPOSITE: Record<'top' | 'bottom' | 'left' | 'right', 'top' | 'bottom' | 'left' | 'right'> = {
  top: 'bottom',
  bottom: 'top',
  left: 'right',
  right: 'left',
};

/**
 * Панель с произвольным содержимым, привязанная к кнопке. Это не модальное
 * окно: фокус внутри неё не заперт. Закрывается по Escape и по клику мимо,
 * а если снизу не хватает места — переворачивается над кнопкой.
 */
export function Popover({
  open,
  onOpenChange,
  trigger,
  placement = 'bottom',
  align = 'start',
  label,
  className,
  panelClassName,
  children,
}: PopoverProps) {
  const controlled = open !== undefined;
  const [internal, setInternal] = React.useState(false);
  const isOpen = controlled ? open : internal;

  const anchor = React.useRef<HTMLDivElement | null>(null);
  const triggerEl = React.useRef<HTMLElement | null>(null);
  const panelEl = React.useRef<HTMLDivElement | null>(null);
  const [flipped, setFlipped] = React.useState(false);
  const [shiftX, setShiftX] = React.useState(0);

  const panelId = `ui-popover-${React.useId()}`;
  const triggerId = trigger
    ? (trigger as React.ReactElement<TriggerProps>).props.id || `${panelId}-trigger`
    : `${panelId}-trigger`;

  const setOpen = React.useCallback(
    (next: boolean) => {
      if (!controlled) setInternal(next);
      onOpenChange?.(next);
    },
    [controlled, onOpenChange],
  );

  const triggerNode = React.useCallback((): HTMLElement | null => {
    return (
      triggerEl.current ??
      anchor.current?.querySelector<HTMLElement>('button, [tabindex="0"], a[href]') ??
      null
    );
  }, []);

  const close = React.useCallback(
    (returnFocus: boolean) => {
      setOpen(false);
      setFlipped(false);
      if (returnFocus) triggerNode()?.focus();
    },
    [setOpen, triggerNode],
  );

  const toggle = React.useCallback(() => {
    if (isOpen) close(false);
    else setOpen(true);
  }, [close, isOpen, setOpen]);

  // Места сверху или снизу может не хватить — тогда панель переворачивается.
  // Если не хватает с обеих сторон, панель остаётся на более просторной
  // стороне и ограничивается её высотой: раньше переворот уносил панель
  // целиком за экран (фильтры у верхней строки таблицы).
  const [clampHeight, setClampHeight] = React.useState<number | null>(null);
  React.useEffect(() => {
    if (!isOpen) {
      setFlipped(false);
      setClampHeight(null);
      setShiftX(0);
      return;
    }
    const trigger = triggerNode();
    const panel = panelEl.current;
    if (!trigger || !panel) return;
    const rect = trigger.getBoundingClientRect();
    const panelRect = panel.getBoundingClientRect();
    const edge = 8;
    setShiftX(
      panelRect.left < edge
        ? edge - panelRect.left
        : panelRect.right > window.innerWidth - edge
          ? window.innerWidth - edge - panelRect.right
          : 0,
    );
    if (placement === 'bottom' || placement === 'top') {
      const below = window.innerHeight - rect.bottom - GAP;
      const above = rect.top - GAP;
      const wanted = panel.offsetHeight;
      const preferred: 'bottom' | 'top' =
        placement === 'bottom'
          ? below >= above
            ? 'bottom'
            : 'top'
          : above >= below
            ? 'top'
            : 'bottom';
      setFlipped(preferred !== placement);
      const space = preferred === 'bottom' ? below : above;
      setClampHeight(space < wanted ? space : null);
    } else if (placement === 'left') {
      setFlipped(rect.left - panel.offsetWidth - 8 < 0);
    } else {
      setFlipped(rect.right + panel.offsetWidth + 8 > window.innerWidth);
    }
  }, [isOpen, placement, triggerNode]);

  React.useEffect(() => {
    if (!isOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Element;
      const owner = target
        .closest?.('[data-ui-portal-owner]')
        ?.getAttribute('data-ui-portal-owner');
      if (!anchor.current?.contains(target) && owner !== panelId) close(false);
    };
    const unregister = registerOverlay((event) => {
      event.preventDefault();
      close(true);
    });
    window.addEventListener('pointerdown', onPointerDown);
    return () => {
      unregister();
      window.removeEventListener('pointerdown', onPointerDown);
    };
  }, [close, isOpen, panelId]);

  const originalRef = trigger ? (trigger as React.ReactElement<TriggerProps>).props.ref : undefined;

  // Свой `ref` триггера не теряем.
  const composedRef = React.useCallback(
    (node: HTMLElement | null) => {
      triggerEl.current = node;
      if (typeof originalRef === 'function') originalRef(node);
      else if (originalRef) originalRef.current = node;
    },
    [originalRef],
  );

  const triggerButton = trigger ? (
    React.cloneElement(trigger as React.ReactElement<TriggerProps>, {
      id: triggerId,
      onClick: (event: React.MouseEvent<HTMLElement>) => {
        (trigger as React.ReactElement<TriggerProps>).props.onClick?.(event);
        toggle();
      },
      'aria-haspopup': 'dialog',
      'aria-expanded': isOpen,
      'aria-controls': isOpen ? panelId : undefined,
      ref: composedRef,
    })
  ) : (
    <button
      id={triggerId}
      type="button"
      aria-haspopup="dialog"
      aria-expanded={isOpen}
      aria-controls={isOpen ? panelId : undefined}
      onClick={toggle}
      className="inline-flex min-h-9 items-center gap-2 rounded-ui px-3 text-sm max-sm:min-h-11 touch:min-h-11 text-ink-soft transition-colors duration-fast hover:text-ink"
    >
      Open
      <ChevronDown
        className={cn('h-3.5 w-3.5 transition-transform duration-fast', isOpen && 'rotate-180')}
        strokeWidth={1.7}
        aria-hidden="true"
      />
    </button>
  );

  const actualPlacement = flipped ? OPPOSITE[placement] : placement;
  const side = actualPlacement === 'left' || actualPlacement === 'right';
  const alignClass = side
    ? align === 'end'
      ? 'bottom-0'
      : 'top-0'
    : align === 'end'
      ? 'right-0'
      : 'left-0';

  return (
    <div
      ref={anchor}
      data-ui-popover-id={panelId}
      className={cn('relative inline-block', className)}
      onBlur={(event) => {
        const next = event.relatedTarget as Element | null;
        if (next?.closest?.(`[data-ui-portal-owner="${panelId}"]`)) return;
        if (!event.currentTarget.contains(next)) close(false);
      }}
    >
      {triggerButton}

      {isOpen ? (
        <div
          ref={panelEl}
          id={panelId}
          role="dialog"
          aria-label={label}
          aria-labelledby={label ? undefined : triggerId}
          tabIndex={-1}
          style={
            clampHeight || shiftX
              ? { maxHeight: clampHeight ?? undefined, transform: `translateX(${shiftX}px)` }
              : undefined
          }
          className={cn(
            'animate-fade-in absolute z-menu max-h-[min(24rem,calc(100dvh-6rem))] max-w-[calc(100vw-2rem)] overflow-y-auto rounded-ui border border-line bg-canvas p-4 shadow-overlay',
            'w-72',
            POSITIONS[actualPlacement],
            alignClass,
            panelClassName,
          )}
        >
          {children}
        </div>
      ) : null}
    </div>
  );
}
