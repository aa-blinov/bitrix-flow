import { NextRequest, NextResponse } from 'next/server';
import { withMessenger } from '@/lib/messenger-api';
import {
  DISCOVERY_CHECKS,
  DISCOVERY_STAGES,
  type DiscoveryCheck,
  type DiscoveryChecks,
  type DiscoveryStatus,
} from '@/lib/discovery-shared';
import {
  DiscoveryError,
  returnTaskToDiscovery,
  updateDiscoveryTask,
  type DiscoveryCall,
} from '@/lib/discovery';

export const dynamic = 'force-dynamic';

const bad = (error: string) => NextResponse.json({ error }, { status: 400 });

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const taskId = /^[1-9]\d{0,11}$/.test(String(body?.taskId ?? '')) ? String(body.taskId) : '';
  if (!taskId) return bad('BAD_TASK_ID');

  if (body?.action === 'return') {
    const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 2000) : '';
    if (!reason) return bad('RETURN_REASON_REQUIRED');
    return withMessenger(req, async (rawCall, memberId) => {
      try {
        return NextResponse.json(
          await returnTaskToDiscovery(rawCall as DiscoveryCall, memberId, taskId, reason),
        );
      } catch (error) {
        if (error instanceof DiscoveryError)
          return NextResponse.json(
            { error: error.portalCode, message: error.message },
            { status: error.status },
          );
        throw error;
      }
    });
  }

  const status = body?.status;
  if (
    status !== undefined &&
    status !== null &&
    !DISCOVERY_STAGES.some((stage) => stage.id === status)
  )
    return bad('BAD_DISCOVERY_STATUS');

  const checks: Partial<DiscoveryChecks> = {};
  if (body?.checks !== undefined) {
    if (!body.checks || typeof body.checks !== 'object' || Array.isArray(body.checks))
      return bad('BAD_DISCOVERY_CHECKS');
    for (const [key, value] of Object.entries(body.checks)) {
      if (!DISCOVERY_CHECKS.some((check) => check.id === key) || typeof value !== 'boolean')
        return bad('BAD_DISCOVERY_CHECKS');
      checks[key as DiscoveryCheck] = value;
    }
  }
  if (status === undefined && Object.keys(checks).length === 0) return bad('EMPTY_UPDATE');

  return withMessenger(req, async (rawCall, memberId) => {
    try {
      return NextResponse.json(
        await updateDiscoveryTask(rawCall as DiscoveryCall, memberId, taskId, {
          ...(status !== undefined ? { status: status as DiscoveryStatus | null } : {}),
          ...(Object.keys(checks).length ? { checks } : {}),
        }),
      );
    } catch (error) {
      if (error instanceof DiscoveryError)
        return NextResponse.json(
          { error: error.portalCode, message: error.message },
          { status: error.status },
        );
      throw error;
    }
  });
}
