import { NextRequest, NextResponse } from 'next/server';
import { withMessenger } from '@/lib/messenger-api';
import {
  SprintError,
  completeSprint,
  createSprint,
  loadSprintBoard,
  moveTask,
  setSize,
  startSprint,
  type Call,
  type SprintMove,
} from '@/lib/sprints';
import { isSprintSize } from '@/lib/sprint-shared';

export const dynamic = 'force-dynamic';

const id = (value: unknown) => (/^[1-9]\d{0,11}$/.test(String(value ?? '')) ? String(value) : '');
const bad = (error: string) => NextResponse.json({ error }, { status: 400 });
const optionalText = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
const optionalDate = (value: unknown) => {
  if (value === undefined || value === null || value === '') return '';
  return typeof value === 'string' && Number.isFinite(Date.parse(value)) ? value : null;
};

export function GET(req: NextRequest) {
  const projectId = id(req.nextUrl.searchParams.get('projectId'));
  if (!projectId) return Promise.resolve(bad('BAD_PROJECT'));
  return withMessenger(req, async (rawCall, memberId) =>
    NextResponse.json(await loadSprintBoard(rawCall as Call, memberId, projectId)),
  );
}

// Одно действие за запрос: мутации портала не повторяются, повтор POST это
// второй спринт или второй комментарий, а не безопасный retry.
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const projectId = id(body?.projectId);
  if (!projectId) return bad('BAD_PROJECT');
  if (typeof body?.action !== 'string') return bad('UNKNOWN_ACTION');

  const name = optionalText(body.name);
  const goal = optionalText(body.goal);
  const responsibleId = id(body.responsibleId);
  const dateStart = optionalDate(body.dateStart);
  const dateEnd = optionalDate(body.dateEnd);
  if (name.length > 255) return bad('BAD_NAME');
  if (dateStart === null || dateEnd === null) return bad('BAD_DATES');
  if (Boolean(dateStart) !== Boolean(dateEnd)) return bad('BAD_DATES');
  if (dateStart && dateEnd && Date.parse(dateEnd) <= Date.parse(dateStart)) return bad('BAD_DATES');

  return withMessenger(req, async (rawCall, memberId) => {
    const call = rawCall as Call;
    try {
      switch (body.action) {
        case 'createSprint':
          if (!responsibleId) return bad('BAD_RESPONSIBLE');
          return NextResponse.json(
            await createSprint(call, memberId, projectId, {
              name,
              goal,
              responsibleId,
              dateStart: dateStart || undefined,
              dateEnd: dateEnd || undefined,
            }),
          );
        case 'startSprint': {
          const sprintId = id(body.sprintId);
          if (!sprintId) return bad('BAD_SPRINT');
          return NextResponse.json(await startSprint(call, memberId, projectId, sprintId));
        }
        case 'completeSprint': {
          const sprintId = id(body.sprintId);
          if (!sprintId || !Array.isArray(body.moves) || body.moves.length > 500)
            return bad('BAD_MOVES');
          const moves: SprintMove[] = [];
          const seen = new Set<string>();
          for (const move of body.moves) {
            const taskId = id(move?.taskId);
            const to = move?.to === 'backlog' ? 'backlog' : id(move?.to);
            if (!taskId || !to || seen.has(taskId)) return bad('BAD_MOVES');
            seen.add(taskId);
            moves.push({ taskId, to });
          }
          return NextResponse.json(
            await completeSprint(call, memberId, projectId, sprintId, moves),
          );
        }
        case 'moveTask': {
          const taskId = id(body.taskId);
          const to = body.to === 'backlog' ? 'backlog' : id(body.to);
          if (!taskId || !to) return bad('BAD_MOVE');
          return NextResponse.json(await moveTask(call, memberId, projectId, taskId, to));
        }
        case 'setSize': {
          const taskId = id(body.taskId);
          if (!taskId || !(body.size === '' || isSprintSize(body.size))) return bad('BAD_SIZE');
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
