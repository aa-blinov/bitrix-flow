'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { RefreshCw } from 'lucide-react';
import { Badge } from '@/components/monos/Badge';
import { Button } from '@/components/monos/Button';
import { Card } from '@/components/monos/Card';
import { Notice } from '@/components/monos/Notice';
import { FONT } from '@/components/monos/scale';
import LoadingState from '@/components/LoadingState';
import PageHeader from '@/components/PageHeader';
import type { AdminStatus, Tone } from '@/lib/admin-status';
import { dateFormat, numberFormat, relativeFormat, t } from '@/lib/i18n';
import { cn } from '@/lib/utils';

// Опрос раз в 15 секунд: поллер задач ходит раз в минуту, очередь разбирается каждые
// 15 секунд, чаще смотреть нечего. Скрытая вкладка не опрашивает.
const REFRESH_MS = 15_000;

const WHEN = dateFormat({ dateStyle: 'medium', timeStyle: 'short' });
const TIME = dateFormat({ hour: '2-digit', minute: '2-digit', second: '2-digit' });
const COUNT = numberFormat();
const AGO = relativeFormat({ numeric: 'auto' });

function ago(at: number | null | undefined, now: number) {
  if (!at) return '—';
  const s = Math.round((at - now) / 1000);
  if (Math.abs(s) < 60) return AGO.format(s, 'second');
  if (Math.abs(s) < 3600) return AGO.format(Math.round(s / 60), 'minute');
  if (Math.abs(s) < 86400) return AGO.format(Math.round(s / 3600), 'hour');
  return AGO.format(Math.round(s / 86400), 'day');
}

const duration = (from: number | null, to: number | null) =>
  from && to ? t('{0} с', ((to - from) / 1000).toFixed(1)) : '—';

const CHECKS: Record<string, { title: () => string; about: () => string }> = {
  poller: {
    title: () => t('Поллер задач'),
    about: () =>
      t('Раз в минуту забирает изменённые задачи из портала, раз в 10 минут сверяет состав'),
  },
  queue: {
    title: () => t('События портала'),
    about: () => t('Очередь вебхуков: каждое событие перечитывает задачу в зеркало'),
  },
  hours: {
    title: () => t('Ночной сбор часов'),
    about: () => t('В 02:00 по Москве перечитывает списания за 10 недель'),
  },
  messenger: {
    title: () => t('События чата'),
    about: () => t('Читает очередь мессенджера, пока у человека открыта вкладка'),
  },
  digest: {
    title: () => t('Дайджест'),
    about: () => t('Еженедельная сводка в чат Битрикса'),
  },
  token: {
    title: () => t('Токен портала'),
    about: () => t('Через него работают фоновые процессы; обновляется сам'),
  },
};

const SUMMARIES: Record<string, () => string> = {
  ok: () => t('Работает'),
  mock: () => t('Mock-режим, выключен'),
  stopped: () => t('Не запущен'),
  stale: () => t('Давно нет успешного прохода'),
  starting: () => t('Запускается'),
  failed: () => t('Есть упавшие за сутки'),
  stuck: () => t('Очередь не разбирается'),
  missed: () => t('Сегодня не запускался'),
  running: () => t('Идёт сейчас'),
  idle: () => t('Нет открытых вкладок'),
  sent: () => t('На этой неделе отправлен'),
  waiting: () => t('Ждёт своего дня'),
  off: () => t('Не настроен'),
  missing: () => t('Нет токена'),
  never: () => t('Запусков ещё не было'),
};

const STATUS_TONE: Record<string, Tone> = {
  completed: 'success',
  done: 'success',
  running: 'neutral',
  pending: 'warning',
  processing: 'neutral',
  failed: 'danger',
};
const STATUS_LABEL: Record<string, () => string> = {
  completed: () => t('Готово'),
  done: () => t('Готово'),
  running: () => t('Идёт'),
  pending: () => t('Ждёт повтора'),
  processing: () => t('В работе'),
  failed: () => t('Упало'),
};

const WEEKDAYS = [
  () => t('воскресенье'),
  () => t('понедельник'),
  () => t('вторник'),
  () => t('среда'),
  () => t('четверг'),
  () => t('пятница'),
  () => t('суббота'),
];

function Section({
  title,
  aside,
  children,
}: {
  title: string;
  aside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="space-y-2">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-sm font-semibold text-ink">{title}</h2>
        {aside && <span className={FONT.dense}>{aside}</span>}
      </div>
      {children}
    </section>
  );
}

function Metric({ label, value, tone }: { label: string; value: ReactNode; tone?: Tone }) {
  return (
    <Card padding="sm" className="min-w-0">
      <p className={FONT.dense}>{label}</p>
      <p
        className={cn(
          'mt-1 text-2xl font-semibold tabular-nums',
          tone === 'danger'
            ? 'text-danger-text'
            : tone === 'warning'
              ? 'text-warning-text'
              : 'text-ink',
        )}
      >
        {value}
      </p>
    </Card>
  );
}

function Rows({ head, rows, empty }: { head: string[]; rows: ReactNode[][]; empty: string }) {
  if (!rows.length) return <Card className={FONT.body}>{empty}</Card>;
  return (
    <Card padding="none" className="overflow-x-auto">
      <table className="w-full text-left text-sm [&_td+td]:border-l [&_td+td]:border-line [&_th+th]:border-l [&_th+th]:border-line">
        <thead>
          <tr className="border-b border-line">
            {head.map((cell) => (
              <th
                key={cell}
                className="whitespace-nowrap px-3 py-2 text-xs font-medium text-ink-soft"
              >
                {cell}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {rows.map((row, i) => (
            <tr key={i}>
              {row.map((cell, j) => (
                <td key={j} className="px-3 py-2 align-top text-ink">
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}

function Status({ status }: { status: string }) {
  return (
    <Badge dot tone={STATUS_TONE[status] ?? 'neutral'}>
      {STATUS_LABEL[status]?.() ?? status}
    </Badge>
  );
}

const muted = 'text-xs text-ink-soft';

export default function AdminPage() {
  const [status, setStatus] = useState<AdminStatus | null>(null);
  const [forbidden, setForbidden] = useState(false);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [now, setNow] = useState(() => Date.now());

  const load = useCallback(async () => {
    try {
      const response = await fetch('/api/admin/status', { cache: 'no-store' });
      if (response.status === 403) return setForbidden(true);
      if (!response.ok) throw new Error(`HTTP_${response.status}`);
      setStatus(await response.json());
      setFailed(false);
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void load();
    }, REFRESH_MS);
    // «N секунд назад» тикает отдельно от загрузки, чтобы возраст не замирал между опросами.
    const clock = setInterval(() => setNow(Date.now()), 5_000);
    return () => {
      clearInterval(timer);
      clearInterval(clock);
    };
  }, [load]);

  const header = (
    <PageHeader
      title={t('Админка')}
      description={t('Фоновые процессы, очередь событий портала, доступы и данные')}
      actions={
        <div className="flex items-center gap-3">
          {status && (
            <span className={cn(muted, 'hidden sm:inline')}>
              {t('Обновлено {0}', ago(status.now, now))}
            </span>
          )}
          <Button
            size="sm"
            variant="secondary"
            disabled={loading}
            onClick={() => {
              setLoading(true);
              void load();
            }}
          >
            <RefreshCw size={14} strokeWidth={1.7} className={cn(loading && 'animate-spin')} />
            {t('Обновить')}
          </Button>
        </div>
      }
    />
  );

  if (!status)
    return (
      <div className="min-h-screen bg-canvas">
        {header}
        <div className="mx-auto max-w-6xl p-4 lg:p-6">
          {forbidden ? (
            <Notice tone="danger">{t('Раздел доступен только администраторам.')}</Notice>
          ) : failed ? (
            <div className="space-y-3">
              <Notice tone="danger">{t('Не удалось загрузить состояние.')}</Notice>
              <Button variant="secondary" disabled={loading} onClick={() => void load()}>
                {t('Повторить')}
              </Button>
            </div>
          ) : (
            <LoadingState />
          )}
        </div>
      </div>
    );

  const s = status;
  const q = s.queue;
  const p = s.process.poller;
  const at = (value: number | null | undefined) =>
    value ? <span title={WHEN.format(new Date(value))}>{ago(value, now)}</span> : '—';

  return (
    <div className="min-h-screen bg-canvas">
      {header}
      <div className="mx-auto max-w-6xl space-y-6 p-4 lg:p-6">
        {failed && (
          <Notice tone="warning">
            {t('Последнее обновление не удалось, данные могут быть старыми.')}
          </Notice>
        )}
        {s.warnings.map((warning) => (
          <Notice key={warning} tone="warning">
            {warning}
          </Notice>
        ))}

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {s.checks.map((check) => (
            <Card key={check.key} padding="md" className="flex min-w-0 flex-col gap-1.5">
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-semibold text-ink">{CHECKS[check.key]?.title()}</p>
                <Badge dot tone={check.tone}>
                  {check.tone === 'success'
                    ? t('норма')
                    : check.tone === 'warning'
                      ? t('внимание')
                      : check.tone === 'danger'
                        ? t('сбой')
                        : t('нет данных')}
                </Badge>
              </div>
              <p className="line-clamp-2 break-words text-sm text-ink" title={check.summary}>
                {SUMMARIES[check.summary]?.() ?? check.summary}
              </p>
              <p className={muted}>{CHECKS[check.key]?.about()}</p>
              <p className={cn(muted, 'mt-auto pt-1')}>
                {t('Последний успех: {0}', check.at ? ago(check.at, now) : '—')}
              </p>
            </Card>
          ))}
        </div>

        <Section
          title={t('Очередь событий портала')}
          aside={t('последнее разобрано {0}', ago(q.lastDoneAt, now))}
        >
          <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
            <Metric
              label={t('Ждут')}
              value={COUNT.format(q.byStatus.pending ?? 0)}
              tone={(q.byStatus.pending ?? 0) > 50 ? 'warning' : undefined}
            />
            <Metric label={t('В работе')} value={COUNT.format(q.byStatus.processing ?? 0)} />
            <Metric label={t('Разобрано за сутки')} value={COUNT.format(q.done24h)} />
            <Metric
              label={t('Упало за сутки')}
              value={COUNT.format(q.failed24h)}
              tone={q.failed24h ? 'danger' : undefined}
            />
            <Metric
              label={t('Упало всего')}
              value={COUNT.format(q.byStatus.failed ?? 0)}
              tone={q.byStatus.failed ? 'warning' : undefined}
            />
          </div>
          {q.byEvent24h.length > 0 && (
            <p className={muted}>
              {t('События за сутки:')}{' '}
              {q.byEvent24h.map((e) => `${e.event} ${COUNT.format(e.n)}`).join(' · ')}
            </p>
          )}
          <Rows
            empty={t('Ошибок в очереди нет.')}
            head={[t('Задача'), t('Событие'), t('Статус'), t('Попыток'), t('Ошибка'), t('Когда')]}
            rows={q.failures.map((job) => [
              <Link
                key="task"
                href={`/all-tasks?task=${job.taskId}`}
                className="text-accent-text hover:underline"
              >
                #{job.taskId}
              </Link>,
              <span key="event" className="whitespace-nowrap text-xs">
                {job.event}
              </span>,
              <Status key="status" status={job.status} />,
              <span key="attempts" className="tabular-nums">
                {job.attempts}
              </span>,
              <span
                key="error"
                className="line-clamp-2 break-words text-xs text-ink-soft"
                title={job.error}
              >
                {job.error}
              </span>,
              <span key="at" className="whitespace-nowrap text-xs">
                {at(job.at)}
              </span>,
            ])}
          />
        </Section>

        <div className="grid gap-6 lg:grid-cols-2">
          <Section title={t('Ночной сбор часов')} aside={t('последние 14 ночей')}>
            <Rows
              empty={t('Запусков ещё не было.')}
              head={[t('Ночь'), t('Статус'), t('Длительность'), t('Ошибка')]}
              rows={s.hours.runs.map((run) => [
                <span key="date" className="whitespace-nowrap tabular-nums">
                  {run.date}
                </span>,
                <Status key="status" status={run.status} />,
                <span key="d" className="tabular-nums">
                  {duration(run.startedAt, run.finishedAt)}
                </span>,
                <span key="e" className="text-xs text-danger-text">
                  {run.error}
                </span>,
              ])}
            />
          </Section>
          <Section title={t('Недели в сборе часов')} aside={t('когда каждую перечитали')}>
            <Rows
              empty={t('Недель ещё нет.')}
              head={[t('Неделя с'), t('Перечитана'), t('Ошибка')]}
              rows={s.hours.weeks.map((week) => [
                <span key="w" className="whitespace-nowrap tabular-nums">
                  {week.start}
                </span>,
                week.refreshing ? <Status key="r" status="running" /> : at(week.finishedAt),
                <span key="e" className="text-xs text-danger-text">
                  {week.error}
                </span>,
              ])}
            />
          </Section>
        </div>

        <div className="grid gap-6 lg:grid-cols-2">
          <Section title={t('Поллер задач')}>
            <Card padding="md">
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
                <dt className="text-ink-soft">{t('Успешный проход')}</dt>
                <dd className="text-ink">{at(p.lastOkAt)}</dd>
                <dt className="text-ink-soft">{t('Окно изменений с')}</dt>
                <dd className="text-ink">
                  {p.lastSyncAt ? TIME.format(new Date(p.lastSyncAt)) : '—'}
                </dd>
                <dt className="text-ink-soft">{t('Сверка состава')}</dt>
                <dd className="text-ink">{at(p.lastReconcileAt)}</dd>
                <dt className="text-ink-soft">{t('Проход идёт')}</dt>
                <dd className="text-ink">{p.inFlight ? t('да') : t('нет')}</dd>
                {p.lastError && (
                  <>
                    <dt className="text-ink-soft">{t('Ошибка')}</dt>
                    <dd className="break-words text-danger-text">{p.lastError}</dd>
                  </>
                )}
              </dl>
            </Card>
          </Section>
          <Section title={t('События чата по людям')}>
            <Rows
              empty={t('Опрос чата ещё ни для кого не запускался.')}
              head={[t('Человек'), t('Чтение'), t('Вкладка'), t('Ошибка')]}
              rows={s.messenger.people.map((person) => [
                person.name,
                at(person.lastOkAt),
                at(person.lastActive),
                <span key="e" className="text-xs text-danger-text">
                  {person.lastError}
                </span>,
              ])}
            />
          </Section>
        </div>

        <div className="grid gap-6 lg:grid-cols-2">
          <Section title={t('Доступы')}>
            <Card padding="md">
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
                <dt className="text-ink-soft">{t('Портал')}</dt>
                <dd className="text-ink">{s.access.portalToken?.domain || '—'}</dd>
                <dt className="text-ink-soft">{t('Токен установки')}</dt>
                <dd className="text-ink">
                  {s.access.portalToken?.owner || '—'},{' '}
                  {t('обновлён {0}', ago(s.access.portalToken?.updatedAt, now))}
                </dd>
                {s.access.personTokens.map((token) => (
                  <div key={token.name} className="contents">
                    <dt className="text-ink-soft">{t('Токен человека')}</dt>
                    <dd className="text-ink">
                      {token.name}, {t('обновлён {0}', ago(token.updatedAt, now))}
                    </dd>
                  </div>
                ))}
              </dl>
            </Card>
            <Rows
              empty={t('Активных сессий нет.')}
              head={[t('Сессия'), t('Вход'), t('Активность')]}
              rows={s.access.sessions.map((session) => [
                <span key="n" title={session.userAgent}>
                  {session.name}
                </span>,
                at(session.createdAt),
                at(session.lastSeenAt),
              ])}
            />
          </Section>
          <Section title={t('Журнал входов и действий')}>
            <Rows
              empty={t('Журнал пуст.')}
              head={[t('Кто'), t('Что'), t('Когда')]}
              rows={s.access.audit.map((entry) => [
                entry.actor,
                <span key="a" className="text-xs" title={entry.target}>
                  {entry.action}
                </span>,
                <span key="t" className="whitespace-nowrap text-xs">
                  {at(entry.at)}
                </span>,
              ])}
            />
          </Section>
        </div>

        <div className="grid gap-6 lg:grid-cols-2">
          <Section title={t('Дайджест')}>
            <Card padding="md" className="space-y-1.5 text-sm">
              <p className="text-ink">
                {s.digest.dialogId
                  ? t(
                      'В {0}, {1}, в {2}:00 по Москве',
                      s.digest.dialogId,
                      WEEKDAYS[s.digest.weekday]?.() ?? s.digest.weekday,
                      s.digest.hour,
                    )
                  : t('Получатель не задан, сводка не уходит')}
              </p>
              <p className={muted}>
                {s.digest.sent.length
                  ? t('Отправлен: {0}', s.digest.sent.map((entry) => entry.key).join(', '))
                  : t('Ещё не отправлялся')}
              </p>
            </Card>
          </Section>
          <Section title={t('Данные и процесс')}>
            <Card padding="md">
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
                <dt className="text-ink-soft">{t('Зеркало задач')}</dt>
                <dd className="tabular-nums text-ink">
                  {COUNT.format(s.data.counts.task_mirror ?? 0)}
                </dd>
                <dt className="text-ink-soft">{t('Проекты')}</dt>
                <dd className="tabular-nums text-ink">
                  {COUNT.format(s.data.counts.projects ?? 0)}
                </dd>
                <dt className="text-ink-soft">{t('Заданий синка в базе')}</dt>
                <dd className="tabular-nums text-ink">
                  {COUNT.format(s.data.counts.task_sync_jobs ?? 0)}
                </dd>
                <dt className="text-ink-soft">{t('Сводка проектов')}</dt>
                <dd className="text-ink">
                  {t('посчитана {0}', ago(s.data.summary?.calculatedAt, now))}
                  {s.data.summary?.stale && `, ${t('ждёт пересчёта')}`}
                </dd>
                <dt className="text-ink-soft">{t('Процесс')}</dt>
                <dd className="text-ink">
                  {t(
                    'работает {0} ч {1} мин',
                    Math.floor(s.process.uptimeS / 3600),
                    Math.floor((s.process.uptimeS % 3600) / 60),
                  )}
                </dd>
                <dt className="text-ink-soft">{t('Память')}</dt>
                <dd className="tabular-nums text-ink">
                  {t('{0} МБ, куча {1} МБ', s.process.rssMb, s.process.heapMb)} · Node{' '}
                  {s.process.node}
                </dd>
              </dl>
            </Card>
          </Section>
        </div>
      </div>
    </div>
  );
}
