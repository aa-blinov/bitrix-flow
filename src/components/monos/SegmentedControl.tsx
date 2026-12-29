'use client';

import * as React from 'react';
import { cn } from '@/lib/utils';

export type SegmentedOption = {
  value: string;
  label: string;
  disabled?: boolean;
};

export type SegmentedControlProps = {
  options: SegmentedOption[];
  value?: string;
  onChange?: (value: string) => void;
  label?: string;
  size?: 'sm' | 'md' | 'lg';
  /** `pill` — переключатель входа: дорожка на surface-2 и нажатый сегмент залит ink. */
  variant?: 'line' | 'pill';
  /** Длинные подписи переносятся, а сегменты сжимаются под ширину ряда. */
  wrap?: boolean;
  /** Ряд занимает всю доступную ширину. */
  full?: boolean;
  disabled?: boolean;
  className?: string;
};

const SIZES: Record<'sm' | 'md' | 'lg', string> = {
  sm: 'px-2.5 text-whisper',
  md: 'px-3 text-xs',
  lg: 'px-3.5 text-xs',
};

const HEIGHTS: Record<'sm' | 'md' | 'lg', string> = {
  sm: 'h-7',
  md: 'h-9',
  lg: 'h-11',
};

const MIN_HEIGHTS: Record<'sm' | 'md' | 'lg', string> = {
  sm: 'min-h-7',
  md: 'min-h-9',
  lg: 'min-h-11',
};

/**
 * Ряд вариантов, из которых нажат один. Это группа кнопок, а не вкладки:
 * выбор меняет настройку, а не страницу.
 */
export function SegmentedControl({
  options,
  value,
  onChange,
  label,
  size = 'md',
  variant = 'line',
  wrap = false,
  full = false,
  disabled = false,
  className,
}: SegmentedControlProps) {
  const [internal, setInternal] = React.useState('');
  const controlled = value !== undefined;
  const current = controlled ? value : internal;
  const pill = variant === 'pill';

  const pick = (option: SegmentedOption) => {
    if (disabled || option.disabled || option.value === current) return;
    if (!controlled) setInternal(option.value);
    onChange?.(option.value);
  };

  return (
    <div
      data-slot="segmented"
      role="group"
      aria-label={label || undefined}
      className={cn(
        // Ни прокрутки, ни обрезки: в узкой ячейке таблицы ряд сжимается, а не уезжает.
        'inline-flex min-w-0 max-w-full border p-0.5 max-sm:flex max-sm:w-full',
        pill
          ? 'rounded-full border-line bg-surface-2'
          : 'rounded-ui border-line-control bg-surface',
        wrap
          ? cn('max-w-full', MIN_HEIGHTS[size] || MIN_HEIGHTS.md, 'touch:min-h-11')
          : cn(HEIGHTS[size] || HEIGHTS.md, 'max-sm:h-11 touch:h-11'),
        full && 'w-full',
        className,
      )}
    >
      {options.map((option) => {
        const active = current === option.value;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={active}
            disabled={disabled || option.disabled}
            onClick={() => pick(option)}
            className={cn(
              // flex-auto, а не flex-1: база по содержимому, иначе в непротянутом ряду
              // подпись обрезалась по краю выделенного сегмента.
              'relative inline-flex min-w-0 flex-auto items-center justify-center transition-colors duration-fast focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--ui-focus)] disabled:cursor-not-allowed disabled:text-ink-muted',
              wrap ? '' : 'h-full',
              pill ? 'rounded-full' : 'rounded-[calc(var(--ui-radius)-2px)]',
              wrap
                ? 'whitespace-normal break-words py-1 text-center leading-tight'
                : 'whitespace-nowrap uppercase tracking-widest',
              full && 'flex-1',
              SIZES[size] || SIZES.md,
              active
                ? pill
                  ? 'font-bold text-canvas'
                  : 'font-bold text-ink forced-colors:outline forced-colors:outline-2 forced-colors:-outline-offset-2 forced-colors:outline-[Highlight]'
                : 'text-ink-soft hover:text-ink',
            )}
          >
            {active ? (
              <span
                aria-hidden="true"
                className={cn(
                  'absolute inset-0',
                  pill
                    ? 'rounded-full bg-ink'
                    : 'rounded-[calc(var(--ui-radius)-2px)] bg-[color-mix(in_srgb,var(--ui-accent)_12%,transparent)] shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--ui-accent)_45%,transparent)]',
                )}
              />
            ) : null}
            <span className="relative">{option.label ?? option.value}</span>
          </button>
        );
      })}
    </div>
  );
}
