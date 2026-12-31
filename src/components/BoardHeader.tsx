'use client';

import type { ComponentProps, ReactNode } from 'react';
import Link from 'next/link';
import { cn } from '@/lib/utils';
import { t } from '@/lib/i18n';

/**
 * Единая шапка досок и представлений: один ряд тулбара слева направо — вид,
 * поиск (тянется на свободное место), фильтры и действия справа. Так на разных
 * экранах контролы стоят на одних местах и не оставляют пустых разрывов между
 * рядами, когда не влезают в одну строку.
 */
export default function BoardHeader({
  leading,
  leadingClassName,
  leadingFullRowOnMobile = false,
  actionsFullRowOnMobile = false,
  search,
  searchClassName,
  filters,
  actions,
  meta,
  panel,
  className,
  children,
}: {
  leading?: ReactNode;
  leadingClassName?: string;
  /** Ведущий ряд занимает всю ширину на телефоне (переключатель разделов). */
  leadingFullRowOnMobile?: boolean;
  /** Правый ряд действий занимает всю ширину на телефоне (переключатель масштаба). */
  actionsFullRowOnMobile?: boolean;
  search?: ReactNode;
  searchClassName?: string;
  filters?: ReactNode;
  actions?: ReactNode;
  meta?: ReactNode;
  panel?: ReactNode;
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
        {(leading || search || filters || actions) && (
          <div className="flex flex-wrap items-center gap-2">
            {/* На телефоне группы растворяются (display: contents), и ряд идёт как
                прежде. На компьютере у левой группы база flex-auto (размер её
                содержимого, а не 0%), а правая группа flex-none с честной базой:
                flex-wrap сравнивает реальные ширины. Если пара не влезает в одну
                строку, правая уходит вниз целиком («фильтры + действия» вместе),
                а поиск остаётся на первой строке и растягивается на всё место.
                Вкладки вида при shrink-0 не сжимаются и не наложатся на соседей. */}
            <div className="flex min-w-0 flex-auto items-center gap-2 max-sm:contents">
              {leading && (
                <div
                  className={cn(
                    'flex min-w-0 max-w-full shrink-0 flex-wrap items-center gap-2 xl:flex-nowrap',
                    leadingFullRowOnMobile && 'max-sm:basis-full',
                    leadingClassName,
                  )}
                >
                  {leading}
                </div>
              )}
              {search && (
                <div className={cn('min-w-0 flex-1 basis-48', searchClassName)}>{search}</div>
              )}
            </div>
            <div className="ml-auto flex flex-none items-center gap-2 max-sm:contents xl:flex-nowrap">
              {filters && (
                <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2 max-sm:flex-nowrap max-sm:overflow-x-auto max-sm:pb-0.5 max-sm:[scrollbar-width:none] max-sm:[&::-webkit-scrollbar]:hidden max-sm:[&>*]:shrink-0 xl:shrink-0 xl:flex-nowrap">
                  {filters}
                </div>
              )}
              {actions && (
                <div
                  className={cn(
                    'ml-auto flex min-w-0 shrink-0 flex-nowrap items-center justify-end gap-2 max-sm:shrink max-sm:gap-1.5',
                    // Действие, скрытое на телефоне, оставляло после себя пустую строку ряда.
                    'max-sm:has-[>[data-desktop-only]:only-child]:hidden',
                    actionsFullRowOnMobile && 'max-sm:w-full max-sm:basis-full',
                  )}
                >
                  {actions}
                </div>
              )}
            </div>
          </div>
        )}
        {meta && <div className="min-w-0 text-xs text-ink-soft">{meta}</div>}
        {children}
        {panel && <div className="w-full">{panel}</div>}
      </div>
    </header>
  );
}

/** Фильтр-чип телефонных списков. Пилюля 36px, а область нажатия у кнопки 44px. */
export function FilterChip({
  active = false,
  className,
  children,
  ...props
}: ComponentProps<'button'> & { active?: boolean }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      {...props}
      className={cn('inline-flex h-11 shrink-0 items-center', className)}
    >
      <span
        className={cn(
          'inline-flex h-9 items-center gap-1.5 rounded-full px-3.5 text-sm whitespace-nowrap transition-colors duration-fast',
          active ? 'bg-ink font-semibold text-canvas' : 'bg-surface text-ink-soft',
        )}
      >
        {children}
      </span>
    </button>
  );
}

/** Ряд чипов листается вбок, не раздвигая страницу. */
export const CHIP_ROW_CLASS =
  'flex w-full gap-2 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden';

/** Чипы пейджера стадий на экранах, где колонки доски идут по одной во всю ширину.
 * Тот же вид и порядок, что в проектном канбане: активная пилюля чернилами. */
export function MobileStageChips({
  stages,
  activeIndex,
  onSelect,
  className,
}: {
  stages: Array<{ id: string; name: string; count?: number }>;
  activeIndex: number;
  onSelect: (index: number) => void;
  className?: string;
}) {
  if (stages.length <= 1) return null;
  return (
    <div
      role="group"
      aria-label={t('Стадии')}
      className={cn(
        'flex gap-2 overflow-x-auto px-4 pt-3 pb-1 [&::-webkit-scrollbar]:hidden',
        className,
      )}
      style={{ scrollbarWidth: 'none' }}
    >
      {stages.map((stage, index) => {
        const active = activeIndex === index;
        return (
          <button
            key={stage.id}
            type="button"
            aria-pressed={active}
            onClick={() => onSelect(index)}
            className={cn(
              'min-h-11 shrink-0 rounded-full border px-3.5 text-xs font-semibold whitespace-nowrap transition-colors duration-fast',
              active ? 'border-ink bg-ink text-canvas' : 'border-line bg-surface text-ink-soft',
            )}
          >
            {stage.count !== undefined ? `${stage.name} - ${stage.count}` : stage.name}
          </button>
        );
      })}
    </div>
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
      className="inline-flex max-w-full items-center overflow-x-auto rounded-ui border border-line bg-surface p-0.5 max-sm:flex max-sm:w-full"
    >
      {items.map((item) => (
        <Link
          key={item.href}
          href={item.href}
          aria-current={item.active ? 'page' : undefined}
          className={cn(
            'inline-flex min-h-11 items-center whitespace-nowrap rounded-ui px-3 text-xs uppercase tracking-widest transition-colors duration-fast max-sm:flex-1 max-sm:justify-center sm:min-h-7 touch:min-h-11',
            item.active
              ? 'bg-[color-mix(in_srgb,var(--ui-accent)_12%,transparent)] font-bold text-ink shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--ui-accent)_45%,transparent)]'
              : 'text-ink-soft hover:text-ink',
          )}
        >
          {item.label}
        </Link>
      ))}
    </nav>
  );
}

/** Точка колонки по цвету стадии портала: цвет берём из ролей набора, а не из палитры Tailwind. */
export function boardStageDotClass(hex?: string): string {
  const colors: Record<string, string> = {
    '00c4fb': 'bg-info-text',
    '47d1e2': 'bg-info-text',
    '75d900': 'bg-success-text',
    ffab00: 'bg-warning-text',
    ff5752: 'bg-danger-text',
    '1eae43': 'bg-success-text',
    d0d0d0: 'bg-ink-muted',
  };
  return colors[hex?.toLowerCase() || ''] || 'bg-ink-muted';
}

/** Ширина колонок досок: на телефоне колонка на весь экран пейджера, на компьютере — гибкая до 22rem. */
export const BOARD_COLUMN_CLASS =
  'w-full max-w-none shrink-0 snap-start lg:w-auto lg:flex-[1_0_14rem] lg:max-w-[22rem]';

/** Ряд колонок досок: горизонтальная прокрутка пейджером на телефоне, отступы одинаковые везде. */
export const BOARD_ROW_CLASS =
  'flex gap-3 overflow-x-auto overscroll-x-contain px-4 py-4 snap-x snap-mandatory scroll-px-4 lg:snap-none';

/**
 * Единая колонка канбан-досок: поверхность второго уровня, шапка с точкой,
 * названием и счётчиком, тело с собственной прокруткой. Так выглядят проектный
 * канбан, Discovery, R&D, спринты, «Сроки» и «Мой план».
 */
export function BoardColumn({
  title,
  titleNode,
  headingLevel = 2,
  count,
  dotClassName,
  dashed = false,
  dragOver = false,
  headerActions,
  bodyClassName,
  className,
  children,
  ...props
}: {
  title?: ReactNode;
  /** Заменяет заголовок целиком, например поле переименования фазы. */
  titleNode?: ReactNode;
  headingLevel?: 2 | 3;
  count?: ReactNode;
  /** false прячет точку, undefined — серая точка. */
  dotClassName?: string | false;
  dashed?: boolean;
  dragOver?: boolean;
  headerActions?: ReactNode;
  bodyClassName?: string;
  className?: string;
  children?: ReactNode;
} & React.ComponentProps<'section'>) {
  const Heading = headingLevel === 3 ? 'h3' : 'h2';
  return (
    <section
      {...props}
      className={cn(
        'relative flex flex-col rounded-ui border bg-surface-2 text-ink shadow-rest',
        dashed ? 'border-dashed opacity-80' : 'border-line',
        dragOver && 'border-accent bg-accent/10',
        className,
      )}
    >
      <div className="group flex shrink-0 items-center gap-2 border-b border-line px-3 py-2.5">
        {dotClassName !== false && (
          <span
            aria-hidden="true"
            className={cn('h-2 w-2 shrink-0 rounded-full', dotClassName || 'bg-ink-muted')}
          />
        )}
        {titleNode ??
          (title !== undefined && (
            <Heading
              className="min-w-0 flex-1 truncate text-sm font-bold text-ink"
              title={typeof title === 'string' ? title : undefined}
            >
              {title}
            </Heading>
          ))}
        {headerActions}
        {count !== undefined && (
          <span className="shrink-0 whitespace-nowrap text-xs tabular-nums text-ink-faint">
            {count}
          </span>
        )}
      </div>
      <div className={cn('min-h-0 flex-1 space-y-1.5 overflow-y-auto p-2', bodyClassName)}>
        {children}
      </div>
    </section>
  );
}
