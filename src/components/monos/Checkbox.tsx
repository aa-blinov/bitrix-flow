'use client';

import * as React from 'react';
import { cn } from '@/lib/utils';

/**
 * Галка с настоящим полем ввода под ней. Сам квадрат 16px, строка 24px
 * (44px на телефоне), подпись приходит через children.
 */
export type CheckboxProps = Omit<React.ComponentProps<'input'>, 'type'> & {
  checked?: boolean;
  indeterminate?: boolean;
  /** Имя для элемента без видимой подписи. */
  ariaLabel?: string;
};

export function Checkbox({
  className,
  checked,
  indeterminate = false,
  disabled = false,
  id,
  ariaLabel,
  children,
  onChange,
  ...props
}: CheckboxProps) {
  const fallbackId = `ui-checkbox-${React.useId()}`;
  const fieldId = id || fallbackId;
  const input = React.useRef<HTMLInputElement | null>(null);
  const [mixed, setMixed] = React.useState(indeterminate);

  React.useEffect(() => {
    setMixed(indeterminate);
    if (input.current) input.current.indeterminate = indeterminate;
  }, [indeterminate]);

  return (
    <label
      htmlFor={fieldId}
      className={cn(
        // min-w-11: одиночная галка без подписи иначе остаётся полосой 16px шириной,
        // по которой пальцем не попасть, хотя высотой строка уже 44px.
        'group inline-flex min-h-6 min-w-11 select-none items-center justify-center gap-2.5 max-sm:min-h-11 touch:min-h-11',
        disabled ? 'cursor-not-allowed' : 'cursor-pointer',
        className,
      )}
    >
      <span className="relative inline-flex h-4 w-4 items-center justify-center">
        <input
          ref={input}
          id={fieldId}
          type="checkbox"
          aria-label={ariaLabel || undefined}
          checked={checked}
          disabled={disabled}
          className="peer absolute inset-0 m-0 h-full w-full cursor-pointer appearance-none rounded-ui border border-line-control bg-canvas transition-colors duration-fast checked:border-accent-text checked:bg-accent-text forced-colors:border-[CanvasText] forced-colors:checked:border-[Highlight] forced-colors:checked:bg-[Highlight] group-hover:border-line-strong disabled:cursor-not-allowed disabled:border-line disabled:bg-surface disabled:checked:border-ink-muted disabled:checked:bg-ink-muted"
          data-slot="checkbox"
          {...props}
          onChange={(event) => {
            setMixed(false);
            onChange?.(event);
          }}
        />
        {mixed ? (
          <svg
            className="pointer-events-none absolute inset-0 m-auto h-3 w-3 text-canvas"
            viewBox="0 0 24 24"
            fill="none"
            aria-hidden="true"
          >
            <path d="M6 12h12" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
          </svg>
        ) : (
          <svg
            className="pointer-events-none absolute inset-0 m-auto h-3 w-3 text-canvas opacity-0 peer-checked:opacity-100"
            viewBox="0 0 24 24"
            fill="none"
            aria-hidden="true"
          >
            <polyline
              points="20 6 9 17 4 12"
              stroke="currentColor"
              strokeWidth="3"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        )}
      </span>
      <span
        className={`text-xs transition-colors duration-fast group-hover:text-ink ${disabled ? 'text-ink-muted' : 'text-ink-soft'}`}
        dir="auto"
      >
        {children}
      </span>
    </label>
  );
}
