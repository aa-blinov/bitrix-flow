import { NextRequest, NextResponse } from 'next/server';
import { withMessenger } from '@/lib/messenger-api';
import {
  SprintError,
  completeSprint,
  createSprint,
  listSprintOptions,
  loadSprintBoard,
  loadMySprint,
  moveTask,
  setAssignee,
  setDeadline,
  setMeta,
  setSize,
  startSprint,
  stopSprint,
  reopenSprint,
  updateSprint,
  type Call,
  type SprintMove,
} from '@/lib/sprints';
import { isTaskSize } from '@/lib/sprint-shared';

export const dynamic = 'force-dynamic';

const id = (value: unknown) => (/^[1-9]\d{0,11}$/.test(String(value ?? '')) ? String(value) : '');
const scopeProject = (value: unknown) => {
  if (value === undefined || value === null || value === '') return { projectId: '' };
  const projectId = id(value);
  return projectId ? { projectId } : { projectId: '', error: 'BAD_PROJECT' };
};
const bad = (error: string) => NextResponse.json({ error }, { status: 400 });
const optionalText = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
const carryIds = (value: unknown) =>
  Array.isArray(value) ? value.map(id).filter(Boolean).slice(0, 200) : [];
const optionalDate = (value: unknown) => {
  if (value === undefined || value === null || value === '') return '';
  return typeof value === 'string' && Number.isFinite(Date.parse(value)) ? value : null;
};

export function GET(req: NextRequest) {
  const scope = scopeProject(req.nextUrl.searchParams.get('projectId'));
  if (scope.error) return Promise.resolve(bad(scope.error));
  return withMessenger(req, async (rawCall, memberId, userId, person) => {
    const call = rawCall as Call;
    if (req.nextUrl.searchParams.get('options') === '1') {
      try {
        return NextResponse.json({ sprints: await listSprintOptions(call, memberId, userId) });
      } catch (error) {
        if (!(error instanceof SprintError)) throw error;
        return NextResponse.json(
          { error: error.portalCode, message: error.message },
          { status: error.status },
        );
      }
    }
    if (req.nextUrl.searchParams.get('mine') === '1')
      return NextResponse.json(
        await loadMySprint(call, memberId, userId, person.user.role === 'admin'),
      );
    return NextResponse.json(
      await loadSprintBoard(call, memberId, scope.projectId, userId, person.user.role === 'admin'),
    );
  });
}

// Одно действие за запрос: мутации портала не повторяются, повтор POST это
// второй спринт или второй комментарий, а не безопасный retry.
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const scope = scopeProject(body?.projectId);
  if (scope.error) return bad(scope.error);
  const projectId = scope.projectId;
  if (typeof body?.action !== 'string') return bad('UNKNOWN_ACTION');

  const name = optionalText(body.name);
  const goal = optionalText(body.goal);
  const requestId = optionalText(body.requestId);
  const responsibleId = id(body.responsibleId);
  const dateStart = optionalDate(body.dateStart);
  const dateEnd = optionalDate(body.dateEnd);
  if (name.length > 255) return bad('BAD_NAME');
  if (requestId.length > 100) return bad('BAD_REQUEST_ID');
  if (dateStart === null || dateEnd === null) return bad('BAD_DATES');
  if (Boolean(dateStart) !== Boolean(dateEnd)) return bad('BAD_DATES');
  if (dateStart && dateEnd && Date.parse(dateEnd) <= Date.parse(dateStart)) return bad('BAD_DATES');

  return withMessenger(req, async (rawCall, memberId, userId, person) => {
    const call = rawCall as Call;
    const admin = person.user.role === 'admin';
    try {
      switch (body.action) {
        case 'createSprint':
          if (!responsibleId) return bad('BAD_RESPONSIBLE');
          return NextResponse.json(
            await createSprint(
              call,
              memberId,
              projectId,
              {
                name,
                goal,
                responsibleId,
                dateStart: dateStart || undefined,
                dateEnd: dateEnd || undefined,
                requestId: requestId || undefined,
                carryTaskIds: carryIds(body.carryTaskIds),
                carryFromSprintId: id(body.carryFromSprintId),
              },
              userId,
              admin,
            ),
          );
        case 'updateSprint': {
          const sprintId = id(body.sprintId);
          if (!sprintId) return bad('BAD_SPRINT');
          if (!responsibleId) return bad('BAD_RESPONSIBLE');
          return NextResponse.json(
            await updateSprint(
              call,
              memberId,
              projectId,
              sprintId,
              {
                name,
                goal,
                responsibleId,
                dateStart: dateStart || undefined,
                dateEnd: dateEnd || undefined,
              },
              userId,
              admin,
            ),
          );
        }
        case 'startSprint': {
          const sprintId = id(body.sprintId);
          if (!sprintId) return bad('BAD_SPRINT');
          return NextResponse.json(
            await startSprint(call, memberId, projectId, sprintId, userId, admin),
          );
        }
        case 'stopSprint':
        case 'reopenSprint': {
          const sprintId = id(body.sprintId);
          if (!sprintId) return bad('BAD_SPRINT');
          const run = body.action === 'stopSprint' ? stopSprint : reopenSprint;
          return NextResponse.json(await run(call, memberId, projectId, sprintId, userId, admin));
        }
        case 'completeSprint': {
          const sprintId = id(body.sprintId);
          if (!sprintId || !Array.isArray(body.moves)) return bad('BAD_MOVES');
          const moves: SprintMove[] = [];
          const seen = new Set<string>();
          for (const move of body.moves) {
            const taskId = id(move?.taskId);
            const to = move?.to === 'backlog' ? 'backlog' : id(move?.to);
            if (!taskId || !to || seen.has(taskId)) return bad('BAD_MOVES');
            seen.add(taskId);
            moves.push({ taskId, to });
          }
          const summary = optionalText(body.summary).slice(0, 2000);
          return NextResponse.json(
            await completeSprint(
              call,
              memberId,
              projectId,
              sprintId,
              moves,
              userId,
              admin,
              summary,
            ),
          );
        }
        case 'moveTask': {
          const taskId = id(body.taskId);
          const to = body.to === 'backlog' ? 'backlog' : id(body.to);
          if (!taskId || !to) return bad('BAD_MOVE');
          return NextResponse.json(await moveTask(call, memberId, projectId, taskId, to, userId));
        }
        case 'setAssignee': {
          const taskId = id(body.taskId);
          const nextResponsibleId = body.responsibleId === '' ? '' : responsibleId;
          if (!taskId || (!nextResponsibleId && body.responsibleId !== ''))
            return bad('BAD_RESPONSIBLE');
          return NextResponse.json(
            await setAssignee(call, memberId, projectId, taskId, nextResponsibleId),
          );
        }
        case 'setDeadline': {
          const taskId = id(body.taskId);
          const day = typeof body.deadline === 'string' ? body.deadline.slice(0, 10) : '';
          if (!taskId) return bad('BAD_DEADLINE');
          return NextResponse.json(await setDeadline(call, memberId, projectId, taskId, day));
        }
        case 'setMeta': {
          const taskId = id(body.taskId);
          const kind = body.kind === 'prio' || body.kind === 'type' ? body.kind : null;
          if (!taskId || !kind || typeof body.value !== 'string') return bad('BAD_META');
          return NextResponse.json(
            await setMeta(call, memberId, projectId, taskId, kind, body.value),
          );
        }
        case 'setSize': {
          const taskId = id(body.taskId);
          if (!taskId || !(body.size === '' || isTaskSize(body.size))) return bad('BAD_SIZE');
          return NextResponse.json(await setSize(call, memberId, projectId, taskId, body.size));
        }
        default:
          return bad('UNKNOWN_ACTION');
      }
    } catch (error) {
      if (error instanceof SprintError)
        return NextResponse.json(
          { error: error.portalCode, message: error.message, ...(error.details || {}) },
          { status: error.status },
        );
      throw error;
    }
  });
}
