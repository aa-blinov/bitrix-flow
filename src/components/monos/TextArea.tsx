'use client';

import * as React from 'react';
import { cn } from '@/lib/utils';
import type { FieldSize, FieldVariant } from './TextField';

/** Многострочное поле с тем же ритмом подписи, подсказки и ошибки, что у TextField. */
export type TextAreaProps = React.ComponentProps<'textarea'> & {
  label?: string;
  hint?: string;
  error?: string;
  variant?: FieldVariant;
  size?: FieldSize;
  className?: string;
};

export function TextArea({
  label,
  hint,
  error,
  variant = 'underline',
  size = 'md',
  className,
  id,
  rows = 4,
  ...props
}: TextAreaProps) {
  const fallbackId = `ui-textarea-${React.useId()}`;
  const fieldId = id || fallbackId;
  const describedBy = error ? `${fieldId}-error` : hint ? `${fieldId}-hint` : undefined;

  const shape =
    variant === 'boxed'
      ? `rounded-ui border bg-surface px-3 py-2 ${
          error
            ? 'border-danger focus:border-danger focus:shadow-[0_0_0_1px_var(--ui-danger)]'
            : 'border-line-control focus:border-ink focus:shadow-[0_0_0_1px_var(--ui-ink)] forced-colors:border-[CanvasText]'
        }`
      : `border-b bg-transparent px-1 py-2 ${
          error
            ? 'border-danger focus:border-danger focus:shadow-[0_1px_0_0_var(--ui-danger)]'
            : 'border-line-control focus:border-ink focus:shadow-[0_1px_0_0_var(--ui-ink)] forced-colors:border-[CanvasText]'
        }`;
  const resize = Number(rows) <= 2 ? 'resize-none overflow-y-auto' : 'resize-y';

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
      <textarea
        id={fieldId}
        rows={rows}
        aria-invalid={error ? 'true' : undefined}
        aria-describedby={describedBy}
        className={cn(
          'block w-full leading-normal text-ink outline-none transition-colors duration-fast placeholder:text-ink-faint disabled:cursor-not-allowed disabled:border-line disabled:text-ink-muted disabled:placeholder:text-ink-muted touch:min-h-11',
          size === 'sm' ? 'text-xs' : 'text-sm',
          'max-sm:text-[16px]',
          resize,
          shape,
        )}
        data-slot="textarea"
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
