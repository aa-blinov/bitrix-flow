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
  size?: 'sm' | 'md';
  disabled?: boolean;
  className?: string;
};

const SIZES: Record<'sm' | 'md', string> = {
  sm: 'min-h-7 px-2 text-whisper touch:min-h-11',
  md: 'min-h-8 px-3 text-xs touch:min-h-11',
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
  disabled = false,
  className,
}: SegmentedControlProps) {
  const [internal, setInternal] = React.useState('');
  const controlled = value !== undefined;
  const current = controlled ? value : internal;

  const pick = (option: SegmentedOption) => {
    if (disabled || option.disabled || option.value === current) return;
    if (!controlled) setInternal(option.value);
    onChange?.(option.value);
  };

  return (
    <div
      role="group"
      aria-label={label || undefined}
      className={cn(
        // Ни прокрутки, ни обрезки: в узкой ячейке таблицы ряд сжимается, а не уезжает.
        'inline-flex min-w-0 max-w-full rounded-ui border border-line-control bg-surface p-0.5 max-sm:min-h-11 touch:h-11',
        className,
      )}
    >
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={current === option.value}
          disabled={disabled || option.disabled}
          onClick={() => pick(option)}
          className={cn(
            // flex-auto, а не flex-1: база по содержимому, иначе в непротянутом ряду
            // подпись обрезалась по краю выделенного сегмента.
            'relative inline-flex h-full min-w-0 flex-auto items-center justify-center overflow-hidden rounded-ui whitespace-nowrap uppercase tracking-widest transition-colors duration-fast disabled:cursor-not-allowed disabled:text-ink-muted',
            SIZES[size] || SIZES.md,
            current === option.value
              ? 'text-ink forced-colors:outline forced-colors:outline-2 forced-colors:-outline-offset-2 forced-colors:outline-[Highlight]'
              : 'text-ink-soft hover:text-ink',
          )}
        >
          {current === option.value && (
            <span
              aria-hidden="true"
              className="absolute inset-0 rounded-ui bg-canvas shadow-[inset_0_0_0_1px_var(--ui-line-control)]"
            />
          )}
          <span className="relative">{option.label ?? option.value}</span>
        </button>
      ))}
    </div>
  );
}
