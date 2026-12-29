'use client';

// Конструктор фильтров в духе Asana: выбираешь поле, потом значение, условие
// садится чипом в строку. До этого фильтры были фиксированным рядом селектов,
// которые занимали место даже когда не нужны, и добавить поле было нельзя.
//
// В наборе @monos/ui меню состоит из данных, а вложенных подменю и пунктов с
// галочками в нём нет. Поэтому фильтр собран из примитивов: чип для условия,
// панель (Popover) со списком полей и значениями. Мультивыбор живёт в панели,
// поэтому она не закрывается при выборе.

import { ChevronLeft, ChevronRight, Filter, Plus } from 'lucide-react';
import { useState } from 'react';
import { Badge } from '@/components/monos/Badge';
import { Button } from '@/components/monos/Button';
import { Checkbox } from '@/components/monos/Checkbox';
import { Chip } from '@/components/monos/Chip';
import { Popover } from '@/components/monos/Popover';
import { SearchField } from '@/components/monos/SearchField';
import { Separator } from '@/components/monos/Separator';
import { toolbarControl } from '@/components/monos/toolbar';
import {
  splitValues as splitFilterValues,
  type FilterField,
  type FilterFieldKey,
  type FilterPreset,
  type FilterValues,
} from '@/lib/task-filters';

export type {
  FilterField,
  FilterFieldKey,
  FilterOption,
  FilterPreset,
  FilterValues,
} from '@/lib/task-filters';
import { t } from '@/lib/i18n';
export { splitValues } from '@/lib/task-filters';

function optionLabel(field: FilterField, value: string): string {
  if (!field.multi) return field.options.find((option) => option.value === value)?.label || value;
  const selected = splitFilterValues(value, field.empty);
  const first = field.options.find((option) => option.value === selected[0])?.label || selected[0];
  return selected.length > 1 ? `${first} +${selected.length - 1}` : first;
}

function toggleValue(field: FilterField, current: string, option: string): string {
  const selected = splitFilterValues(current, field.empty);
  const next = selected.includes(option)
    ? selected.filter((item) => item !== option)
    : [...selected, option];
  return next.length ? next.join(',') : field.empty;
}

export default function TaskFilterBar({
  fields,
  values,
  presets,
  activePreset,
  onChange,
  onApplyPreset,
  onReset,
  stacked = false,
  presetVariant = 'quiet',
  scrollOnMobile = false,
}: {
  fields: FilterField[];
  values: FilterValues;
  presets?: FilterPreset[];
  activePreset?: string;
  onChange: (key: FilterFieldKey, value: string) => void;
  onApplyPreset?: (preset: FilterPreset) => void;
  onReset: () => void;
  /** На телефоне контролы идут колонкой во всю ширину. */
  stacked?: boolean;
  /** Пресеты по умолчанию тихие; на экранах, где это главный вход, они видны кнопками. */
  presetVariant?: 'quiet' | 'secondary';
  /** На телефоне одна строка с горизонтальной прокруткой вместо трёх рядов кнопок. */
  scrollOnMobile?: boolean;
}) {
  // Вложенное подменю уезжало за правый край экрана на телефоне, поэтому
  // значения выбранного поля показываются в той же панели: список полей
  // сменяется списком значений.
  const [drill, setDrill] = useState<FilterFieldKey | null>(null);
  const [pickerQuery, setPickerQuery] = useState('');
  const drillField = fields.find((field) => field.key === drill);

  const active = fields.filter((field) => values[field.key] !== field.empty);
  // В панели держим все поля, а не только незанятые: иначе после первой галочки
  // поле уходило из списка и отметить второе значение было нельзя.
  const available = fields;

  const valueRows = (field: FilterField, tall = false, query = '') =>
    field.options
      .filter(
        (option) => !query || option.label.toLocaleLowerCase('ru').includes(query.toLowerCase()),
      )
      .map((option) => {
        const checked = field.multi
          ? splitFilterValues(values[field.key], field.empty).includes(option.value)
          : values[field.key] === option.value;
        return (
          // Не label: галка приносит свой, а вложенные label браузер считает
          // некорректной разметкой и имя получается не тем.
          <div
            key={option.value}
            className={`flex cursor-pointer items-center gap-2 rounded-ui text-ink-soft hover:text-ink ${
              tall ? 'min-h-12 px-2 py-2 text-base' : 'min-h-8 px-1 py-1 text-sm'
            }`}
          >
            <Checkbox
              checked={checked}
              ariaLabel={option.label}
              onChange={() =>
                onChange(
                  field.key,
                  field.multi ? toggleValue(field, values[field.key], option.value) : option.value,
                )
              }
            />
            <span className="min-w-0 flex-1 truncate">{option.label}</span>
            {option.hint ? (
              <span className="text-whisper text-ink-faint">{option.hint}</span>
            ) : null}
          </div>
        );
      });

  return (
    <div className={stacked ? 'flex flex-col gap-2' : 'flex flex-wrap items-center gap-2'}>
      {presets?.length ? (
        <div
          className={`${stacked ? 'flex flex-wrap gap-2' : 'flex items-center gap-1.5'} ${
            scrollOnMobile && !stacked
              ? // Пресеты и компактная кнопка фильтра делят одну строку на телефоне.
                'max-sm:order-1 max-sm:min-w-0 max-sm:flex-1 max-sm:flex-nowrap max-sm:gap-1 max-sm:overflow-x-auto max-sm:[scrollbar-width:none] max-sm:[&::-webkit-scrollbar]:hidden [&>*]:shrink-0'
              : ''
          }`}
        >
          {presets.map((preset) => (
            <Button
              key={preset.id}
              variant={
                activePreset === preset.id
                  ? presetVariant === 'quiet' && !stacked
                    ? 'secondary'
                    : 'primary'
                  : stacked && presetVariant === 'quiet'
                    ? 'secondary'
                    : presetVariant
              }
              size="sm"
              className={`${toolbarControl}${stacked ? ' border-line-control' : ''}${
                scrollOnMobile && !stacked ? ' max-sm:px-2.5' : ''
              }`}
              onClick={() => onApplyPreset?.(preset)}
            >
              {preset.label}
            </Button>
          ))}
        </div>
      ) : null}

      {active.length > 0 && (
        <div
          className={
            scrollOnMobile && !stacked
              ? 'contents max-sm:order-3 max-sm:flex max-sm:w-full max-sm:flex-wrap max-sm:items-center max-sm:gap-2'
              : 'contents'
          }
        >
          {active.map((field) => (
            <Chip
              key={field.key}
              tone="accent"
              size="md"
              removable
              removeLabel={t('Убрать фильтр «{0}»', field.label)}
              onRemove={() => onChange(field.key, field.empty)}
            >
              {field.toggle
                ? field.label
                : `${field.label}: ${optionLabel(field, values[field.key])}`}
            </Chip>
          ))}
        </div>
      )}

      {/* На телефоне (stacked в нижней шторке) второй уровень живёт внутри
          той же шторки: список полей сменяется списком значений, а не
          поповером поверх шторки. */}
      {stacked ? (
        drillField ? (
          <div className="flex flex-col gap-2">
            <button
              type="button"
              onClick={() => {
                setDrill(null);
                setPickerQuery('');
              }}
              className="flex min-h-11 items-center gap-1 self-start text-sm font-bold text-ink"
            >
              <ChevronLeft size={18} strokeWidth={1.7} />
              {t('Фильтры')}
            </button>
            <div className="text-base font-bold text-ink">{drillField.label}</div>
            {drillField.options.length > 8 && (
              <SearchField
                value={pickerQuery}
                onChange={setPickerQuery}
                placeholder={t('Поиск значения')}
                label={t('Поиск значения')}
                size="sm"
                className="w-full"
              />
            )}
            <div className="flex flex-col gap-0.5">{valueRows(drillField, true, pickerQuery)}</div>
            <Button
              onClick={() => {
                setDrill(null);
                setPickerQuery('');
              }}
            >
              {t('Готово')}
            </Button>
          </div>
        ) : (
          <div className="flex flex-col">
            {available.map((field) => {
              if (field.toggle) {
                const checked = values[field.key] === field.options[0]?.value;
                return (
                  <div
                    key={field.key}
                    className="flex min-h-12 items-center gap-2 border-b border-line px-1 text-sm text-ink-soft"
                  >
                    <Checkbox
                      checked={checked}
                      ariaLabel={field.label}
                      onChange={() =>
                        onChange(field.key, checked ? field.empty : (field.options[0]?.value ?? ''))
                      }
                    />
                    <span className="min-w-0 flex-1 truncate">{field.label}</span>
                  </div>
                );
              }
              return (
                <button
                  key={field.key}
                  type="button"
                  onClick={() => {
                    setDrill(field.key);
                    setPickerQuery('');
                  }}
                  className="flex min-h-12 w-full items-center gap-2 border-b border-line px-1 text-left text-sm text-ink-soft"
                >
                  <span className="min-w-0 flex-1 truncate">{field.label}</span>
                  {values[field.key] !== field.empty && (
                    <span className="min-w-0 max-w-[45%] truncate text-ink-faint">
                      {optionLabel(field, values[field.key])}
                    </span>
                  )}
                  <ChevronRight size={16} strokeWidth={1.7} className="shrink-0 text-ink-faint" />
                </button>
              );
            })}
          </div>
        )
      ) : (
        <Popover
          className={scrollOnMobile ? 'max-sm:order-2 max-sm:shrink-0' : undefined}
          align={scrollOnMobile ? 'end' : 'start'}
          onOpenChange={(open) => {
            if (!open) setDrill(null);
          }}
          // Список полей помещается целиком: из-за стандартных полей и паддинга
          // панель при тех же строках вылезала за max-h и получала скролл.
          panelClassName="max-h-[min(36rem,calc(100dvh-6rem))] p-2"
          trigger={
            <Button
              variant="secondary"
              size="sm"
              aria-label={t('Фильтр')}
              className={`${toolbarControl} ${stacked ? 'w-full justify-center' : ''} ${
                scrollOnMobile ? 'max-sm:w-11 max-sm:shrink-0 max-sm:px-0' : ''
              }`}
              icon={scrollOnMobile ? undefined : <Plus size={14} strokeWidth={1.7} />}
            >
              {scrollOnMobile ? (
                <>
                  <Filter size={16} strokeWidth={1.7} className="sm:hidden" />
                  <span className="hidden sm:inline-flex sm:items-center sm:gap-1.5">
                    <Plus size={14} strokeWidth={1.7} />
                    {t('Фильтр')}
                  </span>
                </>
              ) : (
                t('Фильтр')
              )}
            </Button>
          }
        >
          <div className="w-72 max-w-[calc(100vw-2rem)]">
            {drillField ? (
              <>
                <button
                  type="button"
                  onClick={() => setDrill(null)}
                  className="flex min-h-8 w-full items-center gap-2 rounded-ui px-1 text-xs font-bold uppercase tracking-widest text-ink-soft transition-colors duration-fast hover:text-ink"
                >
                  <ChevronLeft size={14} strokeWidth={1.7} />
                  {drillField.label}
                </button>
                <Separator className="my-1" />
                <div className="flex flex-col gap-0.5">{valueRows(drillField)}</div>
              </>
            ) : (
              <>
                <p className="px-1 py-1 text-xs font-bold uppercase tracking-widest text-ink-faint">
                  {t('Фильтровать по полю')}
                </p>
                <Separator className="my-1" />
                <div className="flex flex-col gap-0.5">
                  {available.map((field) =>
                    field.toggle ? (
                      <button
                        key={field.key}
                        type="button"
                        onClick={() => onChange(field.key, field.options[0]?.value ?? '')}
                        className="flex min-h-8 w-full items-center rounded-ui px-2 text-left text-sm text-ink-soft transition-colors duration-fast hover:bg-surface hover:text-ink"
                      >
                        {field.label}
                      </button>
                    ) : (
                      <button
                        key={field.key}
                        type="button"
                        onClick={() => setDrill(field.key)}
                        className="flex min-h-8 w-full items-center rounded-ui px-2 text-left text-sm text-ink-soft transition-colors duration-fast hover:bg-surface hover:text-ink"
                      >
                        {field.label}
                      </button>
                    ),
                  )}
                </div>
              </>
            )}
          </div>
        </Popover>
      )}

      {active.length > 0 && !(stacked && drillField) ? (
        <Button
          variant="quiet"
          size="sm"
          className={`${toolbarControl} ${stacked ? 'w-full' : ''} ${
            scrollOnMobile && !stacked ? 'max-sm:order-4 max-sm:ml-auto' : ''
          } text-ink-soft`}
          onClick={onReset}
          icon={<Filter size={14} strokeWidth={1.7} />}
          trailing={<Badge tone="neutral">{active.length}</Badge>}
        >
          {t('Сбросить')}
        </Button>
      ) : null}
    </div>
  );
}
