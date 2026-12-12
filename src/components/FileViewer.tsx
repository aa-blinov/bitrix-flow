'use client';

import { ChevronLeft, ChevronRight, Download, X, ZoomIn, ZoomOut } from 'lucide-react';
import {
  useEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { MediaError, useMediaLoad } from '@/components/MediaState';
import { IconButton } from '@/components/monos/IconButton';
import { Spinner } from '@/components/monos/Spinner';
import { lockScroll } from '@/components/monos/scroll-lock';
import { t } from '@/lib/i18n';

export type ViewerItem = {
  id: number;
  name: string;
  kind: 'image' | 'video';
  src: string;
  downloadSrc: string;
};

const MIN_ZOOM = 1;
const MAX_ZOOM = 8;

function clampZoom(value: number) {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(value * 100) / 100));
}

// Просмотрщик фото и видео поверх страницы: листание по всем медиа диалога,
// скачивание оригинала, закрытие по Escape и клику в фон. Вместо открытия
// файла в новой вкладке, откуда в переписку приходилось возвращаться.
export default function FileViewer({
  items,
  index,
  onIndex,
  onClose,
}: {
  items: ViewerItem[];
  index: number;
  onIndex: (index: number) => void;
  onClose: () => void;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const item = items[index];
  const hasPrev = index > 0;
  const hasNext = index < items.length - 1;
  // При листании эффект не перевешивается: между очисткой и новым подпискиванием
  // нажатие Escape терялось.
  const latest = useRef({ index, hasPrev, hasNext, onIndex, onClose });
  useEffect(() => {
    latest.current = { index, hasPrev, hasNext, onIndex, onClose };
  }, [index, hasPrev, hasNext, onIndex, onClose]);

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const unlock = lockScroll();
    panel.current?.focus();
    return () => {
      unlock();
      previous?.focus?.();
    };
  }, []);

  useEffect(() => {
    const onKeydown = (event: KeyboardEvent) => {
      const current = latest.current;
      if (event.key === 'Escape') {
        event.preventDefault();
        current.onClose();
      } else if (event.key === 'ArrowLeft' && current.hasPrev) current.onIndex(current.index - 1);
      else if (event.key === 'ArrowRight' && current.hasNext) current.onIndex(current.index + 1);
      else if (event.key === 'Tab') {
        // Фокус остаётся внутри просмотрщика, пока он открыт.
        const controls = [
          ...(panel.current?.querySelectorAll<HTMLElement>(
            'button:not(:disabled), a[href], [tabindex]:not([tabindex="-1"])',
          ) || []),
        ];
        if (!controls.length) return;
        const first = controls[0];
        const last = controls[controls.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener('keydown', onKeydown);
    return () => document.removeEventListener('keydown', onKeydown);
  }, []);

  if (!item) return null;

  return createPortal(
    <div
      ref={panel}
      role="dialog"
      aria-modal="true"
      aria-label={t('Просмотр: {0}', item.name)}
      tabIndex={-1}
      className="fixed inset-0 z-modal flex flex-col bg-canvas text-ink outline-none"
    >
      <div className="flex min-h-14 items-center gap-3 border-b border-line px-4">
        <p className="min-w-0 flex-1 truncate text-sm font-medium">{item.name}</p>
        {items.length > 1 && (
          <span className="shrink-0 text-xs text-ink-soft" aria-live="polite">
            {index + 1} {t('из')} {items.length}
          </span>
        )}
        <a
          href={item.downloadSrc}
          download={item.name}
          aria-label={t('Скачать')}
          className="inline-flex size-9 items-center justify-center rounded-ui text-ink-soft transition-colors duration-fast hover:bg-surface hover:text-ink max-sm:size-11"
        >
          <Download className="size-4" strokeWidth={1.7} />
        </a>
        <IconButton label={t('Закрыть')} variant="ghost" tooltipText="" onClick={onClose}>
          <X className="size-4" strokeWidth={1.7} />
        </IconButton>
      </div>

      <div className="relative min-h-0 flex-1">
        <ViewerMedia key={item.id} item={item} onClose={onClose} />
        {hasPrev && (
          <IconButton
            label={t('Предыдущий файл')}
            tooltipText=""
            className="absolute left-3 top-1/2 z-10 -translate-y-1/2 bg-canvas"
            onClick={() => onIndex(index - 1)}
          >
            <ChevronLeft className="size-4" strokeWidth={1.7} />
          </IconButton>
        )}
        {hasNext && (
          <IconButton
            label={t('Следующий файл')}
            tooltipText=""
            className="absolute right-3 top-1/2 z-10 -translate-y-1/2 bg-canvas"
            onClick={() => onIndex(index + 1)}
          >
            <ChevronRight className="size-4" strokeWidth={1.7} />
          </IconButton>
        )}
      </div>
    </div>,
    document.body,
  );
}

// Одно открытое медиа: состояние загрузки и увеличение живут здесь, а ключ по id
// сбрасывает их при листании, чтобы следующий файл открывался обычным размером.
function ViewerMedia({ item, onClose }: { item: ViewerItem; onClose: () => void }) {
  const media = useMediaLoad();
  const stage = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);
  const [natural, setNatural] = useState({ width: 0, height: 0 });
  const [panning, setPanning] = useState(false);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const panStart = useRef({ x: 0, y: 0, left: 0, top: 0 });
  const pinchStart = useRef<{ distance: number; zoom: number } | null>(null);
  const dragged = useRef(false);
  const src = media.url(item.src);
  const loading = media.status === 'loading';
  const isImage = item.kind === 'image';
  const ready = media.status === 'ready' && natural.width > 0 && natural.height > 0;

  // После увеличения показываем середину кадра, а не левый верхний угол.
  useEffect(() => {
    const element = stage.current;
    if (!element || !isImage) return;
    element.scrollTo({
      left: zoom > 1 ? (element.scrollWidth - element.clientWidth) / 2 : 0,
      top: zoom > 1 ? (element.scrollHeight - element.clientHeight) / 2 : 0,
    });
  }, [zoom, isImage]);

  useEffect(() => {
    const element = stage.current;
    if (!element || !isImage || !ready) return;
    const onWheel = (event: WheelEvent) => {
      if (!event.deltaY || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
      event.preventDefault();
      setZoom((current) => clampZoom(current * (event.deltaY < 0 ? 1.2 : 1 / 1.2)));
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => element.removeEventListener('wheel', onWheel);
  }, [isImage, ready]);

  const ratio = natural.width / natural.height || 1;

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!isImage || !ready) return;
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    dragged.current = false;
    if (pointers.current.size === 2) {
      const [first, second] = [...pointers.current.values()];
      pinchStart.current = {
        distance: Math.max(1, Math.hypot(first.x - second.x, first.y - second.y)),
        zoom,
      };
      dragged.current = true;
      for (const id of pointers.current.keys()) event.currentTarget.setPointerCapture(id);
      setPanning(false);
      return;
    }
    if (pointers.current.size === 1 && zoom > 1) {
      panStart.current = {
        x: event.clientX,
        y: event.clientY,
        left: event.currentTarget.scrollLeft,
        top: event.currentTarget.scrollTop,
      };
    }
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!pointers.current.has(event.pointerId)) return;
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.current.size === 2 && pinchStart.current) {
      const [first, second] = [...pointers.current.values()];
      const distance = Math.hypot(first.x - second.x, first.y - second.y);
      setZoom(clampZoom(pinchStart.current.zoom * (distance / pinchStart.current.distance)));
      dragged.current = true;
      event.preventDefault();
      return;
    }
    if (pointers.current.size !== 1 || zoom <= 1) return;
    const dx = event.clientX - panStart.current.x;
    const dy = event.clientY - panStart.current.y;
    if (!dragged.current && Math.hypot(dx, dy) > 4) {
      dragged.current = true;
      setPanning(true);
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    if (dragged.current) {
      event.currentTarget.scrollLeft = panStart.current.left - dx;
      event.currentTarget.scrollTop = panStart.current.top - dy;
      event.preventDefault();
    }
  };

  const onPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    pointers.current.delete(event.pointerId);
    if (pointers.current.size < 2) pinchStart.current = null;
    if (pointers.current.size === 0) {
      setPanning(false);
      return;
    }
    const [point] = [...pointers.current.values()];
    panStart.current = {
      x: point.x,
      y: point.y,
      left: event.currentTarget.scrollLeft,
      top: event.currentTarget.scrollTop,
    };
  };

  const onClickCapture = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (!dragged.current) return;
    dragged.current = false;
    event.preventDefault();
    event.stopPropagation();
  };

  const onBackgroundClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    if (target === event.currentTarget || target.dataset.viewerBackground === 'true') onClose();
  };

  if (media.status === 'error')
    return (
      <div ref={stage} className="absolute inset-0 flex items-center justify-center p-4">
        <MediaError name={item.name} onRetry={media.retry} className="max-w-md" />
      </div>
    );

  return (
    <>
      <div
        ref={stage}
        className="absolute inset-0 overflow-auto overscroll-contain p-4"
        style={isImage ? { containerType: 'size', touchAction: 'none' } : undefined}
        onClick={onBackgroundClick}
        onClickCapture={onClickCapture}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        {loading && (
          <div className="absolute inset-0 z-10 flex items-center justify-center">
            <Spinner size="xl" label={t('Загрузка файла')} className="text-ink-soft" />
          </div>
        )}
        <div
          data-viewer-background="true"
          className={
            isImage
              ? 'flex min-h-full min-w-full w-max h-max items-center justify-center'
              : 'flex min-h-full min-w-full items-center justify-center'
          }
        >
          {isImage ? (
            <button
              type="button"
              onClick={() => setZoom((current) => (current === 1 ? 2 : 1))}
              aria-label={zoom > 1 ? t('Уменьшить изображение') : t('Увеличить изображение')}
              aria-pressed={zoom > 1}
              className={`relative block w-fit shrink-0 p-0 ${panning ? 'cursor-grabbing' : zoom > 1 ? 'cursor-grab' : 'cursor-zoom-in'} ${loading ? 'sr-only' : ''}`}
              style={
                ready
                  ? {
                      aspectRatio: `${natural.width} / ${natural.height}`,
                      // Кадр вписывается в экран и для мелких картинок: потолок в натуральную
                      // ширину оставлял скриншот или мелкое фото точкой в центре просмотрщика.
                      width: `min(calc(100cqw * ${zoom}), calc(100cqh * ${zoom} * ${ratio}))`,
                    }
                  : undefined
              }
            >
              <img
                key={media.attempt}
                src={src}
                alt={item.name}
                onLoad={(event) => {
                  setNatural({
                    width: event.currentTarget.naturalWidth,
                    height: event.currentTarget.naturalHeight,
                  });
                  media.onReady();
                }}
                onError={media.onError}
                draggable={false}
                className={`block size-full object-contain ${loading ? 'sr-only' : ''}`}
              />
            </button>
          ) : (
            <video
              key={media.attempt}
              controls
              autoPlay
              playsInline
              src={src}
              aria-label={item.name}
              onLoadedData={media.onReady}
              onError={media.onError}
              className={loading ? 'sr-only' : 'max-h-[calc(100dvh-8rem)] max-w-full'}
            />
          )}
        </div>
      </div>

      {ready && isImage && (
        <div className="absolute bottom-4 left-1/2 z-20 flex -translate-x-1/2 items-center gap-1 rounded-ui border border-line bg-canvas/95 p-1 shadow-overlay backdrop-blur">
          <IconButton
            label={t('Уменьшить')}
            tooltipText=""
            size="sm"
            disabled={zoom <= MIN_ZOOM}
            onClick={() => setZoom((current) => clampZoom(current / 2))}
          >
            <ZoomOut className="size-4" strokeWidth={1.7} />
          </IconButton>
          <button
            type="button"
            aria-label={`${t('Сбросить масштаб')}, ${Math.round(zoom * 100)}%`}
            onClick={() => setZoom(1)}
            className="min-w-16 rounded-ui px-2 py-1 text-xs font-bold text-ink-soft hover:bg-surface hover:text-ink"
          >
            {Math.round(zoom * 100)}%
          </button>
          <IconButton
            label={t('Увеличить')}
            tooltipText=""
            size="sm"
            disabled={zoom >= MAX_ZOOM}
            onClick={() => setZoom((current) => clampZoom(current * 2))}
          >
            <ZoomIn className="size-4" strokeWidth={1.7} />
          </IconButton>
        </div>
      )}
    </>
  );
}
