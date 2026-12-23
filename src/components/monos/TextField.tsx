'use client';

import * as React from 'react';
import { cn } from '@/lib/utils';

export type FieldVariant = 'underline' | 'boxed';
export type FieldSize = 'sm' | 'md' | 'lg';

const SIZES: Record<FieldSize, string> = {
  sm: 'h-7 text-xs',
  md: 'h-9 text-sm',
  lg: 'h-11 text-sm',
};

/**
 * Поле с подписью. `underline` — строка формы, `boxed` — отдельный предмет
 * для поиска. Высота задана ступенью, а не выведена из отступов, поэтому
 * `<input>` и `<select>` стоят на одной базовой линии.
 */
export type TextFieldProps = Omit<React.ComponentProps<'input'>, 'size'> & {
  label?: string;
  hint?: string;
  error?: string;
  variant?: FieldVariant;
  size?: FieldSize;
  /** Отступы вокруг всей группы (подпись, поле, подсказка). */
  className?: string;
};

export function TextField({
  label,
  hint,
  error,
  variant = 'underline',
  size = 'md',
  className,
  id,
  ...props
}: TextFieldProps) {
  const fallbackId = `ui-field-${React.useId()}`;
  const fieldId = id || fallbackId;
  const describedBy = error ? `${fieldId}-error` : hint ? `${fieldId}-hint` : undefined;

  const shape =
    variant === 'boxed'
      ? `rounded-ui border bg-surface px-3 ${
          error
            ? 'border-danger focus:border-danger focus:shadow-[0_0_0_1px_var(--ui-danger)]'
            : 'border-line-control focus:border-ink focus:shadow-[0_0_0_1px_var(--ui-ink)] forced-colors:border-[CanvasText]'
        }`
      : `border-b bg-transparent px-1 ${
          error
            ? 'border-danger focus:border-danger focus:shadow-[0_1px_0_0_var(--ui-danger)]'
            : 'border-line-control focus:border-ink focus:shadow-[0_1px_0_0_var(--ui-ink)] forced-colors:border-[CanvasText]'
        }`;

  return (
    <div className={className}>
      {label ? (
        <label
          htmlFor={fieldId}
          className="mb-1.5 block text-xs uppercase tracking-widest text-ink-soft"
        >
          {label}
          {props.required ? (
            <span className="text-danger-text" aria-hidden="true">
              {' '}
              *
            </span>
          ) : null}
        </label>
      ) : null}
      <input
        id={fieldId}
        aria-invalid={error ? 'true' : undefined}
        aria-describedby={describedBy}
        className={cn(
          'w-full text-ink outline-none transition-colors duration-fast placeholder:text-ink-faint disabled:cursor-not-allowed disabled:border-line disabled:text-ink-muted disabled:placeholder:text-ink-muted',
          SIZES[size],
          'max-sm:h-11 max-sm:text-[16px] touch:h-11',
          shape,
        )}
        data-slot="input"
        {...props}
      />
      {error ? (
        <p id={`${fieldId}-error`} className="mt-1.5 text-xs text-danger-text">
          {error}
        </p>
      ) : hint ? (
        <p id={`${fieldId}-hint`} className="mt-1.5 text-xs text-ink-faint">
          {hint}
        </p>
      ) : null}
    </div>
  );
}
