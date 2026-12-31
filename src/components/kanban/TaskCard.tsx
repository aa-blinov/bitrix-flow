import { useState } from 'react';
import {
  AlignLeft,
  Calendar,
  MessageSquareText,
  MoveHorizontal,
  Pencil,
  Rocket,
  Timer,
} from 'lucide-react';
import { BxTask } from '@/types/bitrix';
import { Avatar } from '@/components/monos/Avatar';
import { Badge } from '@/components/monos/Badge';
import { Card } from '@/components/monos/Card';
import { Chip } from '@/components/monos/Chip';
import { IconButton } from '@/components/monos/IconButton';
import { Menu } from '@/components/monos/Menu';
import { Drawer } from '@/components/monos/Drawer';
import { useIsMobile } from '@/hooks/useIsMobile';
import { resolveHourClass, UNASSIGNED } from '@/lib/hour-class';
import { extractTaskTags } from '@/lib/task-tags';
import { isDiscoveryReservedTag } from '@/lib/discovery-shared';
import { isServiceSystemTag } from '@/lib/service-tasks';
import { isTaskMetaTag, kindFromTags, prioFromTags, sizeFromTags } from '@/lib/sprint-shared';
import { TaskTypePriority } from '@/components/TaskTypePriority';
import Link from 'next/link';
import { dateFormat, t } from '@/lib/i18n';
import { prefetchTaskModal } from '@/components/LazyTaskModal';
import TaskQuickEdit, { type TaskQuickEditField } from '@/components/tasks/TaskQuickEdit';

// Форматтеры один раз на модуль: toLocale*String строит новый на каждый
// вызов, а formatDeadline зовётся на каждую карточку доски.
const DAY_MONTH = dateFormat({ month: 'short', day: 'numeric' });
const WEEKDAY = dateFormat({ weekday: 'short' });
const HOUR_MINUTE = dateFormat({ hour: '2-digit', minute: '2-digit' });

function formatDeadline(dateStr: string | undefined): string {
  if (!dateStr) return '';
  try {
    const date = new Date(dateStr);
    const now = new Date();
    const diff = Math.floor((date.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
    let day = DAY_MONTH.format(date);
    if (diff === 0) day = t('Сегодня');
    else if (diff === 1) day = t('Завтра');
    else if (diff === -1) day = t('Вчера');
    else if (diff > 1 && diff < 7) day = WEEKDAY.format(date);
    else if (diff < 0 && diff > -7) day = WEEKDAY.format(date);

    return `${day}, ${HOUR_MINUTE.format(date)}`;
  } catch {
    return '';
  }
}

export function TaskCard({
  task,
  avatarUrl,
  onDragStart,
  onDragEnd,
  onClick,
  isDragging,
  stages,
  onMoveToStage,
  moveLabel = t('Переместить в фазу'),
  currentMoveId,
  quickEditFields,
  statusWarning,
  extra,
  showQuickEdit = true,
  showMoveMenu = true,
}: {
  task: BxTask;
  avatarUrl?: string;
  onDragStart: (e: React.DragEvent, id: string) => void;
  onDragEnd?: (e: React.DragEvent, id: string) => void;
  onClick: () => void;
  isDragging: boolean;
  stages: Array<{ id: string; name: string }>;
  onMoveToStage: (taskId: string, stageId: string) => void;
  moveLabel?: string;
  currentMoveId?: string;
  quickEditFields?: TaskQuickEditField[];
  statusWarning?: string;
  /** Дополнительная строка под названием для доски со своими полями (R&D). */
  extra?: React.ReactNode;
  showQuickEdit?: boolean;
  showMoveMenu?: boolean;
}) {
  const taskTags = (
    task.tags?.length ? task.tags : extractTaskTags(task.title, task.description)
  ).filter(
    (tag) =>
      !isServiceSystemTag(tag) &&
      !isTaskMetaTag(tag) &&
      !isDiscoveryReservedTag(tag) &&
      // Класс часов нужен отчётам: на доске по нему не выбирают работу.
      resolveHourClass([tag]).hourClass === UNASSIGNED,
  );
  const size = sizeFromTags(task.tags || []);
  const isCompleted = task.status === 'done';
  const isOverdue = task.dueDate && new Date(task.dueDate) < new Date() && task.status !== 'done';
  const dueDate = formatDeadline(task.dueDate);
  const completedSubtasks = task.subtasks?.filter((s) => s.status === 'done').length || 0;
  const totalSubtasks = task.subtasks?.length || 0;
  // Приоритет и тип задачи это теги портала: их видно на карточке рядом с размером,
  // чтобы доска отвечала «что важнее» без открытия задачи.
  const hasTypePriority = Boolean(prioFromTags(task.tags || []) || kindFromTags(task.tags || []));
  const hasChips =
    hasTypePriority ||
    Boolean(size) ||
    taskTags.length > 0 ||
    Boolean(task.parentId) ||
    Boolean(task.releaseName) ||
    Boolean(statusWarning);
  const [quickEditOpen, setQuickEditOpen] = useState(false);
  // На телефоне меню переноса и быстрый редактор это нижние шторки: поповер
  // у края колонки и инлайн-панель внутри карточки на тач-экране неудобны.
  const isMobile = useIsMobile() === true;
  const [moveOpen, setMoveOpen] = useState(false);
  const quickFields =
    quickEditFields ??
    (['title', 'status', 'stage', 'assignee', 'prio', 'size', 'deadline'] as TaskQuickEditField[]);

  return (
    <>
      <Card
        draggable
        data-task-id={task.id}
        onDragStart={(e) => onDragStart(e, task.id)}
        onDragEnd={onDragEnd ? (e) => onDragEnd(e, task.id) : undefined}
        // Без content-visibility: карточки за краем экрана получали высоту заглушки, а при
        // прокрутке доски вбок дорисовывались своей, колонки меняли высоту и полоса прокрутки
        // прыгала. Пара сотен карточек браузеру по силам и без пропуска отрисовки.
        className={`group/card cursor-pointer border-transparent p-3 transition-colors hover:border-line-strong hover:shadow-lift ${
          isDragging ? 'opacity-40 rotate-1' : isCompleted ? 'bg-surface-2 text-ink-soft' : ''
        }`}
      >
        {/* Открытие задачи — растянутая кнопка под содержимым, а не onClick на div:
          div с onClick недоступен с клавиатуры, а role="button" на карточке
          вложил бы в неё кнопки меню переноса — axe ловит и то, и другое. Кнопка
          идёт первой и позиционирована, поэтому лежит над статичным содержимым,
          но под меню переноса (у него z-10). */}
        <button
          type="button"
          className="absolute inset-0 rounded-ui"
          onClick={onClick}
          onPointerEnter={prefetchTaskModal}
          onFocus={prefetchTaskModal}
          aria-label={t('Открыть задачу {0}', task.title)}
        />
        {/* Перенос карточки: HTML5 drag&drop не работает на тач-экранах, поэтому
          фазу можно выбрать и списком. */}
        {(showQuickEdit || showMoveMenu) && (
          <div
            className="absolute right-2 top-2 z-10 flex items-center gap-1 rounded-ui pointer-fine:sm:bg-surface pointer-fine:opacity-0 pointer-fine:group-hover/card:opacity-100 focus-within:opacity-100 has-[[aria-expanded=true]]:opacity-100 max-sm:opacity-100"
            // Клик по меню не должен открывать карточку.
            onClick={(event) => event.stopPropagation()}
          >
            {showQuickEdit && (
              <IconButton
                label={t('Быстро изменить задачу {0}', task.title)}
                tooltipText={t('Быстро изменить')}
                variant="ghost"
                size="sm"
                onClick={(event) => {
                  event.stopPropagation();
                  setQuickEditOpen((value) => !value);
                }}
              >
                <Pencil className="size-4" strokeWidth={1.7} />
              </IconButton>
            )}
            {showMoveMenu && isMobile && (
              <IconButton
                label={t('Переместить задачу {0}', task.title)}
                tooltipText={moveLabel}
                variant="ghost"
                size="sm"
                onClick={(event) => {
                  event.stopPropagation();
                  setMoveOpen(true);
                }}
              >
                <MoveHorizontal className="size-4" strokeWidth={1.7} />
              </IconButton>
            )}
            {showMoveMenu && !isMobile && (
              <Menu
                // Выпадашка рисуется порталом: колонка — скролл-контейнер, и обычный
                // absolute-поповер обрезался её низом, когда меню открывалось
                // на карточке из нижней части длинной колонки.
                portal
                label={moveLabel}
                align="end"
                width="auto"
                items={stages.map((stage) => ({
                  value: stage.id,
                  label: stage.name,
                  disabled: stage.id === (currentMoveId ?? task.stageId),
                  onSelect: () => onMoveToStage(task.id, stage.id),
                }))}
                trigger={
                  <IconButton
                    label={t('Переместить задачу {0}', task.title)}
                    // Подсказка без полного названия: строка длиннее двух слов и хвост
                    // с переносами только мешает; полное имя и так видно на карточке.
                    tooltipText={moveLabel}
                    variant="ghost"
                    size="sm"
                    onClick={(event) => event.stopPropagation()}
                  >
                    <MoveHorizontal className="size-4" strokeWidth={1.7} />
                  </IconButton>
                }
              />
            )}
          </div>
        )}
        {hasChips && (
          <div
            className={`mb-2 flex min-w-0 flex-wrap items-center gap-1 ${showQuickEdit || showMoveMenu ? 'pr-14 max-sm:pr-22 pointer-fine:sm:pr-0' : ''}`}
          >
            {task.sprintName && (
              <Chip title={task.sprintName} className="max-w-40">
                {task.sprintName}
              </Chip>
            )}
            {task.releaseName && (
              <Chip title={task.releaseName} className="max-w-40">
                <Rocket size={10} strokeWidth={1.7} className="shrink-0" />
                {task.releaseName}
              </Chip>
            )}
            <TaskTypePriority tags={task.tags} />
            {statusWarning && <Chip tone="warning">{statusWarning}</Chip>}
            {size && (
              <Badge
                tone="neutral"
                title={t('Размер задачи')}
                className="shrink-0 whitespace-nowrap rounded-ui px-1.5 py-0.5"
              >
                {size}
              </Badge>
            )}
            {taskTags.slice(0, 2).map((tag) => (
              <Chip key={tag} title={tag} className="max-w-40">
                {tag}
              </Chip>
            ))}
            {taskTags.length > 2 && <Chip>+{taskTags.length - 2}</Chip>}
            {task.parentId && <Chip tone="accent">{t('Подзадача')}</Chip>}
          </div>
        )}

        <h3
          className={`mb-2 text-sm leading-snug line-clamp-2 xl:line-clamp-3 ${!(showQuickEdit || showMoveMenu) ? '' : hasChips ? 'max-sm:pr-22' : 'pr-14 max-sm:pr-22 pointer-fine:sm:pr-0'} ${
            isCompleted ? 'text-ink-soft line-through' : 'text-ink'
          }`}
        >
          {task.title}
        </h3>
        {quickEditOpen && !isMobile && (
          <div
            className="relative z-10 mb-3 rounded-ui border border-line bg-surface-2/30 p-2"
            onClick={(event) => event.stopPropagation()}
            onDragStart={(event) => event.stopPropagation()}
          >
            <TaskQuickEdit task={task} fields={quickFields} />
          </div>
        )}
        {extra && <div className="mb-2">{extra}</div>}
        {/* Meta footer — в узких колонках (224px) «План + Факт» не помещаются
          в одну строку с дедлайном и аватаром. Перенос строк и truncate у
          дедлайна/оценки чинят наложение, не ломая внешний вид на широких. */}
        <div className="mt-2 flex flex-wrap items-center justify-between gap-x-2 gap-y-1 pt-1">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-soft">
            <span
              className={`flex min-w-0 items-center gap-1 ${isOverdue ? 'text-danger-text font-medium' : ''}`}
            >
              <Calendar size={12} strokeWidth={1.7} className="shrink-0" />
              <span className="truncate">{dueDate || t('Без срока')}</span>
            </span>
            {/* План в карточке не показываем: планируем размером (M, L), а оценка
              Битрикса это старое число в часах. Два разных плана рядом путали. */}
            {task.actualTime > 0 && (
              <span className="flex items-center gap-1">
                <Timer size={12} strokeWidth={1.7} className="shrink-0" />
                <span className="truncate">{t('Факт {0} ч', task.actualTime)}</span>
              </span>
            )}
            {totalSubtasks > 0 && (
              <span className="flex items-center gap-1">
                <span aria-hidden>☐</span>
                {/* Один узел, иначе в flex-строке «2 / 2» рвётся переносом. */}
                <span className="whitespace-nowrap">
                  {completedSubtasks}/{totalSubtasks}
                </span>
              </span>
            )}
            {task.description && (
              <AlignLeft
                className="shrink-0 text-ink-faint"
                size={12}
                strokeWidth={1.7}
                aria-label={t('Есть описание')}
              />
            )}
            {/* Чат задачи есть почти у каждой: из переписки на карточку возвращаются,
              а в обратную сторону путь искали по вкладке «Задачи» мессенджера. */}
            {task.chatId && (
              <Link
                href={`/messenger?dialog=chat${task.chatId}`}
                // Ссылка в каждой строке: предзагрузка тянула страницу чата на все 50 задач сразу.
                prefetch={false}
                onClick={(event) => event.stopPropagation()}
                // Без relative z-10 ссылка лежала под растянутой кнопкой «Открыть задачу»
                // (absolute inset-0): тап по иконке чата открывал карточку, а не чат.
                className="relative z-10 flex items-center gap-1 rounded-ui px-1 py-1 hover:bg-surface-2 hover:text-ink"
                aria-label={t('Чат задачи {0}', task.title)}
              >
                <MessageSquareText size={12} strokeWidth={1.7} />
              </Link>
            )}
          </div>

          {task.assigneeName && (
            <AssigneeAvatar
              key={avatarUrl || 'no-avatar'}
              name={task.assigneeName}
              avatarUrl={avatarUrl}
            />
          )}
        </div>
      </Card>
      {isMobile && showMoveMenu && (
        <Drawer
          open={moveOpen}
          onClose={() => setMoveOpen(false)}
          side="bottom"
          title={moveLabel}
          className="lg:hidden"
        >
          <div className="flex flex-col">
            {stages.map((stage) => {
              const current = stage.id === (currentMoveId ?? task.stageId);
              return (
                <button
                  key={stage.id}
                  type="button"
                  disabled={current}
                  aria-current={current ? 'true' : undefined}
                  onClick={() => {
                    setMoveOpen(false);
                    onMoveToStage(task.id, stage.id);
                  }}
                  className="flex min-h-14 items-center gap-3 border-b border-line px-2 text-left text-sm last:border-b-0 disabled:text-ink-faint"
                >
                  <span
                    aria-hidden="true"
                    className={`size-2.5 shrink-0 rounded-full ${current ? 'bg-accent' : 'bg-line-strong'}`}
                  />
                  <span className="min-w-0 flex-1 truncate font-medium">{stage.name}</span>
                  {current && <span className="text-xs text-ink-faint">{t('Сейчас')}</span>}
                </button>
              );
            })}
          </div>
        </Drawer>
      )}
      {isMobile && (
        <Drawer
          open={quickEditOpen}
          onClose={() => setQuickEditOpen(false)}
          side="bottom"
          title={t('Быстро изменить задачу')}
          className="lg:hidden"
        >
          <TaskQuickEdit task={task} fields={quickFields} />
        </Drawer>
      )}
    </>
  );
}

function AssigneeAvatar({ name, avatarUrl }: { name: string; avatarUrl?: string }) {
  return (
    <span title={name} className="inline-flex shrink-0">
      <Avatar name={name} src={avatarUrl} size="xs" />
    </span>
  );
}
