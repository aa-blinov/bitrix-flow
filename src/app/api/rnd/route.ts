import { NextRequest, NextResponse } from 'next/server';
import { withMessenger } from '@/lib/messenger-api';
import { RndError, updateRndTask, type UpdateRndInput } from '@/lib/rnd';
import { RND_DECISIONS, RND_SOURCES, RND_STATES } from '@/lib/workflow-shared';
import type { Call } from '@/lib/sprints';

export const dynamic = 'force-dynamic';

const bad = (error: string) => NextResponse.json({ error }, { status: 400 });
const text = (value: unknown, max = 20_000) =>
  typeof value === 'string' ? value.trim().slice(0, max) : undefined;

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const taskId = /^[1-9]\d{0,11}$/.test(String(body?.taskId ?? '')) ? String(body.taskId) : '';
  if (!taskId) return bad('BAD_TASK_ID');

  const input: UpdateRndInput = {};
  if (body?.state !== undefined) {
    if (!RND_STATES.includes(body.state)) return bad('BAD_RND_STATE');
    input.state = body.state;
  }
  if (body?.source !== undefined) {
    if (body.source !== null && !RND_SOURCES.includes(body.source)) return bad('BAD_RND_SOURCE');
    input.source = body.source;
  }
  if (body?.limitHours !== undefined) {
    if (
      body.limitHours !== null &&
      (typeof body.limitHours !== 'number' || !Number.isFinite(body.limitHours))
    )
      return bad('BAD_RND_LIMIT');
    input.limitHours = body.limitHours;
  }
  for (const key of ['initiatorId', 'acceptorId'] as const) {
    if (body?.[key] !== undefined) {
      if (body[key] !== null && !/^\d{1,12}$/.test(String(body[key]))) return bad('BAD_RND_PERSON');
      input[key] = body[key] === null ? null : String(body[key]);
    }
  }
  for (const key of ['goal', 'questions', 'report', 'decisionNote'] as const) {
    const value = text(body?.[key]);
    if (value !== undefined) input[key] = value;
  }
  if (body?.decision !== undefined) {
    if (body.decision !== null && !RND_DECISIONS.includes(body.decision))
      return bad('BAD_RND_DECISION');
    input.decision = body.decision;
  }
  if (Object.keys(input).length === 0) return bad('EMPTY_UPDATE');

  return withMessenger(req, async (rawCall, memberId, userId) => {
    try {
      return NextResponse.json(
        await updateRndTask(rawCall as Call, memberId, taskId, input, String(userId || '')),
      );
    } catch (error) {
      if (error instanceof RndError)
        return NextResponse.json(
          { error: error.portalCode, message: error.message },
          { status: error.status },
        );
      throw error;
    }
  });
}
