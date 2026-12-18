'use client';

import * as React from 'react';
import { cn } from '@/lib/utils';

export type SwitchProps = Omit<React.ComponentProps<'button'>, 'onChange' | 'checked'> & {
  checked?: boolean;
  onChange?: (checked: boolean) => void;
  name?: string;
  formValue?: string;
};

/**
 * Переключатель: управляет вся строка, подпись — её доступное имя.
 */
export function Switch({
  checked,
  onChange,
  disabled = false,
  className,
  children,
  name,
  formValue = 'on',
  ...props
}: SwitchProps) {
  const [internal, setInternal] = React.useState(false);
  const controlled = checked !== undefined;
  const value = controlled ? checked : internal;

  const toggle = () => {
    if (disabled) return;
    const next = !value;
    if (!controlled) setInternal(next);
    onChange?.(next);
  };

  return (
    <>
      <button
        type="button"
        role="switch"
        aria-checked={value}
        disabled={disabled}
        onClick={toggle}
        className={cn(
          'group inline-flex min-h-6 items-center gap-2.5 text-left max-sm:min-h-11 touch:min-h-11',
          disabled ? 'cursor-not-allowed' : 'cursor-pointer',
          className,
        )}
        {...props}
      >
        <span
          className={cn(
            'relative inline-flex h-5 w-9 shrink-0 items-center rounded-ui border px-0.5 transition-colors duration-fast forced-colors:border-[CanvasText]',
            disabled
              ? 'justify-start border-line bg-surface'
              : value
                ? 'justify-end border-accent-text bg-accent-text forced-colors:border-[Highlight] forced-colors:bg-[Highlight]'
                : 'justify-start border-line-control bg-surface-2',
          )}
        >
          <span
            className={cn(
              'inline-block h-4 w-4 rounded-ui shadow-rest transition-colors duration-fast forced-colors:bg-[CanvasText]',
              disabled
                ? 'bg-ink-muted'
                : value
                  ? 'bg-canvas forced-colors:bg-[HighlightText]'
                  : 'bg-ink-soft',
            )}
          />
        </span>
        <span
          className={`text-xs transition-colors duration-fast group-hover:text-ink ${disabled ? 'text-ink-muted' : 'text-ink-soft'}`}
        >
          {children}
        </span>
      </button>
      {name && value ? (
        <input type="hidden" name={name} value={formValue} disabled={disabled} />
      ) : null}
    </>
  );
}
