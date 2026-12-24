'use client';

import { restoreFocus } from './restore-focus';
import * as React from 'react';
import { createPortal } from 'react-dom';
import { cn } from '@/lib/utils';
import { FONT, PAD } from '@/components/monos/scale';
import { IconButton } from './IconButton';
import { t } from '@/lib/i18n';
import { trapTab } from './focus';
import { registerOverlay } from './overlay-stack';
import { lockScroll } from './scroll-lock';

export type ModalSize = 'sm' | 'md' | 'lg' | 'xl';

const SIZES: Record<ModalSize, string> = {
  sm: 'max-w-sm',
  md: 'max-w-lg',
  lg: 'max-w-2xl',
  xl: 'max-w-4xl',
};

/**
 * Модальная панель. Называет себя заголовком, держит Tab внутри, закрывается
 * по Escape и по клику в фон и возвращает фокус тому, что её открыло.
 */
export type ModalProps = {
  open: boolean;
  onClose: () => void;
  title?: string;
  description?: string;
  size?: ModalSize;
  closeLabel?: string;
  closeOnBackdrop?: boolean;
  closeOnEscape?: boolean;
  showClose?: boolean;
  /** Крестик остаётся в верхнем углу при прокрутке содержимого. */
  closeSticky?: boolean;
  role?: 'dialog' | 'alertdialog';
  /** Боковая панель оставляет список интерактивным на десктопе. */
  presentation?: 'modal' | 'panel';
  /** Доступное имя, когда заголовок не нужен визуально. */
  ariaLabel?: string;
  /** Кнопка, на которую ставится фокус при открытии. */
  initialFocus?: React.RefObject<HTMLElement | null>;
  /** Действия внизу окна. */
  footer?: React.ReactNode;
  className?: string;
  children?: React.ReactNode;
};

export function Modal({
  open,
  onClose,
  title = '',
  description = '',
  ariaLabel,
  presentation = 'modal',
  size = 'md',
  closeLabel = t('Закрыть'),
  closeOnBackdrop = true,
  closeOnEscape = true,
  showClose = true,
  closeSticky = false,
  role = 'dialog',
  initialFocus,
  footer,
  className,
  children,
}: ModalProps) {
  const panel = React.useRef<HTMLElement | null>(null);
  const lastFocused = React.useRef<HTMLElement | null>(null);
  const wasOpen = React.useRef(false);
  const onCloseRef = React.useRef(onClose);
  const closeOnEscapeRef = React.useRef(closeOnEscape);
  React.useEffect(() => {
    onCloseRef.current = onClose;
    closeOnEscapeRef.current = closeOnEscape;
  }, [onClose, closeOnEscape]);
  const uid = React.useId();
  const titleId = `ui-modal-title-${uid}`;
  const descriptionId = `ui-modal-description-${uid}`;

  // React autoFocus срабатывает в commit, раньше passive effect. Запоминаем
  // открыватель до монтирования панели, иначе после автoфокуса теряется он.
  if (open && !wasOpen.current && typeof document !== 'undefined')
    lastFocused.current = document.activeElement as HTMLElement | null;
  wasOpen.current = open;

  React.useEffect(() => {
    if (!open) return;
    return registerOverlay((event) => {
      if (!closeOnEscapeRef.current) return;
      event.preventDefault();
      onCloseRef.current();
    });
  }, [open]);

  React.useEffect(() => {
    if (!open) return;
    const unlock = presentation === 'panel' ? () => {} : lockScroll();
    const frame = window.requestAnimationFrame(() => {
      if (panel.current?.contains(document.activeElement)) return;
      (initialFocus?.current || panel.current)?.focus();
    });

    return () => {
      window.cancelAnimationFrame(frame);
      unlock();
      restoreFocus(lastFocused.current);
      lastFocused.current = null;
    };
  }, [open, initialFocus, presentation]);

  React.useEffect(() => {
    if (!open || presentation === 'panel') return;
    const onKeydown = (event: KeyboardEvent) => trapTab(event, panel.current);
    document.addEventListener('keydown', onKeydown);
    return () => document.removeEventListener('keydown', onKeydown);
  }, [open, presentation]);

  if (!open) return null;

  const closeButton = (
    <IconButton
      label={closeLabel}
      variant={closeSticky ? 'outline' : 'ghost'}
      size="sm"
      tooltipText=""
      className={cn(
        closeSticky ? 'absolute end-3 top-3 bg-surface max-sm:static' : 'absolute end-3 top-3',
        'max-sm:border max-sm:border-line-control max-sm:bg-surface',
        // Панель задачи на телефоне это страница: закрытие стрелкой назад слева.
        presentation === 'panel' && 'max-sm:end-auto max-sm:start-3',
      )}
      onClick={onClose}
    >
      {presentation === 'panel' ? (
        <>
          <svg
            className="h-4 w-4 max-sm:block sm:hidden"
            viewBox="0 0 24 24"
            fill="none"
            aria-hidden="true"
          >
            <path
              d="m15 5-7 7 7 7"
              stroke="currentColor"
              strokeWidth="1.7"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          <svg
            className="hidden h-4 w-4 sm:block"
            viewBox="0 0 24 24"
            fill="none"
            aria-hidden="true"
          >
            <path
              d="m6 6 12 12M18 6 6 18"
              stroke="currentColor"
              strokeWidth="1.7"
              strokeLinecap="round"
            />
          </svg>
        </>
      ) : (
        <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path
            d="m6 6 12 12M18 6 6 18"
            stroke="currentColor"
            strokeWidth="1.7"
            strokeLinecap="round"
          />
        </svg>
      )}
    </IconButton>
  );

  // Порталом в body: кнопка окна часто живёт в шапке страницы, а у шапки backdrop-blur.
  // Фильтр делает предка опорой для fixed, и окно центровалось по 80-пиксельной шапке,
  // уезжая верхом за экран («Новая задача»). Плюс z-index шапки запирал окно под собой.
  return createPortal(
    <div
      className={
        presentation === 'panel'
          ? 'pointer-events-none fixed inset-0 z-modal'
          : 'fixed inset-0 z-modal flex items-center justify-center p-4 max-sm:items-stretch max-sm:p-0'
      }
    >
      {presentation === 'panel' ? null : closeOnBackdrop ? (
        <button
          type="button"
          tabIndex={-1}
          aria-label={closeLabel}
          className="animate-fade-in absolute inset-0 h-full w-full cursor-default bg-scrim backdrop-blur-sm"
          onClick={onClose}
        />
      ) : (
        <div
          className="animate-fade-in absolute inset-0 h-full w-full bg-scrim backdrop-blur-sm"
          aria-hidden="true"
        />
      )}
      <section
        ref={panel}
        role={role}
        aria-modal={presentation === 'modal'}
        aria-label={title ? undefined : ariaLabel}
        aria-labelledby={title ? titleId : undefined}
        aria-describedby={description ? descriptionId : undefined}
        tabIndex={-1}
        className={cn(
          presentation === 'panel'
            ? 'animate-slide-in-right pointer-events-auto absolute inset-y-0 end-0 flex max-h-none w-full max-w-2xl flex-col overflow-y-auto border-y-0 border-e-0 border-s border-line bg-canvas text-ink shadow-overlay outline-none'
            : 'animate-slide-up relative z-10 max-h-[calc(100dvh-4rem)] w-full overflow-y-auto rounded-ui border border-line bg-canvas text-ink shadow-overlay outline-none max-sm:h-dvh max-sm:max-h-none max-sm:rounded-none max-sm:border-0',
          PAD.dialog,
          presentation === 'panel' ? '' : SIZES[size],
          className,
        )}
      >
        {showClose ? (
          closeSticky ? (
            <div
              className={cn(
                'sticky top-0 z-20 h-0',
                presentation === 'panel' &&
                  'max-sm:-mx-6 max-sm:h-auto max-sm:w-[calc(100%+3rem)] max-sm:bg-canvas max-sm:px-6 max-sm:pt-1 max-sm:pb-1',
              )}
            >
              {closeButton}
            </div>
          ) : (
            closeButton
          )
        ) : null}

        {title ? (
          // Запас под крестик: на телефоне кнопка 44px (touch), на десктопе 28px.
          // pr-10 на телефоне не хватило, и конец длинного заголовка уезжал под крестик.
          <h2
            id={titleId}
            className={cn(
              showClose && 'pr-16 sm:pr-12',
              presentation === 'panel' &&
                'max-sm:pl-0 max-sm:pr-2 max-sm:text-xl max-sm:leading-snug',
              FONT.dialogTitle,
            )}
          >
            {title}
          </h2>
        ) : null}
        {description ? (
          <p id={descriptionId} className="mt-1.5 text-xs leading-relaxed text-ink-soft">
            {description}
          </p>
        ) : null}

        <div className="mt-4">{children}</div>

        {footer ? <div className="mt-6 flex flex-wrap justify-end gap-3">{footer}</div> : null}
      </section>
    </div>,
    document.body,
  );
}
