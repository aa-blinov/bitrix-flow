'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import LoadingState from '@/components/LoadingState';
import BoardHeader from '@/components/BoardHeader';
import { Button } from '@/components/monos/Button';
import { useConfirm } from '@/components/monos/confirm-dialog';
import { ganttSpan, type GanttLink } from '@/lib/gantt';
import { dateFormat, t } from '@/lib/i18n';
import { useProjectTasks, useTaskModal } from './shared';
import { taskMetaText } from '@/components/TaskTypePriority';

const DAY = 86_400_000;
// Масштаб как в Asana Timeline: день с числами, неделя, месяц одним взглядом.
const DAY_WIDTHS = { day: 28, week: 12, month: 5 } as const;
type GanttScale = keyof typeof DAY_WIDTHS;
// Строка 44px, чтобы полоса задачи целиком была тач-зоной на телефоне.
const ROW = 44;
const BAR_H = 20;
// Задачи, созданные год назад, растянули бы шкалу на метры: показываем до восьми месяцев.
const MAX_DAYS = 240;
const MONTH = dateFormat({ month: 'long', year: 'numeric' });
const DAY_MONTH = dateFormat({ day: 'numeric', month: 'short' });

const startOfDay = (time: number) => {
  const day = new Date(time);
  day.setHours(0, 0, 0, 0);
  return day.getTime();
};

/** Вид «Гант»: полосы задач по датам и связи «финиш → старт» из портала. */
export default function ProjectGantt({
  projectId,
  toolbar,
  createAction,
  roadmap = false,
  client = 'all',
}: {
  projectId: string;
  toolbar: ReactNode;
  createAction?: ReactNode;
  roadmap?: boolean;
  client?: string;
}) {
  const { tasks, failed, truncated, reload } = useProjectTasks(projectId, { roadmap, client });
  const { open, modal } = useTaskModal(tasks);
  const confirm = useConfirm();
  const [links, setLinks] = useState<GanttLink[]>([]);
  const [linkFrom, setLinkFrom] = useState<string | null>(null);
  const [scale, setScale] = useState<GanttScale>('day');
  const dayWidth = DAY_WIDTHS[scale];
  const [error, setError] = useState('');
  const [now] = useState(() => Date.now());

  const rows = useMemo(() => {
    // Шкала при открытии прокручивается к сегодняшнему дню. Если сверху стоят самые
    // старые задачи, их полосы уже позади этого окна: слева видны названия, а справа
    // пустая сетка. Сначала показываем задачи, чьи полосы идут сейчас или ближе всего
    // к сегодняшнему дню — их бары попадают на первый экран.
    const distanceFromNow = (span: { start: number; end: number }) =>
      span.start > now ? span.start - now : span.end < now ? now - span.end : 0;
    return (tasks || [])
      .filter((task) => !roadmap || !task.parentId)
      .map((task) => ({ task, span: ganttSpan(task) }))
      .filter(
        (row): row is { task: (typeof row)['task']; span: NonNullable<(typeof row)['span']> } =>
          Boolean(row.span),
      )
      .sort((a, b) => {
        const da = distanceFromNow(a.span);
        const db = distanceFromNow(b.span);
        return da !== db ? da - db : a.span.start - b.span.start;
      });
  }, [tasks, now]);

  const idsKey = rows.map((row) => row.task.id).join(',');
  const loadLinks = useCallback(async () => {
    if (roadmap || !idsKey) return;
    try {
      const response = await fetch(`/api/projects/gantt?ids=${idsKey}`);
      if (!response.ok) throw new Error();
      setLinks((await response.json()).links || []);
    } catch {
      setError(t('Не удалось загрузить связи задач.'));
    }
  }, [idsKey, roadmap]);
  useEffect(() => {
    void loadLinks();
  }, [loadLinks]);

  const range = useMemo(() => {
    if (!rows.length) return null;
    const last = Math.max(...rows.map((row) => row.span.end));
    // Сегодня попадает на шкалу, только если недалеко от задач: иначе старый проект
    // уезжал бы в левый край, а справа тянулись бы пустые месяцы.
    const end = startOfDay(now > last && now - last < 60 * DAY ? now : last) + 3 * DAY;
    const first = startOfDay(Math.min(...rows.map((row) => row.span.start))) - 2 * DAY;
    const start = Math.max(first, end - MAX_DAYS * DAY);
    return { start, days: Math.round((end - start) / DAY) };
  }, [rows, now]);

  const changeLink = async (method: 'POST' | 'DELETE', from: string, to: string) => {
    setError('');
    try {
      const response = await fetch('/api/projects/gantt', {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ from, to }),
      });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        setError(data.message || t('Не удалось изменить связь'));
        return;
      }
      await loadLinks();
    } catch {
      setError(t('Не удалось изменить связь'));
    }
  };

  const pick = (taskId: string) => {
    if (roadmap || !linkFrom) return void open(taskId);
    const from = linkFrom;
    setLinkFrom(null);
    if (from === taskId || links.some((link) => link.from === from && link.to === taskId)) return;
    void changeLink('POST', from, taskId);
  };

  const removeLink = async (link: GanttLink) => {
    const title = (id: string) => rows.find((row) => row.task.id === id)?.task.title || `#${id}`;
    const agreed = await confirm({
      title: t('Удалить связь?'),
      description: t('«{0}» больше не будет ждать «{1}».', title(link.to), title(link.from)),
      confirmLabel: t('Удалить'),
      destructive: true,
    });
    if (agreed) await changeLink('DELETE', link.from, link.to);
  };

  const x = (time: number) => ((time - (range?.start || 0)) / DAY) * dayWidth;

  // Шкала начинается со старейшей задачи: в живом проекте это месяцы назад, и вид открывался
  // на пустом июле. Прокручиваем к сегодняшнему дню, если он на шкале.
  const scroller = useRef<HTMLDivElement>(null);
  const rangeStart = range?.start;
  const rangeDays = range?.days;
  useEffect(() => {
    const element = scroller.current;
    if (!element || rangeStart === undefined || rangeDays === undefined) return;
    const today = ((now - rangeStart) / DAY) * dayWidth;
    // Сегодня за шкалой у старых проектов: без проверки вид открывался на пустом хвосте
    // после последней задачи, полос на экране не было вообще.
    if (today < 0 || today > rangeDays * dayWidth) {
      element.scrollLeft = 0;
      return;
    }
    const maxScroll = Math.max(0, rangeDays * dayWidth - element.clientWidth);
    element.scrollLeft = Math.min(Math.max(0, today - element.clientWidth / 2), maxScroll);
  }, [rangeStart, rangeDays, now, dayWidth]);
  const rowIndex = new Map(rows.map((row, index) => [row.task.id, index]));
  const days = range ? Array.from({ length: range.days }, (_, i) => range.start + i * DAY) : [];
  const width = days.length * dayWidth;
  const todayX = x(now);
  const fromTitle = rows.find((row) => row.task.id === linkFrom)?.task.title;

  return (
    <div>
      <BoardHeader
        leading={toolbar}
        leadingFullRowOnMobile
        actionsFullRowOnMobile
        loading={!tasks && !failed}
        actions={
          <>
            {range ? (
              <div
                role="group"
                aria-label={t('Масштаб шкалы')}
                className="flex items-center gap-0.5 rounded-ui border border-line-control bg-surface p-0.5 max-sm:w-full"
              >
                {(
                  [
                    ['day', t('Дни')],
                    ['week', t('Недели')],
                    ['month', t('Месяцы')],
                  ] as Array<[GanttScale, string]>
                ).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={scale === value}
                    onClick={() => setScale(value)}
                    className={`rounded-[calc(var(--ui-radius)-2px)] px-2 py-1 text-xs max-sm:min-h-11 max-sm:flex-1 max-sm:px-3 ${
                      scale === value
                        ? 'bg-[color-mix(in_srgb,var(--ui-accent)_12%,transparent)] font-bold text-ink shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--ui-accent)_45%,transparent)]'
                        : 'text-ink-soft hover:bg-surface hover:text-ink'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            ) : null}
            {createAction}
          </>
        }
      />
      {truncated && (
        <p role="alert" className="px-4 pb-2 text-sm text-danger-text lg:px-6">
          {t('Показаны не все задачи проекта: список обрезан после 500 задач.')}
        </p>
      )}
      {linkFrom && (
        <div
          role="status"
          className="mx-4 mb-2 flex items-center gap-3 rounded-ui border border-accent bg-surface px-3 py-2 text-sm lg:mx-6"
        >
          <span className="min-w-0 flex-1">
            {t('Выберите задачу, которая начнётся после «{0}»', fromTitle || '')}
          </span>
          <Button size="sm" variant="secondary" onClick={() => setLinkFrom(null)}>
            {t('Отмена')}
          </Button>
        </div>
      )}
      {error && (
        <p role="alert" className="px-4 pb-2 text-sm text-danger-text lg:px-6">
          {error}
        </p>
      )}
      {failed ? (
        <div
          role="alert"
          className="flex flex-col items-center gap-2 px-4 py-8 text-center text-danger-text lg:px-6"
        >
          <p>{t('Не удалось загрузить задачи проекта.')}</p>
          <Button size="sm" variant="secondary" onClick={() => void reload()}>
            {t('Повторить')}
          </Button>
        </div>
      ) : !tasks ? (
        <LoadingState />
      ) : !range ? (
        <p className="px-4 py-8 text-center text-sm text-ink-soft lg:px-6">
          {t('У открытых задач проекта нет дат, Ганту нечего показать.')}
        </p>
      ) : (
        <div className="mx-4 mb-6 flex overflow-hidden rounded-ui border border-line bg-surface lg:mx-6">
          <div className="w-72 shrink-0 border-r border-line max-sm:w-32">
            <div className="h-12 border-b border-line" />
            {rows.map(({ task }) => {
              const overdue = Boolean(task.dueDate) && new Date(task.dueDate!).getTime() < now;
              return (
                <button
                  key={task.id}
                  type="button"
                  onClick={() => void open(task.id)}
                  title={task.title}
                  style={{ height: ROW }}
                  className="flex w-full items-center border-b border-line px-3 text-left text-sm hover:bg-surface-2"
                >
                  <span
                    className={`min-w-0 flex-1 truncate ${
                      overdue ? 'text-danger-text' : 'text-ink'
                    }`}
                  >
                    {projectId === 'all' && task.projectName ? (
                      <>
                        {/* На телефоне колонка названий узкая: префикс проекта съедал всё место, оставляя обрезанное имя проекта вместо названия задачи. */}
                        <span className="max-sm:hidden">{task.projectName} - </span>
                        {task.title}
                      </>
                    ) : (
                      task.title
                    )}
                  </span>
                </button>
              );
            })}
          </div>
          <div ref={scroller} className="min-w-0 flex-1 overflow-x-auto">
            {/* Полоса тянется на всю ширину панели: в Asana сетка и строки не обрываются
                у последней даты, пустой хвост справа не выглядит отдельным окном. */}
            <div className="relative" style={{ width: `max(${width}px, 100%)` }}>
              {/* Выходные едва отличаются от подложки: по ним видно недели. Полосы
                  поверх сплошные, поэтому выходные больше не режут их на куски. */}
              {days.map((day) =>
                [0, 6].includes(new Date(day).getDay()) ? (
                  <div
                    key={day}
                    style={{ left: x(day), width: dayWidth }}
                    className="absolute inset-y-0 bg-surface-2"
                  />
                ) : null,
              )}
              {days
                .filter((day) => new Date(day).getDay() === 1)
                .map((day) => (
                  <div
                    key={day}
                    style={{ left: x(day) }}
                    className="absolute inset-y-0 w-px bg-line"
                  />
                ))}
              {todayX >= 0 && todayX <= width && (
                <div
                  aria-hidden="true"
                  style={{ left: todayX }}
                  className="absolute inset-y-0 w-px bg-accent-text"
                />
              )}
              <div className="relative flex h-12 flex-col border-b border-line">
                <div className="relative h-6">
                  {days
                    // Подпись первого неполного месяца не наезжает на следующую.
                    .filter((day, i) =>
                      i === 0 ? new Date(day).getDate() <= 24 : new Date(day).getDate() === 1,
                    )
                    .map((day) => (
                      <span
                        key={day}
                        style={{ left: x(day) + 4 }}
                        className="absolute top-1 text-xs font-bold whitespace-nowrap text-ink-soft first-letter:uppercase"
                      >
                        {MONTH.format(day)}
                      </span>
                    ))}
                </div>
                <div className="flex h-6">
                  {days.map((day) => (
                    <span
                      key={day}
                      style={{ width: dayWidth }}
                      className="shrink-0 text-center text-xs leading-6 text-ink-faint"
                    >
                      {scale === 'day' || new Date(day).getDay() === 1
                        ? new Date(day).getDate()
                        : ''}
                    </span>
                  ))}
                </div>
              </div>
              <div className="relative" style={{ height: rows.length * ROW }}>
                {rows.map((row, index) => (
                  <div
                    key={row.task.id}
                    style={{ top: (index + 1) * ROW - 1 }}
                    className="absolute inset-x-0 h-px bg-line"
                  />
                ))}
                {rows.map(({ task, span }, index) => {
                  const left = Math.max(0, x(span.start));
                  const right = Math.max(left + 8, x(span.end));
                  const overdue = Boolean(task.dueDate) && new Date(task.dueDate!).getTime() < now;
                  const rangeText = `${DAY_MONTH.format(span.start)} → ${DAY_MONTH.format(span.end)}`;
                  const meta =
                    taskMetaText(task.tags, projectId === 'all' ? task.projectName : '') || '';
                  return (
                    <div
                      key={task.id}
                      style={{
                        top: index * ROW,
                        left,
                        width: right - left,
                        height: ROW,
                      }}
                      className="group absolute flex items-center"
                    >
                      {/* Как в Asana Timeline: название живёт только в левой колонке,
                          полоса сплошная и без текста, детали видны в подсказке.
                          Кнопка занимает всю высоту строки: на телефоне в неё легко попасть. */}
                      <button
                        type="button"
                        onClick={() => pick(task.id)}
                        aria-label={
                          linkFrom
                            ? t('Начать после выбранной: {0}', task.title)
                            : t('Открыть задачу {0}', task.title)
                        }
                        title={[task.title, rangeText, meta, overdue ? t('Просрочена') : '']
                          .filter(Boolean)
                          .join('\n')}
                        className="flex h-full w-full items-center focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
                      >
                        <span
                          style={{ height: BAR_H }}
                          className={`block w-full rounded-ui transition-shadow hover:ring-2 hover:ring-ink-soft ${
                            overdue
                              ? 'bg-danger-text'
                              : span.planned
                                ? 'bg-accent-text'
                                : 'border border-line-strong bg-[color-mix(in_srgb,var(--ui-accent)_28%,var(--ui-surface))]'
                          } ${linkFrom && linkFrom !== task.id ? 'ring-2 ring-ink' : ''}`}
                        />
                      </button>
                      {!roadmap && !linkFrom && (
                        <button
                          type="button"
                          aria-label={t('Связать: после «{0}»', task.title)}
                          title={t('Связать с задачей, которая начнётся после этой')}
                          onClick={() => setLinkFrom(task.id)}
                          className="absolute top-1/2 right-2 z-10 flex size-11 -translate-y-1/2 items-center justify-center rounded-full opacity-0 focus-visible:opacity-100 group-hover:opacity-100 max-sm:opacity-100 sm:right-[-0.375rem] sm:size-3 sm:border sm:border-line-strong sm:bg-canvas"
                        >
                          <span
                            className="size-3 rounded-full border border-line-strong bg-canvas sm:hidden"
                            aria-hidden="true"
                          />
                        </button>
                      )}
                    </div>
                  );
                })}
                {!roadmap && (
                  <svg
                    className="pointer-events-none absolute inset-0"
                    width={width}
                    height={rows.length * ROW}
                  >
                    <defs>
                      <marker
                        id="gantt-arrow"
                        markerWidth="6"
                        markerHeight="6"
                        refX="5"
                        refY="3"
                        orient="auto"
                      >
                        <path d="M0,0 L6,3 L0,6 z" className="fill-ink-soft" />
                      </marker>
                    </defs>
                    {links.map((link) => {
                      const fromIndex = rowIndex.get(link.from);
                      const toIndex = rowIndex.get(link.to);
                      if (fromIndex === undefined || toIndex === undefined) return null;
                      const fromRow = rows[fromIndex];
                      const toRow = rows[toIndex];
                      const x1 = x(fromRow.span.end);
                      const y1 = fromIndex * ROW + ROW / 2;
                      const x2 = Math.max(0, x(toRow.span.start));
                      const y2 = toIndex * ROW + ROW / 2;
                      const bend = Math.max(x1 + 8, x2 - 8);
                      const d = `M${x1},${y1} H${bend} V${y2} H${x2}`;
                      return (
                        <g key={`${link.from}-${link.to}`}>
                          <path
                            d={d}
                            fill="none"
                            className="stroke-ink-soft"
                            strokeWidth={1.2}
                            markerEnd="url(#gantt-arrow)"
                          />
                          {/* Широкая прозрачная линия поверх: по тонкой стрелке не попасть. */}
                          <path
                            d={d}
                            fill="none"
                            stroke="transparent"
                            strokeWidth={10}
                            className="pointer-events-auto cursor-pointer"
                            role="button"
                            tabIndex={0}
                            aria-label={t('Связь: {0} → {1}', fromRow.task.title, toRow.task.title)}
                            onClick={() => void removeLink(link)}
                            onKeyDown={(event) => {
                              if (event.key !== 'Enter' && event.key !== ' ') return;
                              event.preventDefault();
                              void removeLink(link);
                            }}
                          />
                        </g>
                      );
                    })}
                  </svg>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
      {modal}
    </div>
  );
}
