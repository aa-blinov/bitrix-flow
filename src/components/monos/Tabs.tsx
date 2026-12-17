'use client';

import * as React from 'react';
import { cn } from '@/lib/utils';

export type TabItem = {
  id: string;
  label: string;
  disabled?: boolean;
};

export type TabsProps = {
  items: TabItem[];
  /** Выбранная вкладка. Если не задана, компонент выбирает первую доступную сам. */
  value?: string;
  onChange?: (value: string, meta?: { keyboard?: boolean }) => void;
  label?: string;
  variant?: 'line' | 'pill';
  /** Содержимое панели; получает id активной вкладки. */
  panel?: (active: string) => React.ReactNode;
  className?: string;
  /** Вернуть фокус на активную вкладку после монтирования (переход вида пересоздаёт вкладки). */
  autoFocus?: boolean;
  /** Стабильный префикс id вкладок, чтобы внешняя панель могла сослаться на активную. */
  idPrefix?: string;
  /** id внешней панели вида: вкладки свяжутся с ней через aria-controls. */
  panelId?: string;
};

/**
 * Список вкладок по WAI-ARIA: в порядке табуляции только активная вкладка,
 * стрелки и Home/End переключают. Панель рисуется, когда передан `panel`.
 */
export function Tabs({
  items,
  value,
  onChange,
  label = '',
  variant = 'line',
  panel,
  className,
  autoFocus = false,
  idPrefix,
  panelId: externalPanelId,
}: TabsProps) {
  const controlled = value !== undefined;
  const [internal, setInternal] = React.useState('');
  const generatedId = React.useId();
  const baseId = idPrefix || generatedId;
  const panelElementId = externalPanelId || `${baseId}-panel`;
  const listEl = React.useRef<HTMLDivElement | null>(null);
  const focusPending = React.useRef(false);

  const enabled = React.useMemo(() => items.filter((item) => !item.disabled), [items]);

  const requested = controlled ? value : internal;
  // Запрошенной вкладки может не оказаться: тогда берём первую доступную,
  // как это делал набор.
  const active = enabled.some((item) => item.id === requested) ? requested : (enabled[0]?.id ?? '');

  const select = React.useCallback(
    (item: TabItem, keyboard = false) => {
      if (item.disabled || item.id === active) return;
      if (!controlled) setInternal(item.id);
      onChange?.(item.id, keyboard ? { keyboard: true } : undefined);
    },
    [active, controlled, onChange],
  );

  // Лента прокручивается внутри себя: выбранная вкладка (новый дашборд, ссылка
  // с ?d=) иначе оставалась за краем, и было не видно, какой экран открыт.
  React.useEffect(() => {
    listEl.current
      ?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [active, items.length]);

  // После переключения с клавиатуры фокус должен остаться на активной вкладке.
  React.useEffect(() => {
    if (!focusPending.current) return;
    focusPending.current = false;
    listEl.current?.querySelector<HTMLElement>('[role="tab"][tabindex="0"]')?.focus();
  }, [active]);

  // Вкладки проекта живут внутри переключаемого вида и пересоздаются при смене
  // вида: после стрелок новый экземпляр возвращает фокус на выбранную вкладку.
  React.useEffect(() => {
    if (!autoFocus) return;
    listEl.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus();
  }, [autoFocus]);

  const onKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, item: TabItem) => {
    const position = enabled.findIndex((entry) => entry.id === item.id);
    let next = position;
    const direction = getComputedStyle(event.currentTarget).direction;
    if (event.key === 'ArrowRight') next = position + (direction === 'rtl' ? -1 : 1);
    else if (event.key === 'ArrowLeft') next = position + (direction === 'rtl' ? 1 : -1);
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = enabled.length - 1;
    else return;
    event.preventDefault();
    if (!enabled.length) return;
    const wrapped = (next + enabled.length) % enabled.length;
    const target = enabled[wrapped];
    if (!target) return;
    focusPending.current = true;
    select(target, true);
  };

  const tabClass = (item: TabItem) => {
    const base =
      'inline-flex items-center whitespace-nowrap text-xs uppercase tracking-widest max-sm:min-h-11 max-sm:tracking-normal touch:min-h-11 transition-colors duration-fast disabled:cursor-not-allowed disabled:text-ink-muted';
    if (variant === 'pill') {
      return cn(
        'min-h-7 rounded-ui px-3 max-sm:px-2',
        base,
        active === item.id ? 'bg-canvas text-ink shadow-rest' : 'text-ink-soft hover:text-ink',
      );
    }
    return cn(
      'relative px-0.5 pb-2 pt-1',
      base,
      active === item.id ? 'font-bold text-ink' : 'text-ink-faint hover:text-ink',
    );
  };

  return (
    // min-w-0: во flex-строке обёртка иначе растёт по содержимому, max-w-full
    // списка считается уже от неё, и десяток вкладок распирал страницу шире экрана.
    <div className={cn('min-w-0 max-w-full', className)}>
      <div
        ref={listEl}
        role="tablist"
        aria-label={label || undefined}
        className={
          variant === 'pill'
            ? 'inline-flex max-w-full flex-wrap overflow-y-hidden rounded-ui border border-line-control bg-surface p-0.5 max-sm:w-full sm:flex-nowrap sm:overflow-x-auto'
            : 'flex max-w-full gap-2 overflow-x-auto overflow-y-hidden border-b border-line sm:gap-6'
        }
      >
        {items.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            id={`${baseId}-tab-${item.id}`}
            aria-selected={active === item.id}
            aria-controls={panel || externalPanelId ? panelElementId : undefined}
            tabIndex={active === item.id ? 0 : -1}
            disabled={item.disabled}
            className={tabClass(item)}
            onClick={() => select(item)}
            onKeyDown={(event) => onKeyDown(event, item)}
          >
            {item.label}
            {variant !== 'pill' && active === item.id ? (
              <span className="absolute inset-x-0 bottom-0 h-0.5 bg-ink" aria-hidden="true" />
            ) : null}
          </button>
        ))}
      </div>

      {panel ? (
        <div
          role="tabpanel"
          id={panelElementId}
          aria-labelledby={`${baseId}-tab-${active}`}
          tabIndex={0}
          className="mt-4 rounded-ui outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
        >
          {panel(active)}
        </div>
      ) : null}
    </div>
  );
}
