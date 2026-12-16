'use client';

import type { ReactNode } from 'react';
import { dateFormat, t } from '@/lib/i18n';
import { cn } from '@/lib/utils';

const STAMP = dateFormat({
  day: '2-digit',
  month: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'Europe/Moscow',
});

/** Единая отметка свежести данных: «Данные на 16.12, 12:00». */
export default function DataTimestamp({
  at,
  className,
  prefix,
  children,
}: {
  at?: string | null;
  className?: string;
  prefix?: string;
  children?: ReactNode;
}) {
  if (!at) return null;
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return null;
  return (
    <span className={cn('text-xs text-ink-faint', className)}>
      {prefix || t('Данные на')} <time dateTime={date.toISOString()}>{STAMP.format(date)}</time>
      {children}
    </span>
  );
}
