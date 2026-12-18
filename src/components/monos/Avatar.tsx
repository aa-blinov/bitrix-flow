'use client';

import * as React from 'react';
import { cn } from '@/lib/utils';

export type AvatarStatus = 'online' | 'away' | 'busy' | 'offline';

export type AvatarProps = {
  name?: string;
  src?: string;
  /** Подпись картинки; по умолчанию — имя. */
  alt?: string;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  status?: AvatarStatus;
  /** Картинка не загрузилась: вызывающий может обновить адрес. */
  onError?: (src: string) => void;
  className?: string;
};

const SIZES: Record<'xs' | 'sm' | 'md' | 'lg' | 'xl', string> = {
  xs: 'h-6 w-6 text-whisper',
  sm: 'h-8 w-8 text-xs',
  md: 'h-10 w-10 text-sm',
  lg: 'h-12 w-12 text-sm',
  xl: 'h-16 w-16 text-base',
};

const STATUS_SIZES: Record<'xs' | 'sm' | 'md' | 'lg' | 'xl', string> = {
  xs: 'h-1.5 w-1.5 border',
  sm: 'h-2 w-2 border',
  md: 'h-2.5 w-2.5 border-2',
  lg: 'h-2.5 w-2.5 border-2',
  xl: 'h-3 w-3 border-2',
};

const STATUSES: Record<AvatarStatus, string> = {
  online: 'bg-success-text',
  away: 'bg-warning-text',
  busy: 'bg-danger-text',
  offline: 'bg-ink-muted',
};

/**
 * Человек или продукт. С картинкой показывает картинку, без неё — инициалы
 * имени; если картинка не загрузилась, остаются инициалы.
 */
export function Avatar({ name, src, alt, size = 'md', status, onError, className }: AvatarProps) {
  // Храним адрес сорвавшейся картинки, а не флаг: сменился src — и ошибка
  // прежней картинки больше не действует, без лишнего эффекта.
  const [failedSrc, setFailedSrc] = React.useState<string | null>(null);
  const failed = Boolean(src) && failedSrc === src;

  const initials =
    String(name || alt || '')
      .trim()
      .split(/\s+/)
      // Разделители вроде «|» в названиях чатов не годятся в инициалы.
      .filter((part) => /[\p{L}\p{N}]/u.test(part))
      .slice(0, 2)
      .map((part) => part[0])
      .join('')
      .toUpperCase() || '?';

  const label = alt || name || 'Avatar';

  return (
    <span
      className={cn(
        'relative inline-flex shrink-0 items-center justify-center',
        SIZES[size] || SIZES.md,
        className,
      )}
    >
      <span className="relative inline-flex h-full w-full items-center justify-center overflow-hidden rounded-full border border-line bg-surface-2 text-ink">
        {/* Инициалы лежат под картинкой всегда: CDN портала отвечает и по 20 секунд, и
            всё это время на месте аватарки был пустой круг, а не инициалы. */}
        <span
          role={src && !failed ? undefined : 'img'}
          aria-label={src && !failed ? undefined : label}
          aria-hidden={src && !failed ? true : undefined}
          className="select-none font-bold uppercase tracking-wide"
        >
          {initials}
        </span>
        {src && !failed ? (
          // next/image здесь не подходит: набор рисует картинку как обычную
          // картинку в круге и при ошибке откатывается к инициалам.
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={src}
            alt={alt || name || ''}
            loading="lazy"
            decoding="async"
            className="absolute inset-0 h-full w-full object-cover"
            onLoad={() => setFailedSrc(null)}
            onError={() => {
              setFailedSrc(src);
              onError?.(src);
            }}
          />
        ) : null}
      </span>
      {status ? (
        <span
          aria-hidden="true"
          className={cn(
            'absolute bottom-0 end-0 rounded-full border-canvas',
            STATUS_SIZES[size] || STATUS_SIZES.md,
            STATUSES[status] || STATUSES.offline,
          )}
        />
      ) : null}
    </span>
  );
}
