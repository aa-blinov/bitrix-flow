'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { cn } from '@/lib/utils';
import { t } from '@/lib/i18n';

/**
 * Единая шапка досок и представлений: верхняя строка держит навигацию по видам
 * и главные действия, вторая — поиск и фильтры. Так на разных экранах контролы
 * стоят на одних местах и не разъезжаются, когда не влезают в одну строку.
 */
export default function BoardHeader({
  leading,
  search,
  filters,
  actions,
  meta,
  panel,
  loading = false,
  className,
  children,
}: {
  leading?: ReactNode;
  search?: ReactNode;
  filters?: ReactNode;
  actions?: ReactNode;
  meta?: ReactNode;
  panel?: ReactNode;
  loading?: boolean;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <header
      className={cn(
        'relative z-20 border-b border-line bg-canvas/95 backdrop-blur lg:sticky lg:top-[var(--page-header-h,0px)]',
        className,
      )}
    >
      <div className="space-y-1.5 px-4 py-2.5 lg:space-y-2 lg:px-6 lg:py-3">
        {(leading || actions) && (
          <div className="flex flex-wrap items-center gap-2">
            {leading && (
              <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">{leading}</div>
            )}
            {actions && (
              <div className="ml-auto flex min-w-0 max-w-full shrink-0 flex-wrap items-center justify-end gap-2 max-sm:shrink max-sm:gap-1.5">
                {actions}
              </div>
            )}
          </div>
        )}
        {(search || filters) && (
          <div className="flex flex-wrap items-center gap-2">
            {search && <div className="min-w-0 flex-1 basis-64 max-sm:basis-full">{search}</div>}
            {filters && (
              <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2 max-sm:flex-nowrap max-sm:overflow-x-auto max-sm:pb-0.5 max-sm:[scrollbar-width:none] max-sm:[&::-webkit-scrollbar]:hidden max-sm:[&>*]:shrink-0">
                {filters}
              </div>
            )}
          </div>
        )}
        {meta && <div className="min-w-0 text-xs text-ink-soft">{meta}</div>}
        {children}
        {panel && <div className="w-full">{panel}</div>}
      </div>
      {loading && (
        <div
          role="progressbar"
          aria-label={t('Загрузка…')}
          className="absolute inset-x-0 bottom-0 h-0.5 overflow-hidden"
        >
          <div className="h-full w-1/3 animate-pulse bg-accent" />
        </div>
      )}
    </header>
  );
}

/** Переход между родственными досками: тот же вид пилюль, что у вкладок видов. */
export function BoardSwitch({
  items,
}: {
  items: Array<{ href: string; label: string; active?: boolean }>;
}) {
  return (
    <nav
      aria-label={t('Разделы')}
      className="inline-flex max-w-full items-center overflow-x-auto rounded-ui border border-line-control bg-surface p-0.5"
    >
      {items.map((item) => (
        <Link
          key={item.href}
          href={item.href}
          aria-current={item.active ? 'page' : undefined}
          className={cn(
            'inline-flex min-h-11 items-center whitespace-nowrap rounded-ui px-3 text-xs uppercase tracking-widest transition-colors duration-fast sm:min-h-7 touch:min-h-11',
            item.active ? 'bg-canvas text-ink shadow-rest' : 'text-ink-soft hover:text-ink',
          )}
        >
          {item.label}
        </Link>
      ))}
    </nav>
  );
}
