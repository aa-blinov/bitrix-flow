'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Button } from '@/components/monos/Button';
import { Card } from '@/components/monos/Card';
import { SelectField } from '@/components/monos/SelectField';
import { Notice } from '@/components/monos/Notice';
import { useTaskToasts } from '@/components/monos/toast';
import LoadingState from '@/components/LoadingState';
import { t } from '@/lib/i18n';
import { SIZE_HOURS, SPRINT_SIZES, type SprintSize, type SizeHours } from '@/lib/sprint-shared';

// Часы размера задают ёмкость спринта и нагрузку. Часы выбираются из списка, а не
// вводятся руками: так не появляется 7,3 часа и «18ч» без пробела.
const HOUR_CHOICES = Array.from({ length: 40 }, (_, index) => index + 1);

export default function SizeHoursSettings({ onReady }: { onReady: () => void }) {
  const toasts = useTaskToasts();
  const [hours, setHours] = useState<SizeHours>(SIZE_HOURS);
  const [saved, setSaved] = useState<SizeHours | null>(null);
  const [failed, setFailed] = useState(false);
  const [forbidden, setForbidden] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setFailed(false);
    try {
      const response = await fetch('/api/admin/size-hours');
      if (response.status === 403) return setForbidden(true);
      if (!response.ok) throw new Error(`HTTP_${response.status}`);
      const data = (await response.json()).hours as SizeHours;
      setHours(data);
      setSaved(data);
    } catch {
      setFailed(true);
    } finally {
      onReady();
    }
  }, [onReady]);

  useEffect(() => {
    void load();
  }, [load]);

  const save = async () => {
    setBusy(true);
    try {
      const response = await fetch('/api/admin/size-hours', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ hours }),
      });
      if (!response.ok) throw new Error(`HTTP_${response.status}`);
      const data = (await response.json()).hours as SizeHours;
      setHours(data);
      setSaved(data);
      toasts.saved(t('Часы размеров сохранены'));
    } catch (error) {
      toasts.failed(t('Не удалось сохранить часы размеров'), error);
    } finally {
      setBusy(false);
    }
  };

  // Значение из настроек может быть дробным (старые данные): показываем его в списке,
  // иначе селект молча переключился бы на первое доступное.
  const optionsFor = useMemo(
    () => (value: number) => {
      const choices = HOUR_CHOICES.includes(value)
        ? HOUR_CHOICES
        : [...HOUR_CHOICES, value].sort((a, b) => a - b);
      return choices.map((item) => ({ value: String(item), label: `${item} ${t('ч')}` }));
    },
    [],
  );

  if (forbidden)
    return (
      <div className="space-y-2">
        <h2 className="text-lg font-bold text-ink">{t('Размеры задач')}</h2>
        <Notice>{t('Часы размеров меняет администратор.')}</Notice>
      </div>
    );

  return (
    <section className="space-y-4" aria-label={t('Размеры задач')}>
      <div>
        <h2 className="text-lg font-bold text-ink">{t('Размеры задач')}</h2>
        <p className="mt-1 text-sm text-ink-soft">
          {t(
            'Размер это тег задачи, а часы мы трактуем сами: по ним считаются ёмкость спринта и нагрузка человека.',
          )}
        </p>
      </div>
      <Card padding="md" className="space-y-3">
        {saved === null && !failed ? (
          <LoadingState compact />
        ) : (
          <>
            {failed && (
              <Notice tone="danger">
                {t('Не удалось загрузить часы размеров.')}{' '}
                <Button size="sm" variant="text" onClick={() => void load()}>
                  {t('Повторить')}
                </Button>
              </Notice>
            )}
            {SPRINT_SIZES.map((size: SprintSize) => (
              <div key={size} className="flex items-center gap-3">
                <span className="w-16 shrink-0 text-sm font-bold text-ink">{size}</span>
                <SelectField
                  size="sm"
                  className="w-28"
                  aria-label={t('Часы размера {0}', size)}
                  value={String(hours[size])}
                  options={optionsFor(hours[size])}
                  onChange={(event) =>
                    setHours((current) => ({ ...current, [size]: Number(event.target.value) }))
                  }
                />
                <span className="text-sm text-ink-soft">{t('часов на задачу')}</span>
              </div>
            ))}
            <p className="text-xs text-ink-soft">
              {t('XL не имеет часов: это пометка «разбейте», в спринт такая задача не попадает.')}
            </p>
            <Button
              className="max-sm:w-full"
              disabled={busy || JSON.stringify(hours) === JSON.stringify(saved)}
              onClick={() => void save()}
            >
              {t('Сохранить')}
            </Button>
          </>
        )}
      </Card>
    </section>
  );
}
