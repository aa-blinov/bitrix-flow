'use client';

import { useState, type ImgHTMLAttributes, type ReactNode } from 'react';
import { ImageOff } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Skeleton } from './Skeleton';

type MediaStatus = 'loading' | 'ready' | 'error';

// Медиа занимает свой кадр до загрузки: превью ссылки и маленькая картинка
// больше не меняют высоту сообщения и не сдвигают переписку.
export function MediaFrame({
  status,
  label,
  className,
  children,
}: {
  status: MediaStatus;
  label: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <span
      aria-busy={status === 'loading'}
      className={cn(
        'relative my-1 inline-block h-40 w-56 max-w-full overflow-hidden rounded-ui bg-surface-2 align-middle',
        className,
      )}
    >
      {status === 'loading' && <Skeleton width="100%" height="100%" className="bg-ink-muted/20" />}
      {status === 'error' && (
        <span
          role="img"
          aria-label={label}
          className="absolute inset-0 flex items-center justify-center text-ink-soft"
        >
          <ImageOff className="size-5" strokeWidth={1.6} />
        </span>
      )}
      <span
        aria-hidden={status !== 'ready' || undefined}
        className={cn('absolute inset-0 block', status === 'ready' ? 'opacity-100' : 'opacity-0')}
      >
        {children}
      </span>
    </span>
  );
}

export function StableImage({
  src,
  alt,
  className,
  imageClassName,
  loading = 'lazy',
  referrerPolicy,
}: {
  src: string;
  alt: string;
  className?: string;
  imageClassName?: string;
  loading?: ImgHTMLAttributes<HTMLImageElement>['loading'];
  referrerPolicy?: ImgHTMLAttributes<HTMLImageElement>['referrerPolicy'];
}) {
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const status: MediaStatus = failedSrc === src ? 'error' : loadedSrc === src ? 'ready' : 'loading';

  return (
    <MediaFrame status={status} label={alt} className={className}>
      {/* eslint-disable-next-line @next/next/no-img-element -- внешние и файловые адреса портала */}
      <img
        src={src}
        alt={alt}
        loading={loading}
        referrerPolicy={referrerPolicy}
        decoding="async"
        onLoad={() => {
          setLoadedSrc(src);
          setFailedSrc(null);
        }}
        onError={() => {
          setFailedSrc(src);
          setLoadedSrc(null);
        }}
        className={cn('size-full object-contain', imageClassName)}
      />
    </MediaFrame>
  );
}
