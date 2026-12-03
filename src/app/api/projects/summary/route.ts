import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/mongo';
import { invalidateServerCache, serverCache } from '@/lib/server-cache';
import { isMockEnabled, mockHandle } from '@/lib/mock-b24';
import { postBitrixJson } from '@/lib/bitrix-request';
import { getAuthorizedMemberId } from '@/lib/authorized-member';
import { sessionCookie } from '@/lib/session';
import { rollupPlan } from '@/lib/planned-hours';
import { bitrixTaskTags } from '@/lib/task-tags';
import { isSprintService, isSprintServiceGroup } from '@/lib/sprint-shared';

type RawTask = {
  id?: string;
  ID?: string;
  title?: string;
  TITLE?: string;
  description?: string;
  DESCRIPTION?: string;
  startDatePlan?: string;
  START_DATE_PLAN?: string;
  endDatePlan?: string;
  END_DATE_PLAN?: string;
  tags?: unknown;
  TAGS?: unknown;
  status?: string;
  STATUS?: string;
  parentId?: string;
  parent_id?: string;
  PARENT_ID?: string;
  groupId?: string;
  group_id?: string;
  GROUP_ID?: string;
  timeEstimate?: string;
  TIME_ESTIMATE?: string;
  timeSpentInLogs?: string;
  TIME_SPENT_IN_LOGS?: string;
  deadline?: string;
  DEADLINE?: string;
  changedDate?: string;
  CHANGED_DATE?: string;
  createdDate?: string;
  CREATED_DATE?: string;
  commentsCount?: string;
  COMMENTS_COUNT?: string;
};

const TASK_FIELDS = [
  'TAGS',
  'ID',
  'TITLE',
  'DESCRIPTION',
  'START_DATE_PLAN',
  'END_DATE_PLAN',
  'STATUS',
  'PARENT_ID',
  'GROUP_ID',
  'TIME_ESTIMATE',
  'TIME_SPENT_IN_LOGS',
  'DEADLINE',
  'CHANGED_DATE',
  'CREATED_DATE',
  'COMMENTS_COUNT',
  // Из этого снимка заполняется пустое зеркало: без активности и ответственного отчёт
  // «Зависшие» считал дни от создания и показывал задачи без исполнителя.
  'ACTIVITY_DATE',
  'RESPONSIBLE_ID',
];

function asNumber(value: unknown) {
  const parsed = Number(value || 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

function value(task: RawTask, ...keys: (keyof RawTask)[]) {
  for (const key of keys) if (task[key] !== undefined && task[key] !== null) return task[key];
  return '';
}

// Mirror the shape coming from /api/tasks/all: seed and live Bitrix responses
// nest the project under `group`, while legacy payloads use the flat `groupId`.
// The summary used to read only the flat keys, so every task fell through to
// projectId='0' and the board rendered 0 tasks on every project.
function projectIdOf(task: RawTask): string {
  const flat = String(value(task, 'groupId', 'group_id', 'GROUP_ID') || '');
  if (flat) return flat;
  // @ts-expect-error — `group` isn't part of RawTask but the real payload carries it.
  const nested = task.group && (task.group.id || task.group.ID);
  return nested ? String(nested) : '0';
}

function toHours(seconds: number) {
  return Math.round((seconds / 3600) * 10) / 10;
}

function calculatePlannedHours(tasks: RawTask[]) {
  const plan = rollupPlan(
    tasks.map((task) => ({
      id: String(value(task, 'id', 'ID')),
      parentId: String(value(task, 'parentId', 'parent_id', 'PARENT_ID') || ''),
      estimate: asNumber(value(task, 'timeEstimate', 'TIME_ESTIMATE')),
    })),
  );
  return {
    plannedSeconds: plan.plannedSeconds,
    warnings: plan.warnings,
    varianceHours: toHours(plan.varianceSeconds),
  };
}

function summarize(projects: any[], tasks: RawTask[]) {
  const byProject = new Map<string, RawTask[]>();
  // В снимке оставляем все задачи: из него заполняется зеркало, включая спринты.
  // В счётчики проекта служебные задачи спринтов не входят.
  const reportTasks = tasks.filter(
    (task) => !isSprintService(bitrixTaskTags(task.tags ?? task.TAGS)),
  );
  for (const task of reportTasks) {
    const projectId = projectIdOf(task);
    if (!byProject.has(projectId)) byProject.set(projectId, []);
    byProject.get(projectId)!.push(task);
  }

  const now = Date.now();
  return projects
    .filter((project) => !isSprintServiceGroup(project))
    .map((project) => {
      const projectTasks = byProject.get(String(project.ID)) || [];
      const parentIds = new Set(
        projectTasks
          .map((task) => String(value(task, 'parentId', 'parent_id', 'PARENT_ID') || ''))
          .filter(Boolean),
      );
      // Parent tasks are containers: effort/progress use only executable leaves,
      // preventing a roll-up value on a parent from being counted twice.
      const leaves = projectTasks.filter((task) => !parentIds.has(String(value(task, 'id', 'ID'))));
      const activeLeaves = leaves.filter((task) => String(value(task, 'status', 'STATUS')) !== '5');
      const completed = leaves.length - activeLeaves.length;
      const overdue = activeLeaves.filter((task) => {
        const deadline = String(value(task, 'deadline', 'DEADLINE') || '');
        return deadline && new Date(deadline).getTime() < now;
      }).length;
      const noDeadline = activeLeaves.filter((task) => !value(task, 'deadline', 'DEADLINE')).length;
      const plan = calculatePlannedHours(projectTasks);
      const actual = leaves.reduce(
        (sum, task) => sum + asNumber(value(task, 'timeSpentInLogs', 'TIME_SPENT_IN_LOGS')),
        0,
      );
      const comments = projectTasks.reduce(
        (sum, task) => sum + asNumber(value(task, 'commentsCount', 'COMMENTS_COUNT')),
        0,
      );
      const changedAt = projectTasks
        .map((task) => String(value(task, 'changedDate', 'CHANGED_DATE') || ''))
        .filter(Boolean)
        .reduce<string | null>(
          (latest, date) => (!latest || new Date(date) > new Date(latest) ? date : latest),
          null,
        );

      return {
        id: String(project.ID),
        name: project.NAME || 'Без названия',
        membersCount: asNumber(project.NUMBER_OF_MEMBERS),
        taskCount: projectTasks.length,
        parentTaskCount: projectTasks.length - leaves.length,
        leafTaskCount: leaves.length,
        completed,
        inProgress: activeLeaves.length,
        overdue,
        noDeadline,
        comments,
        plannedHours: toHours(plan.plannedSeconds),
        actualHours: toHours(actual),
        varianceHours: toHours(actual - plan.plannedSeconds),
        decompositionWarnings: plan.warnings,
        decompositionVarianceHours: plan.varianceHours,
        progress: leaves.length ? Math.round((completed / leaves.length) * 100) : 0,
        changedAt,
      };
    })
    .sort((left, right) => left.name.localeCompare(right.name, 'ru'));
}

async function callBitrix(token: any, method: string, params: Record<string, unknown>) {
  const url = `https://${token.domain}/rest/${method}?auth=${token.access_token}`;
  const response = await postBitrixJson(url, params, true);
  if (response.error) throw new Error(`${response.error}: ${response.error_description}`);
  // For list methods Bitrix returns pagination metadata next to result, not in it.
  // Preserve it or the loop would silently stop after the first 50 tasks.
  if (method === 'tasks.task.list' && response.result && typeof response.result === 'object') {
    return { ...response.result, next: response.next, total: response.total };
  }
  return response.result;
}

async function fetchAllTasks(token: any, memberId: string) {
  // В mock-режиме (демо и UI-тесты) живого портала нет: считаем сводку по
  // зеркалу в Mongo — данные те же, что видит список задач.
  if (isMockEnabled()) {
    const db = await getDb();
    const mirrored = await db
      .collection('task_mirror')
      .find({ member_id: memberId }, { projection: { data: 1 } })
      .toArray();
    return mirrored.map((row) => row.data as RawTask);
  }

  const tasks: RawTask[] = [];
  let start = 0;
  const visited = new Set<number>();
  // Continue until Bitrix explicitly says there is no next page: history must not be truncated.
  while (!visited.has(start)) {
    visited.add(start);
    const result = await callBitrix(token, 'tasks.task.list', {
      order: { ID: 'DESC' },
      select: TASK_FIELDS,
      start,
    });
    tasks.push(...(result?.tasks || []));
    if (result?.next === undefined || result.next === null) break;
    start = Number(result.next);
  }
  return tasks;
}

export async function GET(req: NextRequest) {
  const memberId = await getAuthorizedMemberId(req.cookies.get(sessionCookie.name)?.value);
  if (!memberId) return NextResponse.json({ error: 'AUTHORIZATION_REQUIRED' }, { status: 401 });

  try {
    const db = await getDb();
    const token = await db.collection('user_tokens').findOne({ member_id: memberId });
    if (!token?.access_token || !token.domain)
      return NextResponse.json({ error: 'NO_TOKEN' }, { status: 401 });
    const snapshots = db.collection('project_summary_snapshots');

    const calculate = async () => {
      const [rawProjects, tasks] = await Promise.all([
        isMockEnabled()
          ? Promise.resolve(mockHandle('sonet_group.get', {}) as unknown[])
          : callBitrix(token, 'sonet_group.get', {}),
        fetchAllTasks(token, memberId),
      ]);
      return {
        rawProjects: (rawProjects || []).filter(
          (group: Record<string, unknown>) => !isSprintServiceGroup(group),
        ),
        tasks,
      };
    };
    const rebuild = async (bypassCache = false) => {
      const source = bypassCache
        ? await calculate()
        : await serverCache(`${memberId}:projects:summary`, calculate, 30_000);
      const projects = summarize(source.rawProjects, source.tasks);
      const calculatedAt = new Date();
      await snapshots.updateOne(
        { member_id: memberId },
        {
          $set: {
            member_id: memberId,
            projects,
            source,
            calculated_at: calculatedAt,
            stale: false,
            refresh_error: '',
          },
        },
        { upsert: true },
      );
      return { projects, calculatedAt };
    };
    const force = req.nextUrl.searchParams.has('refresh');
    const from = req.nextUrl.searchParams.get('from');
    const to = req.nextUrl.searchParams.get('to');
    const dateField =
      req.nextUrl.searchParams.get('date_field') === 'created' ? 'created' : 'changed';
    const snapshot = await snapshots.findOne(
      { member_id: memberId },
      {
        projection: {
          projects: 1,
          calculated_at: 1,
          stale: 1,
          refresh_error: 1,
          // Для обычного ответа сырые задачи не нужны: снимок на тысячах задач
          // весит мегабайты, а фильтр по датам действительно требует только source.tasks.
          'source.rawProjects': 1,
          ...(from || to ? { 'source.tasks': 1 } : {}),
        },
      },
    );
    // «Обновить» помечает снимок устаревшим и пересобирает его в фоне, как событие задачи.
    // Признак лежит в базе: перезагрузка страницы пересборку не обрывает, а страница после
    // неё видит refreshing и ждёт. Кеш сбрасываем, иначе пересборка взяла бы данные
    // тридцатисекундной давности.
    if (snapshot?.source && force) {
      invalidateServerCache(`${memberId}:projects:summary`);
      await snapshots.updateOne(
        { member_id: memberId },
        { $set: { stale: true, stale_at: new Date() } },
      );
      snapshot.stale = true;
    }
    if (snapshot?.source) {
      // Serve the last complete snapshot immediately. A task event marks it stale;
      // one deduplicated rebuild then refreshes Mongo in the background.
      // Упавшая пересборка снимает флаг: иначе каждый опрос страницы запускал бы её заново.
      if (snapshot.stale)
        void rebuild().catch(async (error) => {
          console.error('Summary background rebuild failed', error);
          await snapshots.updateOne(
            { member_id: memberId },
            {
              $set: {
                stale: false,
                refresh_error: error instanceof Error ? error.message : String(error),
              },
            },
          );
        });
      return NextResponse.json({
        projects:
          from || to
            ? summarize(
                snapshot.source.rawProjects || [],
                (snapshot.source.tasks || []).filter((task: RawTask) => {
                  const rawDate =
                    dateField === 'created'
                      ? value(task, 'createdDate', 'CREATED_DATE')
                      : value(task, 'changedDate', 'CHANGED_DATE');
                  const timestamp = new Date(String(rawDate)).getTime();
                  if (Number.isNaN(timestamp)) return false;
                  return (
                    (!from || timestamp >= new Date(`${from}T00:00:00`).getTime()) &&
                    (!to || timestamp <= new Date(`${to}T23:59:59.999`).getTime())
                  );
                }),
              )
            : (snapshot.projects || []).filter((project: { id: string }) =>
                (snapshot.source?.rawProjects || []).some(
                  (group: { ID?: string }) =>
                    String(group.ID) === project.id && !isSprintServiceGroup(group),
                ),
              ),
        calculatedAt: snapshot.calculated_at?.toISOString?.() || new Date().toISOString(),
        refreshing: Boolean(snapshot.stale),
        refreshError: snapshot.stale ? '' : String(snapshot.refresh_error || ''),
      });
    }
    const result = await rebuild(force);
    return NextResponse.json({
      projects: result.projects,
      calculatedAt: result.calculatedAt.toISOString(),
      refreshing: false,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'SUMMARY_FAILED';
    return NextResponse.json({ error: 'SUMMARY_FAILED', message }, { status: 502 });
  }
}
