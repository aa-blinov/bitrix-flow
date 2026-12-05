'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Progress } from '@/components/monos/Progress';
import { TaskTypePriority } from '@/components/TaskTypePriority';
import { dateFormat, t } from '@/lib/i18n';
import {
  SPRINT_CAPACITY_HOURS,
  sprintPace,
  type Sprint,
  type SprintBoard,
} from '@/lib/sprint-shared';
import { mapBitrixTaskStatus } from '@/lib/task-status';
import { useKanbanStore } from '@/store/kanban';

const DAY = dateFormat({ day: 'numeric', month: 'short' });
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
  const tasksVersion = useKanbanStore((state) => state.tasksVersion);

  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/sprints', { signal: controller.signal })
      .then((response) => (response.ok ? (response.json() as Promise<SprintBoard>) : null))
      // Активных спринтов бывает несколько: блок показывает тот, что заканчивается
      // раньше, то есть текущую неделю, а не случайный из параллельных.
      .then((board) =>
        setSprint(
          (board?.sprints || [])
            .filter((item) => item.status === 'active')
            .sort((a, b) => (a.dateEnd || '').localeCompare(b.dateEnd || ''))[0] ?? null,
        ),
      )
      .catch(() => {});
    return () => controller.abort();
  }, [tasksVersion]);

  const tasks = sprint?.tasks.filter((task) => task.responsibleId === userId) ?? [];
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
            ? ` · ${day(sprint.dateStart)} – ${day(sprint.dateEnd)}`
            : ''}
        </span>
        <Link href="/sprints" className="ml-auto text-xs text-accent hover:underline">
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
        {pace?.state === 'behind' && ` · ${t('Отстаём от графика')}`}
      </p>
      <ul className="divide-y divide-line">
        {tasks.map((task) => (
          <li key={task.id} className="flex items-center gap-2 py-1.5 text-sm">
            <button
              type="button"
              onClick={() => onOpen(task.id)}
              className={`min-w-0 flex-1 truncate text-left text-ink hover:underline ${task.done ? 'line-through' : ''}`}
            >
              {task.title}
            </button>
            <TaskTypePriority prio={task.prio} kind={task.kind} />
            {task.size ? <span className="text-xs text-ink-soft">{task.size}</span> : null}
            <span className="text-xs text-ink-soft">{statusText(task.status)}</span>
          </li>
        ))}
      </ul>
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
