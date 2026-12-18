'use client';

import * as React from 'react';
import { cn } from '@/lib/utils';

export type BackButtonProps = Omit<React.ComponentProps<'button'>, 'href' | 'ref'> & {
  ref?: React.Ref<HTMLButtonElement | HTMLAnchorElement>;
  label?: string;
  /** Ссылка вместо кнопки: хост решает, куда ведёт возврат. */
  href?: string;
  target?: string;
  rel?: string;
};

/** Путь назад: шеврон и слово одной тихой кнопкой. */
export function BackButton({
  label = 'Back',
  href,
  target,
  rel,
  disabled = false,
  className,
  children,
  onClick,
  ref,
  ...props
}: BackButtonProps) {
  const isLink = href != null;
  const linkRel = rel ?? (target === '_blank' ? 'noopener noreferrer' : undefined);
  const shared = {
    className: cn(
      'inline-flex min-h-9 touch:min-h-11 items-center gap-1.5 rounded-ui px-2.5 text-sm font-semibold transition-colors duration-fast focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ui-focus)]',
      disabled
        ? 'cursor-not-allowed text-ink-muted'
        : 'text-ink-soft hover:bg-surface hover:text-ink',
      className,
    ),
  };

  const content = (
    <>
      <svg
        className="h-4 w-4 shrink-0 rtl:rotate-180"
        viewBox="0 0 24 24"
        fill="none"
        aria-hidden="true"
      >
        <path
          d="m14.5 5.5-6 6.5 6 6.5"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      <span>{children ?? label}</span>
    </>
  );

  if (isLink) {
    return (
      <a
        {...(shared as unknown as React.AnchorHTMLAttributes<HTMLAnchorElement>)}
        {...(props as unknown as React.AnchorHTMLAttributes<HTMLAnchorElement>)}
        ref={ref as React.Ref<HTMLAnchorElement>}
        href={disabled ? undefined : href}
        target={disabled ? undefined : target}
        rel={disabled ? undefined : linkRel}
        role={disabled ? 'link' : undefined}
        aria-disabled={disabled ? 'true' : undefined}
        tabIndex={disabled ? -1 : undefined}
        onClick={(event) => {
          if (disabled) {
            event.preventDefault();
            event.stopPropagation();
            return;
          }
          onClick?.(event as unknown as React.MouseEvent<HTMLButtonElement>);
        }}
      >
        {content}
      </a>
    );
  }

  return (
    <button
      {...shared}
      {...(props as React.ButtonHTMLAttributes<HTMLButtonElement>)}
      ref={ref as React.Ref<HTMLButtonElement>}
      type="button"
      disabled={disabled}
      onClick={onClick}
    >
      {content}
    </button>
  );
}
