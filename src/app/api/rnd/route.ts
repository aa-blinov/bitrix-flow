import { NextRequest, NextResponse } from 'next/server';
import { withMessenger } from '@/lib/messenger-api';
import {
  RndError,
  createRndTask,
  updateRndTask,
  type CreateRndInput,
  type UpdateRndInput,
} from '@/lib/rnd';
import {
  RND_CONFIDENCE,
  RND_DECISIONS,
  RND_DELIVERABLES,
  RND_KINDS,
  RND_QUESTION_TYPES,
  RND_SOURCES,
  RND_STATES,
  RND_TEXT_FIELD_KEYS,
} from '@/lib/workflow-shared';
import type { Call } from '@/lib/sprints';

export const dynamic = 'force-dynamic';

const bad = (error: string) => NextResponse.json({ error }, { status: 400 });
const text = (value: unknown, max = 20_000) =>
  typeof value === 'string' ? value.trim().slice(0, max) : undefined;

function parseCreate(body: any): CreateRndInput | string {
  const title = text(body?.title, 255);
  if (!title) return 'RND_TITLE_REQUIRED';
  const projectId = String(body?.projectId ?? '');
  if (!/^[1-9]\d{0,11}$/.test(projectId)) return 'BAD_PROJECT';
  if (!RND_SOURCES.includes(body?.source)) return 'BAD_RND_SOURCE';
  const deadline = text(body?.deadline, 40);
  if (deadline && !/^\d{4}-\d{2}-\d{2}/.test(deadline)) return 'BAD_DEADLINE';
  return {
    title,
    projectId,
    deadline: deadline || undefined,
    source: body.source,
    why: text(body?.why) || '',
    decide: text(body?.decide) || '',
    constraints: text(body?.constraints) || '',
    context: text(body?.context) || '',
  };
}

function parseUpdate(body: any): UpdateRndInput | string {
  const input: UpdateRndInput = {};
  if (body?.state !== undefined) {
    if (!RND_STATES.includes(body.state)) return 'BAD_RND_STATE';
    input.state = body.state;
  }
  if (body?.source !== undefined) {
    if (body.source !== null && !RND_SOURCES.includes(body.source)) return 'BAD_RND_SOURCE';
    input.source = body.source;
  }
  const enums = [
    ['kind', RND_KINDS],
    ['questionType', RND_QUESTION_TYPES],
    ['confidence', RND_CONFIDENCE],
    ['recommendation', RND_DECISIONS],
  ] as const;
  for (const [key, allowed] of enums) {
    if (body?.[key] === undefined) continue;
    if (body[key] !== null && !(allowed as readonly string[]).includes(body[key]))
      return 'BAD_RND_FIELD';
    input[key] = body[key];
  }
  if (body?.deliverables !== undefined) {
    if (
      !Array.isArray(body.deliverables) ||
      body.deliverables.some((value: unknown) => !RND_DELIVERABLES.includes(value as never))
    )
      return 'BAD_RND_FIELD';
    input.deliverables = body.deliverables;
  }
  if (body?.limitHours !== undefined) {
    if (
      body.limitHours !== null &&
      (typeof body.limitHours !== 'number' || !Number.isFinite(body.limitHours))
    )
      return 'BAD_RND_LIMIT';
    input.limitHours = body.limitHours;
  }
  for (const key of ['initiatorId', 'acceptorId'] as const) {
    if (body?.[key] !== undefined) {
      if (body[key] !== null && !/^\d{1,12}$/.test(String(body[key]))) return 'BAD_RND_PERSON';
      input[key] = body[key] === null ? null : String(body[key]);
    }
  }
  for (const key of RND_TEXT_FIELD_KEYS) {
    const value = text(body?.[key]);
    if (value !== undefined) input[key] = value;
  }
  if (body?.decision !== undefined) {
    if (body.decision !== null && !RND_DECISIONS.includes(body.decision)) return 'BAD_RND_DECISION';
    input.decision = body.decision;
  }
  if (body?.confirm === true) input.confirm = true;
  if (Object.keys(input).length === 0) return 'EMPTY_UPDATE';
  return input;
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const creating = body?.action === 'create';
  const taskId = /^[1-9]\d{0,11}$/.test(String(body?.taskId ?? '')) ? String(body.taskId) : '';
  if (!creating && !taskId) return bad('BAD_TASK_ID');
  const input = creating ? parseCreate(body) : parseUpdate(body);
  if (typeof input === 'string') return bad(input);

  return withMessenger(req, async (rawCall, memberId, userId) => {
    try {
      const call = rawCall as Call;
      const user = String(userId || '');
      return NextResponse.json(
        creating
          ? await createRndTask(call, memberId, user, input as CreateRndInput)
          : await updateRndTask(call, memberId, taskId, input as UpdateRndInput, user),
      );
    } catch (error) {
      if (error instanceof RndError)
        return NextResponse.json(
          { error: error.portalCode, message: error.message, ...(error.details || {}) },
          { status: error.status },
        );
      throw error;
    }
  });
}
