import { cn } from '@/lib/utils';
import { t } from '@/lib/i18n';
import { Spinner } from './monos/Spinner';

/**
 * Единый лоадер. Крутилка появляется с задержкой: быстрая загрузка проходит без вспышки, а
 * не мигает кругом на долю секунды. Занимает весь контейнер и центрируется по двум осям.
 * `compact` уменьшает минимальную высоту для карточек, колонок чата и сайдбара.
 */
export default function LoadingState({
  label = t('Загрузка…'),
  compact = false,
  className,
}: {
  label?: string;
  compact?: boolean;
  className?: string;
}) {
  return (
    <div
      role="status"
      className={cn(
        'flex h-full min-h-24 flex-1 items-center justify-center',
        compact ? '' : 'min-h-72',
        className,
      )}
    >
      <div className="animate-loader-in text-center">
        <Spinner
          size="xl"
          className="mx-auto mb-3 h-8 w-8 text-ink-soft [&>svg]:h-full [&>svg]:w-full"
        />
        <p className="text-xs uppercase tracking-widest text-ink-faint">{label}</p>
      </div>
    </div>
  );
}
