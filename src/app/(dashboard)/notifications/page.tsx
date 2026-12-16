'use client';

import Link from 'next/link';
import { CheckCircle2, MessageSquareText, Pencil, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Card } from '@/components/monos/Card';
import { Button } from '@/components/monos/Button';
import LoadingState from '@/components/LoadingState';
import BitrixText from '@/components/BitrixText';
import { pageNumbers } from '@/lib/pagination';
import PageHeader from '@/components/PageHeader';
import PortalNotifications from '@/components/PortalNotifications';
import { SegmentedControl } from '@/components/monos/SegmentedControl';
import { toolbarSelect } from '@/components/monos/toolbar';
import { unreadBadge } from '@/lib/utils';
import { SelectField } from '@/components/monos/SelectField';
import { Checkbox } from '@/components/monos/Checkbox';
import { useConfirm } from '@/components/monos/confirm-dialog';
import { useKanbanStore } from '@/store/kanban';
import { dateFormat, t } from '@/lib/i18n';
import { groupNotices, type Notice } from '@/lib/notifications';

function noticeIcon(type: string) {
  if (type === 'comment_added')
    return <MessageSquareText className="size-4 text-info-text" strokeWidth={1.7} />;
  if (type === 'task_added')
    return <CheckCircle2 className="size-4 text-success-text" strokeWidth={1.7} />;
  if (type === 'task_deleted')
    return <Trash2 className="size-4 text-danger-text" strokeWidth={1.7} />;
  return <Pencil className="size-4 text-warning-text" strokeWidth={1.7} />;
}

function noticeLabel(type: string) {
  if (type === 'comment_added') return t('Комментарий');
  if (type === 'task_added') return t('Новая задача');
  if (type === 'task_deleted') return t('Удаление задачи');
  if (type === 'sprint_overload') return t('Перегрузка спринта');
  return t('Изменение задачи');
}

const NOTICE_DATE = dateFormat({ dateStyle: 'medium', timeStyle: 'short' });
// Столько же отдаёт сервер за страницу (потолок), выше не поднять без правки API.
const PAGE_SIZE = 200;

const TYPE_OPTIONS = [
  {
    value: 'all',
    get label() {
      return t('Все события');
    },
  },
  {
    value: 'comment_added',
    get label() {
      return t('Комментарии');
    },
  },
  {
    value: 'task_updated',
    get label() {
      return t('Изменения задач');
    },
  },
  {
    value: 'task_added',
    get label() {
      return t('Новые задачи');
    },
  },
  {
    value: 'task_deleted',
    get label() {
      return t('Удаления');
    },
  },
  {
    value: 'sprint_overload',
    get label() {
      return t('Перегрузка спринта');
    },
  },
];

async function fetchPage(
  page: number,
  filters: { projectId: string; type: string; important: boolean; wholePortal: boolean },
  signal?: AbortSignal,
): Promise<{ notifications: Notice[]; total: number }> {
  const params = new URLSearchParams({ limit: String(PAGE_SIZE), page: String(page) });
  if (filters.projectId !== 'all') params.set('projectId', filters.projectId);
  if (filters.type !== 'all') params.set('type', filters.type);
  if (filters.important) params.set('important', '1');
  if (filters.wholePortal) params.set('scope', 'all');
  const response = await fetch(`/api/notifications?${params}`, { signal });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const data = await response.json();
  return { notifications: data.notifications || [], total: Number(data.total) || 0 };
}

export default function NotificationsPage() {
  const confirm = useConfirm();
  const [items, setItems] = useState<Notice[]>([]);
  const [source, setSource] = useState<'events' | 'portal'>('events');
  const [portalUnread, setPortalUnread] = useState(0);
  // Счётчик колокольчика берём сразу, не открывая вкладку: открытие отметит всё прочитанным.
  useEffect(() => {
    fetch('/api/portal-notifications?count=1')
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => setPortalUnread(Number(data?.unread) || 0))
      .catch(() => {});
  }, []);
  const [loading, setLoading] = useState(true);
  const [clearing, setClearing] = useState(false);
  // Постранично по 50, как списки задач: раньше грузились сразу 200 записей
  // и ~3800 DOM-узлов, хотя смотрят обычно верхние.
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [projectFilter, setProjectFilter] = useState('all');
  const [typeFilter, setTypeFilter] = useState('all');
  const [importantOnly, setImportantOnly] = useState(false);
  const [wholePortal, setWholePortal] = useState(false);
  const requestKey = `${page}|${projectFilter}|${typeFilter}|${importantOnly}|${wholePortal}`;
  const [loadedKey, setLoadedKey] = useState('');
  const pageLoading = loadedKey !== requestKey;
  const goToPage = (next: number) => {
    setError('');
    setPage(next);
  };
  const changeFilter = (apply: () => void) => {
    setError('');
    apply();
    setPage(1);
  };
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  // Без этого сбой загрузки выглядел как «Пока нет уведомлений».
  const [error, setError] = useState('');
  const projectNames = useKanbanStore((state) => state.projects);
  const projectName = (id: string) => projectNames.find((project) => project.id === id)?.name;
  const visibleItems = groupNotices(items);

  useEffect(() => {
    const controller = new AbortController();
    void fetchPage(
      page,
      { projectId: projectFilter, type: typeFilter, important: importantOnly, wholePortal },
      controller.signal,
    )
      .then((data) => {
        setItems(data.notifications);
        setTotal(data.total);
        window.scrollTo({ top: 0 });
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          // Старые карточки могут не подходить новому фильтру: при сбое не
          // показываем их под ошибкой.
          setItems([]);
          setTotal(0);
          setError(t('Не удалось загрузить уведомления. Обновите страницу.'));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false);
          setLoadedKey(`${page}|${projectFilter}|${typeFilter}|${importantOnly}|${wholePortal}`);
        }
      });
    return () => controller.abort();
  }, [page, projectFilter, typeFilter, importantOnly, wholePortal]);

  async function clearHistory() {
    if (clearing) return;
    setClearing(true);
    setError('');
    try {
      // Кнопка удаляет всю историю, поэтому в подтверждении нужно общее число,
      // а не размер текущей страницы или фильтра.
      const countResponse = await fetch('/api/notifications?limit=1');
      if (!countResponse.ok) throw new Error();
      const countData = await countResponse.json();
      const count = Number(countData.total) || 0;
      if (!count) {
        setItems([]);
        setTotal(0);
        return;
      }
      const agreed = await confirm({
        title: t('Очистить все уведомления ({0})?', String(count)),
        description: t('Записи удалятся безвозвратно, сами задачи в Битриксе не изменятся.'),
        confirmLabel: t('Очистить'),
        destructive: true,
      });
      if (!agreed) return;
      const response = await fetch('/api/notifications', { method: 'DELETE' });
      if (response.ok) {
        setItems([]);
        setTotal(0);
        goToPage(1);
      } else {
        setError(t('Не удалось очистить историю. Попробуйте ещё раз.'));
      }
    } catch {
      setError(t('Не удалось очистить историю. Попробуйте ещё раз.'));
    } finally {
      setClearing(false);
    }
  }

  const filtersActive =
    projectFilter !== 'all' || typeFilter !== 'all' || importantOnly || wholePortal;
  return (
    <div className="min-h-dvh bg-canvas">
      <PageHeader
        title={t('Уведомления')}
        description={t('Последние изменения в задачах Битрикс24')}
        actions={
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void clearHistory()}
            disabled={clearing || (!total && !filtersActive)}
          >
            {t('Очистить')}
          </Button>
        }
      />
      <div className="mx-auto max-w-4xl p-4 lg:p-6">
        {/* Колокольчик Битрикса (встречи, напоминания, почта) живёт отдельно от событий
            задач: у него свои кнопки и своя прочитанность в портале. */}
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <SegmentedControl
            label={t('Источник уведомлений')}
            size="sm"
            className={`${toolbarSelect} shrink-0`}
            options={[
              { value: 'events', label: t('События задач') },
              {
                value: 'portal',
                label: portalUnread
                  ? t('Битрикс24 ({0})', unreadBadge(portalUnread))
                  : t('Битрикс24'),
              },
            ]}
            value={source}
            onChange={(value) => setSource(value as 'events' | 'portal')}
          />
          {source === 'events' && (
            <div className="flex w-full min-w-0 flex-wrap items-center gap-2 sm:ml-auto sm:w-auto sm:flex-nowrap">
              {/* На телефоне два чекбокса и два фильтра в одну строку сжимали фильтры до «Вс…»:
                  чекбоксы идут своей строкой, фильтры под ними. */}
              <div className="flex w-full items-center gap-4 sm:w-auto sm:gap-2">
                <Checkbox
                  checked={importantOnly}
                  onChange={(event) =>
                    changeFilter(() => setImportantOnly(event.currentTarget.checked))
                  }
                  ariaLabel={t('Только важные')}
                >
                  {t('Только важные')}
                </Checkbox>
                {/* По умолчанию лента личная; весь портал нужен, чтобы оглядеть чужие задачи. */}
                <Checkbox
                  checked={wholePortal}
                  onChange={(event) =>
                    changeFilter(() => setWholePortal(event.currentTarget.checked))
                  }
                  ariaLabel={t('Весь портал')}
                >
                  {t('Весь портал')}
                </Checkbox>
              </div>
              <SelectField
                size="sm"
                variant="boxed"
                className={`${toolbarSelect} min-w-0 flex-1 sm:w-48 sm:flex-none [&_button]:h-full`}
                aria-label={t('Проект')}
                value={projectFilter}
                onChange={(event) => changeFilter(() => setProjectFilter(event.target.value))}
                options={[
                  { value: 'all', label: t('Все проекты') },
                  ...projectNames
                    .filter((project) => !project.isArchived)
                    .map((project) => ({ value: project.id, label: project.name })),
                ]}
              />
              <SelectField
                size="sm"
                variant="boxed"
                className={`${toolbarSelect} min-w-0 flex-1 sm:w-40 sm:flex-none [&_button]:h-full`}
                aria-label={t('Тип события')}
                value={typeFilter}
                onChange={(event) => changeFilter(() => setTypeFilter(event.target.value))}
                options={TYPE_OPTIONS}
              />
            </div>
          )}
        </div>
        {source === 'portal' ? (
          <PortalNotifications onUnread={setPortalUnread} />
        ) : (
          <>
            {error && (
              <p role="alert" className="mb-3 text-sm text-danger-text">
                {error}
              </p>
            )}
            {loading ? (
              <LoadingState />
            ) : visibleItems.length ? (
              <div className="space-y-2">
                {visibleItems.map((item) => {
                  // Проект в событии есть не всегда (883 записи из 3870 без него),
                  // а задача есть почти везде: без проекта открываем её в общем
                  // списке, иначе уведомление просто не кликалось.
                  const href =
                    item.type === 'sprint_overload'
                      ? '/sprints'
                      : item.taskId
                        ? item.projectId && item.projectId !== '0'
                          ? `/projects/${item.projectId}?task=${encodeURIComponent(item.taskId)}`
                          : `/all-tasks?task=${encodeURIComponent(item.taskId)}`
                        : null;
                  const createdAt = item.created_at || item.createdAt;
                  const typeLabel = noticeLabel(item.type);
                  // Запись без заголовка роняла всю страницу: событие портала его не обещает.
                  const titleIncludesType = (item.title || '')
                    .toLocaleLowerCase('ru')
                    .startsWith(typeLabel.toLocaleLowerCase('ru'));
                  const content = (
                    <Card
                      padding="none"
                      className={href ? 'transition-colors duration-fast hover:bg-surface-2' : ''}
                    >
                      <div className="flex gap-3 p-4">
                        <span className="mt-0.5">{noticeIcon(item.type)}</span>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                            <p className="font-medium">{item.title}</p>
                            {!titleIncludesType && (
                              <span className="text-xs text-ink-soft">{typeLabel}</span>
                            )}
                            {(item.count || 0) > 1 && (
                              <span className="text-xs font-medium text-info-text">
                                {t('{0} изменений', item.count)}
                              </span>
                            )}
                          </div>
                          {/* Уведомление это превью: целый отчёт о PR в комментарии растягивал ленту
                          на два десятка экранов. Полный текст в задаче, куда ведёт карточка. */}
                          <div className="mt-1 line-clamp-6 text-sm text-ink-soft">
                            <BitrixText text={item.message} />
                          </div>
                          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-soft">
                            {item.taskId && (
                              <span>
                                {t('Задача #')}
                                {item.taskId}
                              </span>
                            )}
                            {/* Номер проекта ничего не говорит: показываем название, а пока
                            список проектов не пришёл — молчим. */}
                            {item.projectId && projectName(item.projectId) && (
                              <span>{projectName(item.projectId)}</span>
                            )}
                            {createdAt && (
                              <time dateTime={createdAt}>
                                {NOTICE_DATE.format(new Date(createdAt))}
                              </time>
                            )}
                          </div>
                        </div>
                      </div>
                    </Card>
                  );
                  return href ? (
                    // content-visibility: 50 карточек по 70 узлов, за краем экрана браузер их не верстает.
                    <Link
                      prefetch={false}
                      key={item.id}
                      href={href}
                      className="block [content-visibility:auto] [contain-intrinsic-size:auto_96px]"
                    >
                      {content}
                    </Link>
                  ) : (
                    <div
                      key={item.id}
                      className="[content-visibility:auto] [contain-intrinsic-size:auto_96px]"
                    >
                      {content}
                    </div>
                  );
                })}
                {pageCount > 1 && (
                  <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                    <p className="text-sm text-ink-soft">
                      {(page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, total)} {t('из')}{' '}
                      {total}
                      {t(', страница')} {page} {t('из')} {pageCount}
                    </p>
                    <div
                      className="flex flex-wrap items-center justify-end gap-1"
                      aria-label={t('Пагинация')}
                    >
                      <Button
                        variant="secondary"
                        size="sm"
                        className="hidden sm:inline-flex"
                        onClick={() => goToPage(1)}
                        disabled={pageLoading || page === 1}
                      >
                        {t('Первая')}
                      </Button>
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => goToPage(page - 1)}
                        disabled={pageLoading || page === 1}
                      >
                        {t('Назад')}
                      </Button>
                      {pageNumbers(page, pageCount).map((number, index) =>
                        number === 0 ? (
                          <span
                            key={`gap-${index}`}
                            aria-hidden
                            className="w-6 text-center text-ink-faint"
                          >
                            …
                          </span>
                        ) : (
                          <Button
                            key={number}
                            variant={number === page ? 'secondary' : 'quiet'}
                            size="sm"
                            className="w-9 px-0"
                            onClick={() => goToPage(number)}
                            disabled={pageLoading}
                          >
                            {number}
                          </Button>
                        ),
                      )}
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => goToPage(page + 1)}
                        disabled={pageLoading || page >= pageCount}
                      >
                        {t('Вперёд')}
                      </Button>
                      <Button
                        variant="secondary"
                        size="sm"
                        className="hidden sm:inline-flex"
                        onClick={() => goToPage(pageCount)}
                        disabled={pageLoading || page >= pageCount}
                      >
                        {t('Последняя')}
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            ) : error ? null : (
              <Card padding="md">
                <p className="text-sm font-bold text-ink">{t('Пока нет уведомлений')}</p>
                <p className="mt-1 text-sm text-ink-soft">
                  {t('Изменения задач и комментарии из Битрикс24 появятся здесь.')}
                </p>
              </Card>
            )}
          </>
        )}
      </div>
    </div>
  );
}
