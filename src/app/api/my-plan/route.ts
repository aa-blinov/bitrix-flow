import { NextRequest, NextResponse } from 'next/server';
import { withMessenger } from '@/lib/messenger-api';
import { serverCache } from '@/lib/server-cache';
import { bitrixTaskTags } from '@/lib/task-tags';
import { isServiceTask } from '@/lib/service-tasks';

export const dynamic = 'force-dynamic';

export type PlanTask = {
  id: string;
  title: string;
  deadline: string;
  groupId: string;
  /** Теги портала: приоритет P и тип читаются из них. */
  tags: string[];
};
export type PlanStage = { id: string; title: string; color: string; tasks: PlanTask[] };

const PLAN_PAGE_SIZE = 50;
const PLAN_TASK_LIMIT = 200;

function planTasks(value: any): any[] {
  const result = value?.result ?? value;
  if (Array.isArray(result?.tasks)) return result.tasks;
  return Array.isArray(result) ? result : [];
}

function planTotal(value: any): number | null {
  const result = value?.result ?? value;
  const total = Number(value?.total ?? result?.total);
  return Number.isFinite(total) && total >= 0 ? total : null;
}

function visiblePlanTasks(value: any) {
  const all = planTasks(value).filter(Boolean);
  return {
    all,
    tasks: all.filter((task) => !isServiceTask(bitrixTaskTags(task.tags ?? task.TAGS))),
  };
}

// «Мой план» у каждого свой, поэтому только токен человека: токен портала вернул бы
// план владельца приложения. Стадии это task.stages.get с entityId 0.
// Строка команды классического batch: tasks.task.list?filter[STAGES_ID]=31&select[0]=ID…
function command(method: string, params: Record<string, unknown>) {
  const query = new URLSearchParams();
  const add = (key: string, value: unknown) => {
    if (value && typeof value === 'object')
      for (const [inner, item] of Object.entries(value)) add(`${key}[${inner}]`, item);
    else query.append(key, String(value));
  };
  for (const [key, value] of Object.entries(params)) add(key, value);
  return `${method}?${query.toString()}`;
}

export function GET(req: NextRequest) {
  return withMessenger(req, async (call, memberId, userId) => {
    // Стадии плана меняют редко, а их запрос стоял перед всеми остальными: кэшируем.
    const stages = await serverCache(
      `${memberId}:${userId}:plan-stages`,
      async () => {
        const raw = await call('task.stages.get', { entityId: 0 });
        return (Array.isArray(raw) ? raw : Object.values(raw || {}))
          .map((stage: any) => ({
            id: String(stage.ID),
            title: String(stage.TITLE || ''),
            color: String(stage.COLOR || ''),
            sort: Number(stage.SORT) || 0,
          }))
          .sort((a, b) => a.sort - b.sort);
      },
      5 * 60_000,
    );
    const query = (id: string, start: number) => ({
      // Личная стадия лежит в STAGES_ID. STAGE_ID это стадия доски проекта: по нему
      // проверка на портале показала 19 случайных задач из 100. Нераспланированные
      // портал сам держит в первой стадии. MEMBER оставляет только задачи человека.
      filter: { STAGES_ID: Number(id), MEMBER: Number(userId), '!STATUS': 5 },
      select: ['ID', 'TITLE', 'DEADLINE', 'GROUP_ID', 'TAGS'],
      order: { DEADLINE: 'asc' },
      start,
    });
    // Первые страницы всех стадий одним batch: раньше на каждую стадию шёл свой запрос.
    const first = await call(
      'batch',
      {
        halt: 0,
        cmd: Object.fromEntries(
          stages.map(({ id }) => [`s${id}`, command('tasks.task.list', query(id, 0))]),
        ),
      },
      false,
      true,
    ).catch(() => null);
    // В бою call идёт через bx24OAuth и отдаёт уже развёрнутый data.result — словарь
    // { s31: ... } без внешнего result. В mock-режиме createPersonCall отдаёт mockHandle
    // целиком ({ result: { s31: ... } }). Читаем обе формы: иначе первая страница
    // терялась, rawCount оставался 0, и догрузка со start=50 никогда не стартовала.
    const batchMap =
      first?.result && typeof first.result === 'object' && !Array.isArray(first.result)
        ? first.result
        : first;
    const result = await Promise.all(
      stages.map(async ({ id, title, color }) => {
        const head = batchMap?.[`s${id}`];
        const firstPage = visiblePlanTasks(head);
        const tasks: any[] = [...firstPage.tasks];
        let rawCount = firstPage.all.length;
        let total = planTotal(head);
        if (total !== null) total = Math.max(0, total - (firstPage.all.length - tasks.length));
        let truncated = false;
        // ponytail: до 4 страниц по 50, дальше колонка обрезается; хватит, пока в плане не сотни задач.
        for (
          let start = PLAN_PAGE_SIZE;
          rawCount === start && start < PLAN_TASK_LIMIT;
          start += PLAN_PAGE_SIZE
        ) {
          const list = await call('tasks.task.list', query(id, start), false, true).catch(
            () => null,
          );
          if (!list) {
            truncated = true;
            break;
          }
          const page = visiblePlanTasks(list);
          rawCount += page.all.length;
          if (total === null) total = planTotal(list);
          if (total !== null) total = Math.max(0, total - (page.all.length - page.tasks.length));
          if (!page.all.length) break;
          tasks.push(...page.tasks);
        }
        truncated ||= total !== null && total > tasks.length;
        if (rawCount >= PLAN_TASK_LIMIT) {
          // Один лишний запрос отличает ровно 200 задач от действительно обрезанной колонки.
          const probe = await call(
            'tasks.task.list',
            query(id, PLAN_TASK_LIMIT),
            false,
            true,
          ).catch(() => null);
          const probePage = visiblePlanTasks(probe);
          truncated ||= !probe || probePage.all.length > 0;
          if (total === null) total = planTotal(probe);
          if (total !== null)
            total = Math.max(0, total - (probePage.all.length - probePage.tasks.length));
        }
        return {
          stage: {
            id,
            title,
            color,
            tasks: tasks.map((task) => ({
              id: String(task.id ?? task.ID),
              title: String(task.title ?? task.TITLE ?? ''),
              deadline: String(task.deadline ?? task.DEADLINE ?? ''),
              groupId: String(task.groupId ?? task.GROUP_ID ?? '0'),
              tags: bitrixTaskTags(task.tags ?? task.TAGS),
            })),
          },
          total,
          truncated,
        };
      }),
    );
    const total = result.every((item) => item.total !== null)
      ? result.reduce((sum, item) => sum + (item.total ?? 0), 0)
      : null;
    const truncated = result.some(
      (item) => item.truncated || (item.total !== null && item.total > item.stage.tasks.length),
    );
    return NextResponse.json({ stages: result.map((item) => item.stage), truncated, total });
  });
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const taskId = /^\d+$/.test(String(body?.taskId)) ? Number(body.taskId) : 0;
  const stageId = /^\d+$/.test(String(body?.stageId)) ? Number(body.stageId) : 0;
  if (!taskId || !stageId) return NextResponse.json({ error: 'BAD_MOVE' }, { status: 400 });
  return withMessenger(req, async (call) => {
    // Портал сам понимает по стадии, что это личный план, а не доска группы.
    await call('task.stages.movetask', { id: taskId, stageId }, true, true);
    return NextResponse.json({ ok: true });
  });
}
