'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import LoadingState from '@/components/LoadingState';
import { TaskTypePriority } from '@/components/TaskTypePriority';
import { useKanbanStore } from '@/store/kanban';
import PageHeader from '@/components/PageHeader';
import { Calendar } from 'lucide-react';
import { BoardColumn, BOARD_COLUMN_CLASS, boardStageDotClass } from '@/components/BoardHeader';
import { Card } from '@/components/monos/Card';
import { SelectField } from '@/components/monos/SelectField';
import { Button } from '@/components/monos/Button';
import { useTaskModal } from '@/components/project/shared';
import { useIsMobile } from '@/hooks/useIsMobile';
import { dateFormat, t } from '@/lib/i18n';
import type { PlanStage } from '@/app/api/my-plan/route';

const DUE = dateFormat({ day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

// Пишется только в эффекте, поэтому на сервере остаётся пустым и не делится между людьми.
let lastPlan: PlanStage[] | null = null;

/** «Мой план» портала: личный канбан со своими колонками, у каждого свой. */
export default function MyPlanPage() {
  const [stages, setStages] = useState<PlanStage[] | null>(() => lastPlan);
  // План с прошлого захода виден сразу, свежий из портала (полсекунды) приходит следом.
  useEffect(() => {
    if (stages) lastPlan = stages;
  }, [stages]);
  const [failed, setFailed] = useState(false);
  const [error, setError] = useState('');
  const [truncated, setTruncated] = useState(false);
  const [dragId, setDragId] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [movingId, setMovingId] = useState<string | null>(null);
  // До 200 задач в колонке не рисуем сразу: первая порция и «Показать ещё»
  // держат телефон от длинной гидратации, состав колонки не меняется.
  const [limits, setLimits] = useState<Record<string, number>>({});
  const movingRef = useRef(false);
  const isMobile = useIsMobile();
  // План личный и собирает задачи из разных проектов: без названия проекта
  // одинаковые «Поправить отчёт» не различить.
  const projects = useKanbanStore((state) => state.projects);
  const projectById = useMemo(
    () => new Map(projects.map((project) => [String(project.id), project.name])),
    [projects],
  );
  const stageOptions = useMemo(
    () => (stages || []).map((stage) => ({ value: stage.id, label: stage.title })),
    [stages],
  );
  const { open, modal } = useTaskModal();
  // Граница просрочки на момент открытия: Date.now() в рендере нечист.
  const [now] = useState(() => Date.now());
  const planScrollRef = useRef<HTMLDivElement | null>(null);
  const projectName = (groupId: string) => projectById.get(groupId) || '';

  const load = useCallback(async () => {
    try {
      const response = await fetch('/api/my-plan');
      if (!response.ok) throw new Error();
      const data = await response.json();
      setStages(data.stages || []);
      setTruncated(Boolean(data.truncated));
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const move = async (taskId: string, stageId: string) => {
    const from = stages?.find((stage) => stage.tasks.some((task) => task.id === taskId));
    if (!stages || !from || from.id === stageId || movingRef.current) return;
    const task = from.tasks.find((item) => item.id === taskId)!;
    const before = stages;
    movingRef.current = true;
    setMovingId(taskId);
    setStages(
      stages.map((stage) =>
        stage.id === from.id
          ? { ...stage, tasks: stage.tasks.filter((item) => item.id !== taskId) }
          : stage.id === stageId
            ? { ...stage, tasks: [task, ...stage.tasks] }
            : stage,
      ),
    );
    setError('');
    try {
      const response = await fetch('/api/my-plan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ taskId, stageId }),
      }).catch(() => null);
      if (!response?.ok) {
        setStages(before);
        setError(t('Не удалось перенести задачу в плане'));
      }
    } finally {
      movingRef.current = false;
      setMovingId(null);
    }
  };

  return (
    <div className="min-h-dvh bg-canvas pb-12">
      <PageHeader
        title={t('Мой план')}
        description={t('Личные колонки из Битрикс24: как вы сами планируете свои задачи')}
      />
      {error && (
        <p role="alert" className="px-4 pt-3 text-sm text-danger-text lg:px-6">
          {error}
        </p>
      )}
      {truncated && !failed && (
        <p className="px-4 pt-3 text-sm text-ink-soft lg:px-6">
          {t('Показаны не все задачи плана.')}
        </p>
      )}
      {failed ? (
        <p role="alert" className="px-4 py-8 text-center text-danger-text lg:px-6">
          {t('Не удалось загрузить план.')}
        </p>
      ) : !stages ? (
        <LoadingState />
      ) : (
        <div>
          {isMobile && stages.length > 1 && (
            <div
              role="group"
              aria-label={t('Колонки плана')}
              className="flex gap-2 overflow-x-auto px-4 pt-3 pb-1 [&::-webkit-scrollbar]:hidden"
              style={{ scrollbarWidth: 'none' }}
            >
              {stages.map((stage) => (
                <button
                  key={stage.id}
                  type="button"
                  onClick={() => {
                    const container = planScrollRef.current;
                    const column = container?.querySelector<HTMLElement>(
                      `[data-plan-stage="${CSS.escape(stage.id)}"]`,
                    );
                    if (!container || !column) return;
                    const left =
                      container.scrollLeft +
                      (column.getBoundingClientRect().left -
                        container.getBoundingClientRect().left) -
                      16;
                    container.scrollTo({ left: Math.max(0, left), behavior: 'smooth' });
                  }}
                  className="min-h-11 shrink-0 rounded-full border border-line bg-surface px-3.5 text-xs font-semibold whitespace-nowrap text-ink-soft"
                >
                  {stage.title} · {stage.tasks.length}
                </button>
              ))}
            </div>
          )}
          <div
            ref={planScrollRef}
            className="flex snap-x snap-mandatory gap-3 overflow-x-auto overscroll-x-contain px-4 py-4 scroll-px-4 lg:px-6 lg:snap-none"
          >
            {stages.map((stage) => {
              const limit = limits[stage.id] || 20;
              const visible = stage.tasks.slice(0, limit);
              return (
                <BoardColumn
                  key={stage.id}
                  aria-label={stage.title}
                  data-plan-stage={stage.id}
                  dragOver={over === stage.id}
                  onDragOver={(event) => {
                    if (!dragId) return;
                    event.preventDefault();
                    setOver(stage.id);
                  }}
                  onDragLeave={() => setOver((current) => (current === stage.id ? null : current))}
                  onDrop={(event) => {
                    event.preventDefault();
                    setOver(null);
                    if (dragId) void move(dragId, stage.id);
                    setDragId(null);
                  }}
                  title={stage.title}
                  count={stage.tasks.length}
                  dotClassName={boardStageDotClass(stage.color)}
                  // Колонка прокручивается сама: сотня нераспланированных тянула страницу на шесть экранов.
                  className={`max-h-[calc(100dvh-8rem)] ${BOARD_COLUMN_CLASS}`}
                  bodyClassName="min-h-16"
                >
                  {visible.map((task) => (
                    <Card
                      key={task.id}
                      padding="none"
                      className="border-transparent p-3 hover:border-line-strong hover:shadow-lift [content-visibility:auto] [contain-intrinsic-size:auto_150px]"
                    >
                      <button
                        type="button"
                        draggable={isMobile === false}
                        onDragStart={() => setDragId(task.id)}
                        onDragEnd={() => {
                          setDragId(null);
                          setOver(null);
                        }}
                        onClick={() => void open(task.id)}
                        className="w-full text-left"
                      >
                        <span className="line-clamp-2 text-sm leading-snug text-ink">
                          {task.title}
                        </span>
                        <TaskTypePriority tags={task.tags} className="mt-1.5" />
                        <span className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-soft">
                          {projectName(task.groupId) && (
                            <span className="min-w-0 truncate">{projectName(task.groupId)}</span>
                          )}
                          {task.deadline && (
                            <span
                              className={`flex items-center gap-1 ${
                                new Date(task.deadline).getTime() < now
                                  ? 'font-medium text-danger-text'
                                  : ''
                              }`}
                            >
                              <Calendar size={12} strokeWidth={1.7} className="shrink-0" />
                              {DUE.format(new Date(task.deadline))}
                            </span>
                          )}
                        </span>
                      </button>
                      <SelectField
                        size="sm"
                        variant="underline"
                        aria-label={t('Переместить задачу {0}', task.title)}
                        value={stage.id}
                        options={stageOptions}
                        disabled={movingId !== null}
                        onChange={(event) => void move(task.id, event.currentTarget.value)}
                        className="mt-1 [&_button]:h-11 sm:[&_button]:h-9"
                      />
                    </Card>
                  ))}
                  {stage.tasks.length > visible.length && (
                    <Button
                      variant="text"
                      size="sm"
                      className="mt-1 self-start"
                      onClick={() =>
                        setLimits((current) => ({
                          ...current,
                          [stage.id]: (current[stage.id] || 20) + 20,
                        }))
                      }
                    >
                      {t('Показать ещё')}
                    </Button>
                  )}
                </BoardColumn>
              );
            })}
          </div>
        </div>
      )}
      {modal}
    </div>
  );
}
