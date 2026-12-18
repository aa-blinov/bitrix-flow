import * as React from 'react';
import { cn } from '@/lib/utils';

export type StatusDotStatus = 'online' | 'busy' | 'away' | 'offline';
export type StatusDotSize = 'sm' | 'md' | 'lg';

const TONES: Record<StatusDotStatus, string> = {
  online: 'bg-success-text',
  busy: 'bg-danger-text',
  away: 'bg-warning-text',
  offline: 'bg-ink-muted',
};

const SIZES: Record<StatusDotSize, string> = {
  sm: 'h-2 w-2',
  md: 'h-2.5 w-2.5',
  lg: 'h-3 w-3',
};

/** Компактная точка присутствия/статуса с мягким пульсом по желанию. */
export function StatusDot({
  status = 'online',
  size = 'md',
  pulse = false,
  label = '',
  className,
}: {
  status?: StatusDotStatus;
  size?: StatusDotSize;
  pulse?: boolean;
  label?: string;
  className?: string;
}) {
  const tone = TONES[status] || TONES.online;
  return (
    <span
      className={cn(
        'relative inline-flex shrink-0 items-center justify-center',
        SIZES[size] || SIZES.md,
        className,
      )}
      role={label ? 'status' : undefined}
      aria-label={label || undefined}
      aria-hidden={label ? undefined : 'true'}
    >
      {pulse && status !== 'offline' ? (
        <span
          className={cn(
            'absolute inline-flex h-full w-full animate-ping rounded-full opacity-50 motion-reduce:hidden',
            tone,
          )}
        />
      ) : null}
      <span className={cn('relative inline-flex h-full w-full rounded-full', tone)} />
    </span>
  );
}
