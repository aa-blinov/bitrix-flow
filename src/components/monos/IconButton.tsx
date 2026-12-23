'use client';

import * as React from 'react';
import { cn } from '@/lib/utils';
import { Tooltip } from './Tooltip';

export type IconButtonVariant = 'outline' | 'ghost';
export type IconButtonSize = 'sm' | 'md' | 'lg' | 'xl';

const SIZES: Record<IconButtonSize, string> = {
  sm: 'h-7 w-7',
  md: 'h-9 w-9',
  lg: 'h-11 w-11',
  xl: 'h-16 w-16',
};

const VARIANTS: Record<IconButtonVariant, string> = {
  outline:
    'border border-line-control text-ink-soft hover:border-ink-faint hover:text-ink forced-colors:border-[CanvasText]',
  ghost: 'text-ink-soft hover:bg-surface hover:text-ink',
};

/** Кнопка без подписи. Имя всегда живёт в `label`, подсказка его повторяет. */
export type IconButtonProps = Omit<React.ComponentProps<'button'>, 'href' | 'ref'> & {
  ref?: React.Ref<HTMLButtonElement | HTMLAnchorElement>;
  label: string;
  tooltipText?: string;
  variant?: IconButtonVariant;
  size?: IconButtonSize;
  pressed?: boolean;
  bare?: boolean;
  /** Круглая форма вместо общего радиуса. */
  round?: boolean;
  href?: string | null;
  target?: string;
  rel?: string;
};

export function IconButton({
  className,
  label,
  tooltipText,
  variant = 'outline',
  size = 'md',
  type = 'button',
  disabled = false,
  pressed,
  bare = false,
  round = false,
  href,
  target,
  rel,
  children,
  ref,
  ...props
}: IconButtonProps) {
  const tip = tooltipText === undefined ? label : tooltipText;
  const isLink = href != null;
  const shape = round ? 'rounded-full' : 'rounded-ui';
  const linkRel = rel ?? (target === '_blank' ? 'noopener noreferrer' : undefined);
  const guardClick = (event: React.MouseEvent) => {
    if (!(isLink && disabled)) return;
    event.preventDefault();
    event.stopPropagation();
  };
  const base = bare
    ? `inline-flex items-center justify-center ${shape} transition-colors duration-fast disabled:cursor-not-allowed disabled:text-ink-muted`
    : `inline-flex items-center justify-center ${shape} transition-colors duration-fast disabled:cursor-not-allowed disabled:border-line disabled:text-ink-muted disabled:hover:border-line disabled:hover:bg-transparent disabled:hover:text-ink-muted max-sm:h-11 max-sm:w-11 touch:h-11 touch:w-11`;
  const shared = {
    'aria-label': label,
    className: cn(
      base,
      bare ? '' : SIZES[size] || SIZES.md,
      bare ? '' : VARIANTS[variant] || VARIANTS.outline,
      !bare && pressed
        ? 'bg-[color-mix(in_srgb,var(--ui-accent)_12%,transparent)] text-ink forced-colors:bg-[Highlight] forced-colors:text-[HighlightText]'
        : '',
      isLink && disabled ? 'cursor-not-allowed border-line text-ink-muted' : '',
      className,
    ),
    'data-slot': 'icon-button',
    ...props,
    onClickCapture: guardClick,
  };
  const control = isLink ? (
    <a
      {...(shared as unknown as React.AnchorHTMLAttributes<HTMLAnchorElement>)}
      ref={ref as React.Ref<HTMLAnchorElement>}
      href={disabled ? undefined : href}
      target={disabled ? undefined : target}
      rel={disabled ? undefined : linkRel}
      role={disabled ? 'link' : undefined}
      tabIndex={disabled ? -1 : undefined}
      aria-disabled={disabled ? 'true' : undefined}
    >
      {children}
    </a>
  ) : (
    <button
      {...shared}
      ref={ref as React.Ref<HTMLButtonElement>}
      type={type}
      disabled={disabled}
      aria-pressed={pressed === undefined ? undefined : pressed}
    >
      {children}
    </button>
  );

  return <Tooltip text={tip}>{control}</Tooltip>;
}
