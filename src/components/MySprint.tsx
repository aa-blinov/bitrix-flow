'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Progress } from '@/components/monos/Progress';
import { Button } from '@/components/monos/Button';
import { TaskTypePriority } from '@/components/TaskTypePriority';
import { dateFormat, t } from '@/lib/i18n';
import { SPRINT_CAPACITY_HOURS, sprintPace, type Sprint } from '@/lib/sprint-shared';
import { mapBitrixTaskStatus } from '@/lib/task-status';
import { useKanbanStore } from '@/store/kanban';

const DAY = dateFormat({ day: 'numeric', month: 'short' });
const VISIBLE_TASKS = 3;
const day = (value: string) => DAY.format(new Date(`${value.slice(0, 10)}T12:00:00`));

// Исполнителю нужно «что у меня на этой неделе», а не вся доска команды: берём активный
// спринт и оставляем его задачи. Нет спринта или своих задач в нём, блок не рисуется.
export default function MySprint({
  userId,
  onOpen,
}: {
  userId: string;
  onOpen: (id: string) => void;
}) {
  const [sprint, setSprint] = useState<Sprint | null>(null);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const [showAll, setShowAll] = useState(false);
  const tasksVersion = useKanbanStore((state) => state.tasksVersion);

  useEffect(() => {
    const controller = new AbortController();
    setFailed(false);
    fetch('/api/sprints?mine=1', { signal: controller.signal })
      .then((response) => {
        if (!response.ok) throw new Error(`HTTP_${response.status}`);
        return response.json() as Promise<{ sprint?: Sprint | null; sprints?: Sprint[] }>;
      })
      // Полный board остаётся совместимым для моков и старых клиентов.
      .then((data) =>
        setSprint(data?.sprint ?? data?.sprints?.find((item) => item.status === 'active') ?? null),
      )
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [tasksVersion, retry]);

  const tasks = sprint?.tasks.filter((task) => task.responsibleId === userId) ?? [];
  if (failed)
    return (
      <section className="mx-4 mt-4 rounded-ui border border-line bg-surface p-3 lg:mx-6">
        <p className="text-sm text-ink-soft">{t('Не удалось загрузить мой спринт')}</p>
        <Button
          size="sm"
          variant="text"
          className="mt-2"
          onClick={() => setRetry((value) => value + 1)}
        >
          {t('Повторить')}
        </Button>
      </section>
    );
  if (!sprint || !tasks.length) return null;
  const mine = sprint.stats.people.find((person) => person.id === userId);
  const pace = sprintPace({
    ...sprint,
    stats: {
      ...sprint.stats,
      ...(mine && { plannedHours: mine.hours, doneHours: mine.doneHours }),
    },
  });
  const open = tasks.filter((task) => !task.done);
  // Блок стоит над списком задач: со всеми закрытыми он занимал первый экран целиком.
  const visible = showAll ? tasks : open.slice(0, VISIBLE_TASKS);

  return (
    <section
      aria-label={t('Мой спринт')}
      className="mx-4 mt-4 space-y-2 rounded-ui border border-line bg-surface p-3 lg:mx-6"
    >
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-sm font-bold text-ink">{t('Мой спринт')}</h2>
        <span className="text-xs text-ink-soft">
          {sprint.name}
          {sprint.dateStart && sprint.dateEnd
            ? ` - ${day(sprint.dateStart)} – ${day(sprint.dateEnd)}`
            : ''}
        </span>
        <Link
          href="/sprints"
          className="ml-auto inline-flex min-h-8 items-center text-xs text-accent-text hover:underline max-sm:min-h-9"
        >
          {t('Вся доска')}
        </Link>
      </div>
      {sprint.goal && <p className="text-xs text-ink-soft">{sprint.goal}</p>}
      <Progress
        value={mine?.hours ? (mine.doneHours / mine.hours) * 100 : 0}
        label={t('Мой прогресс')}
        size="sm"
      />
      <p className="text-xs text-ink-soft">
        {t(
          'Осталось задач {0} из {1}, нагрузка {2} из {3} ч',
          open.length,
          tasks.length,
          mine?.hours ?? 0,
          SPRINT_CAPACITY_HOURS,
        )}
        {pace?.state === 'behind' && ` - ${t('Отстаём от графика')}`}
      </p>
      <ul className="divide-y divide-line">
        {visible.map((task) => (
          <li key={task.id} className="flex items-center gap-2 py-1.5 text-sm">
            <button
              type="button"
              onClick={() => onOpen(task.id)}
              className={`min-w-0 flex-1 py-1 text-left text-ink hover:underline max-sm:min-h-9 ${task.done ? 'line-through' : ''}`}
            >
              {task.title}
            </button>
            <TaskTypePriority prio={task.prio} kind={task.kind} />
            {task.size ? <span className="text-xs text-ink-soft">{task.size}</span> : null}
            <span className="text-xs text-ink-soft">{statusText(task.status)}</span>
          </li>
        ))}
      </ul>
      {tasks.length > VISIBLE_TASKS || open.length < tasks.length ? (
        <Button size="sm" variant="quiet" onClick={() => setShowAll((value) => !value)}>
          {showAll ? t('Свернуть') : t('Все задачи недели ({0})', tasks.length)}
        </Button>
      ) : null}
    </section>
  );
}

function statusText(value: string) {
  switch (mapBitrixTaskStatus(String(value))) {
    case 'in_progress':
      return t('В работе');
    case 'testing':
      return t('Ждёт контроля');
    case 'deferred':
      return t('Отложена');
    case 'done':
      return t('Готово');
    default:
      return t('Новая');
  }
}
