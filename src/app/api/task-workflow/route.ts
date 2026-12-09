import { NextRequest, NextResponse } from 'next/server';
import { withMessenger } from '@/lib/messenger-api';
import {
  WorkflowError,
  updateTaskWorkflow,
  type UpdateTaskWorkflowInput,
} from '@/lib/task-workflow';
import { DOD_CHECKS, type DodCheck } from '@/lib/workflow-shared';
import type { Call } from '@/lib/sprints';

export const dynamic = 'force-dynamic';

const bad = (error: string) => NextResponse.json({ error }, { status: 400 });

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const taskId = /^[1-9]\d{0,11}$/.test(String(body?.taskId ?? '')) ? String(body.taskId) : '';
  if (!taskId) return bad('BAD_TASK_ID');
  const input: UpdateTaskWorkflowInput = {};
  for (const key of ['draft', 'blocked', 'organizational', 'closeOrganizational'] as const) {
    if (body?.[key] !== undefined) {
      if (typeof body[key] !== 'boolean') return bad(`BAD_${key.toUpperCase()}`);
      input[key] = body[key];
    }
  }
  if (body?.dod !== undefined) {
    if (!body.dod || typeof body.dod !== 'object' || Array.isArray(body.dod)) return bad('BAD_DOD');
    input.dod = {};
    for (const [key, value] of Object.entries(body.dod)) {
      if (!DOD_CHECKS.includes(key as DodCheck) || typeof value !== 'boolean')
        return bad('BAD_DOD');
      input.dod[key as DodCheck] = value;
    }
  }
  if (Object.keys(input).length === 0) return bad('EMPTY_UPDATE');

  return withMessenger(req, async (rawCall, memberId) => {
    try {
      return NextResponse.json(await updateTaskWorkflow(rawCall as Call, memberId, taskId, input));
    } catch (error) {
      if (error instanceof WorkflowError)
        return NextResponse.json(
          { error: error.portalCode, message: error.message },
          { status: error.status },
        );
      throw error;
    }
  });
}
