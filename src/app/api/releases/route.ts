import { NextRequest, NextResponse } from 'next/server';
import { withMessenger } from '@/lib/messenger-api';
import { bx24OAuth } from '@/lib/oauth-client';
import { isMockEnabled } from '@/lib/mock-b24';
import { SprintError } from '@/lib/sprints';
import {
  ReleaseError,
  completeRelease,
  createRelease,
  listReleaseOptions,
  loadReleaseBoard,
  moveTaskToRelease,
  reopenRelease,
  startRelease,
  stopRelease,
  updateRelease,
  type Call,
} from '@/lib/releases';

export const dynamic = 'force-dynamic';

const id = (value: unknown) => (/^[1-9]\d{0,11}$/.test(String(value ?? '')) ? String(value) : '');
const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
const date = (value: unknown) => {
  if (value === undefined || value === null || value === '') return '';
  return typeof value === 'string' && Number.isFinite(Date.parse(value)) ? value : null;
};
const bad = (error: string) => NextResponse.json({ error }, { status: 400 });

export function GET(req: NextRequest) {
  return withMessenger(req, async (rawCall, memberId, userId, person) => {
    const call = rawCall as Call;
    try {
      if (req.nextUrl.searchParams.get('options') === '1')
        return NextResponse.json({ releases: await listReleaseOptions(call, memberId) });
      return NextResponse.json(
        await loadReleaseBoard(call, memberId, userId, person.user.role === 'admin'),
      );
    } catch (error) {
      if (error instanceof ReleaseError || error instanceof SprintError)
        return NextResponse.json(
          { error: error.portalCode, message: error.message, ...(error.details || {}) },
          { status: error.status },
        );
      throw error;
    }
  });
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  if (typeof body?.action !== 'string') return bad('UNKNOWN_ACTION');
  const name = text(body.name);
  const goal = text(body.goal);
  const requestId = text(body.requestId);
  const responsibleId = id(body.responsibleId);
  const dateStart = date(body.dateStart);
  const dateEnd = date(body.dateEnd);
  if (name.length > 255) return bad('BAD_NAME');
  if (goal.length > 10_000) return bad('BAD_GOAL');
  if (requestId.length > 100) return bad('BAD_REQUEST_ID');
  if (dateStart === null || dateEnd === null) return bad('BAD_DATES');
  if (Boolean(dateStart) !== Boolean(dateEnd)) return bad('BAD_DATES');
  if (dateStart && dateEnd && Date.parse(dateEnd) <= Date.parse(dateStart)) return bad('BAD_DATES');

  return withMessenger(req, async (rawCall, memberId, _userId, person) => {
    const call = rawCall as Call;
    const admin = person.user.role === 'admin';
    try {
      switch (body.action) {
        case 'createRelease':
          if (!responsibleId) return bad('BAD_RESPONSIBLE');
          return NextResponse.json(
            await createRelease(
              call,
              memberId,
              {
                name,
                goal,
                responsibleId,
                dateStart: dateStart || undefined,
                dateEnd: dateEnd || undefined,
                requestId: requestId || undefined,
              },
              _userId,
              admin,
            ),
          );
        case 'updateRelease': {
          const releaseId = id(body.releaseId);
          if (!releaseId || !responsibleId) return bad('BAD_RELEASE');
          return NextResponse.json(
            await updateRelease(
              call,
              memberId,
              releaseId,
              {
                name,
                goal,
                responsibleId,
                dateStart:
                  body.dateStart === undefined
                    ? undefined
                    : dateStart === ''
                      ? null
                      : dateStart || undefined,
                dateEnd:
                  body.dateEnd === undefined
                    ? undefined
                    : dateEnd === ''
                      ? null
                      : dateEnd || undefined,
              },
              admin,
            ),
          );
        }
        case 'startRelease':
        case 'stopRelease':
        case 'reopenRelease': {
          const releaseId = id(body.releaseId);
          if (!releaseId) return bad('BAD_RELEASE');
          const run = { startRelease, stopRelease, reopenRelease }[
            body.action as 'startRelease' | 'stopRelease' | 'reopenRelease'
          ];
          return NextResponse.json(await run(call, memberId, releaseId, admin));
        }
        case 'completeRelease': {
          const releaseId = id(body.releaseId);
          if (!releaseId) return bad('BAD_RELEASE');
          const auditCall: Call = isMockEnabled()
            ? call
            : (method, params = {}, mutation = false, json = false, v3 = false) =>
                bx24OAuth(memberId, method, params, { parallel: !mutation, json, v3 });
          return NextResponse.json(
            await completeRelease(call, memberId, releaseId, admin, auditCall),
          );
        }
        case 'moveTask': {
          const taskId = id(body.taskId);
          const to = body.to === '' || body.to === null ? null : id(body.to);
          if (!taskId || (body.to !== '' && body.to !== null && !to)) return bad('BAD_MOVE');
          return NextResponse.json(await moveTaskToRelease(call, memberId, taskId, to));
        }
        default:
          return bad('UNKNOWN_ACTION');
      }
    } catch (error) {
      if (error instanceof ReleaseError || error instanceof SprintError)
        return NextResponse.json(
          { error: error.portalCode, message: error.message, ...(error.details || {}) },
          { status: error.status },
        );
      throw error;
    }
  });
}
