import * as React from 'react';
import { t } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { Spinner } from './Spinner';

export type ButtonVariant = 'primary' | 'secondary' | 'text' | 'quiet' | 'danger';
export type ButtonSize = 'sm' | 'md' | 'lg';

const SIZES: Record<ButtonSize, string> = {
  sm: 'min-h-7 text-xs',
  md: 'min-h-9 text-sm',
  lg: 'min-h-11 text-sm',
};

const PADDING: Record<ButtonSize, string> = {
  sm: 'px-3',
  md: 'px-4',
  lg: 'px-5',
};

const FILLED =
  'border font-bold text-canvas active:scale-[0.98] disabled:active:scale-100 disabled:border-line disabled:bg-surface disabled:text-ink-muted disabled:shadow-none disabled:hover:shadow-none forced-colors:[forced-color-adjust:none] forced-colors:border-[Highlight] forced-colors:bg-[Highlight] forced-colors:text-[HighlightText]';
const PLATE = 'border border-transparent hover:bg-surface active:bg-surface-2';

const VARIANTS: Record<ButtonVariant, string> = {
  primary: `${FILLED} border-ink bg-ink hover:shadow-[0_0_0_3px_color-mix(in_srgb,var(--ui-ink)_18%,transparent)]`,
  secondary:
    'border border-line-control font-normal text-ink hover:border-ink-faint hover:bg-surface active:bg-surface-2 disabled:border-line disabled:bg-transparent disabled:text-ink-muted disabled:hover:border-line disabled:hover:bg-transparent forced-colors:border-[CanvasText]',
  text: `font-bold text-ink ${PLATE} disabled:text-ink-muted disabled:hover:bg-transparent`,
  quiet: `font-medium normal-case tracking-normal text-ink-soft hover:text-ink active:text-ink ${PLATE} disabled:text-ink-muted disabled:hover:bg-transparent`,
  danger: `${FILLED} border-danger-text bg-danger-text hover:shadow-[0_0_0_3px_color-mix(in_srgb,var(--ui-danger)_22%,transparent)]`,
};

const BASE =
  'inline-flex items-center justify-center gap-2 rounded-ui uppercase tracking-widest transition-[color,background-color,border-color,box-shadow,transform] duration-fast max-sm:min-h-11 touch:min-h-11';

export type ButtonProps = Omit<React.ComponentProps<'button'>, 'href' | 'ref'> & {
  ref?: React.Ref<HTMLButtonElement | HTMLAnchorElement>;
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Показывает крутилку вместо иконки и блокирует нажатие, сохраняя фокус. */
  loading?: boolean;
  loadingLabel?: string;
  /** Ссылка, нарисованная кнопкой. */
  href?: string | null;
  target?: string;
  rel?: string;
  download?: boolean | string;
  /** Растягивает кнопку на всю ширину контейнера. */
  full?: boolean;
  /** Иконка перед подписью. */
  icon?: React.ReactNode;
  /** Иконка после подписи. */
  trailing?: React.ReactNode;
};

export function Button({
  className,
  variant = 'primary',
  size = 'md',
  type = 'button',
  disabled = false,
  loading = false,
  loadingLabel = t('Загрузка…'),
  href,
  target,
  rel,
  download,
  full = false,
  icon,
  trailing,
  children,
  ref,
  ...props
}: ButtonProps) {
  const isLink = href != null;
  const inert = disabled || loading;
  const linkRel = rel ?? (target === '_blank' ? 'noopener noreferrer' : undefined);
  const ownPadding = /(^|\s)!?-?(p|px)-/.test(className || '');
  const ownJustify = /(^|\s)!?justify-/.test(className || '');
  const look =
    isLink && inert
      ? (VARIANTS[variant] || VARIANTS.primary).replace('active:scale-[0.98]', '')
      : VARIANTS[variant] || VARIANTS.primary;
  const state = loading
    ? 'cursor-wait'
    : isLink && disabled
      ? 'cursor-not-allowed border-line bg-surface text-ink-muted'
      : 'disabled:cursor-not-allowed';
  const guardClick = (event: React.MouseEvent) => {
    if (!loading && !(isLink && disabled)) return;
    event.preventDefault();
    event.stopPropagation();
  };
  const shared = {
    'aria-busy': loading ? ('true' as const) : undefined,
    className: cn(
      BASE,
      SIZES[size] || SIZES.md,
      ownPadding ? '' : PADDING[size] || PADDING.md,
      ownJustify ? '' : 'justify-center',
      look,
      state,
      full && 'w-full',
      className,
    ),
    'data-slot': 'button',
    ...props,
    onClickCapture: guardClick,
  };
  const content = (
    <>
      {loading ? <Spinner size={size === 'sm' ? 'sm' : 'md'} label={loadingLabel} /> : icon}
      <span className="inline-flex min-w-0 flex-1 items-center [justify-content:inherit] gap-2 truncate">
        {children}
      </span>
      {trailing}
    </>
  );

  if (isLink)
    return (
      <a
        {...(shared as unknown as React.AnchorHTMLAttributes<HTMLAnchorElement>)}
        ref={ref as React.Ref<HTMLAnchorElement>}
        href={inert ? undefined : href}
        target={inert ? undefined : target}
        rel={inert ? undefined : linkRel}
        download={inert ? undefined : download === true ? true : download || undefined}
        role={inert ? 'link' : undefined}
        tabIndex={disabled ? -1 : loading ? 0 : undefined}
        aria-disabled={inert ? 'true' : undefined}
      >
        {content}
      </a>
    );

  return (
    <button
      {...shared}
      ref={ref as React.Ref<HTMLButtonElement>}
      type={type}
      disabled={disabled}
      aria-disabled={loading ? 'true' : undefined}
    >
      {content}
    </button>
  );
}
