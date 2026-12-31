'use client';

import { DateField } from '@/components/monos/DateField';
import { SegmentedControl } from '@/components/monos/SegmentedControl';
import { PRESETS, type Preset } from '@/lib/pm-report-meta';
import { t } from '@/lib/i18n';
import { cn } from '@/lib/utils';

/**
 * Один период на аналитике, дашбордах, сводке и отчётах: пресеты и две даты.
 * Даты применяются сразу при выборе, без отдельной кнопки «Применить».
 */
export default function PeriodFilter({
  from,
  to,
  onChange,
  className,
}: {
  from: string;
  to: string;
  onChange: (next: { from: string; to: string }) => void;
  className?: string;
}) {
  const preset =
    (Object.keys(PRESETS) as Preset[]).find((key) => {
      const value = PRESETS[key]();
      return value.from === from && value.to === to;
    }) || '';
  return (
    <div className={cn('flex flex-wrap items-center gap-2', className)}>
      <SegmentedControl
        size="sm"
        wrap
        value={preset}
        onChange={(value) => onChange(PRESETS[value as Preset]())}
        options={[
          { value: 'month', label: t('Этот месяц') },
          { value: 'previous', label: t('Прошлый месяц') },
          { value: 'quarter', label: t('Квартал') },
          { value: 'three', label: t('3 месяца') },
        ]}
      />
      <div className="flex min-w-0 items-center gap-2 max-sm:w-full">
        <DateField
          variant="boxed"
          size="sm"
          value={from}
          onChange={(value) => value && onChange({ from: value, to })}
          className="min-w-0 max-sm:flex-1 sm:w-36"
          aria-label={t('Начальная дата периода')}
        />
        <DateField
          variant="boxed"
          size="sm"
          value={to}
          onChange={(value) => value && onChange({ from, to: value })}
          className="min-w-0 max-sm:flex-1 sm:w-36"
          aria-label={t('Конечная дата периода')}
        />
      </div>
    </div>
  );
}
