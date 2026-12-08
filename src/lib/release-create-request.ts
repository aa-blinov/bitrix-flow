import { getDb } from './mongo';
import type { ReleaseStatus } from './release-shared';

export type ReleaseCreateResult = {
  releaseId: string;
  name: string;
  goal: string;
  status: ReleaseStatus;
  dateStart: string | null;
  dateEnd: string | null;
};

type ReleaseCreateRequest = {
  member_id: string;
  request_id: string;
  status: 'pending' | 'done';
  result?: ReleaseCreateResult;
  created_at: Date;
  completed_at?: Date;
};

export class ReleaseCreatePendingError extends Error {
  stale: boolean;

  constructor(stale = false) {
    super('Создание релиза ещё не подтверждено');
    this.name = 'ReleaseCreatePendingError';
    this.stale = stale;
  }
}

export async function claimReleaseCreate(
  memberId: string,
  requestId?: string,
): Promise<ReleaseCreateResult | null> {
  if (!requestId) return null;
  const db = await getDb();
  const requests = db.collection<ReleaseCreateRequest>('release_create_requests');
  try {
    await requests.insertOne({
      member_id: memberId,
      request_id: requestId,
      status: 'pending',
      created_at: new Date(),
    });
    return null;
  } catch (error) {
    if ((error as { code?: number })?.code !== 11000) throw error;
    const existing = await requests.findOne({ member_id: memberId, request_id: requestId });
    if (existing?.status === 'done' && existing.result) return existing.result;
    if (existing?.status === 'pending') {
      const age = Date.now() - new Date(existing.created_at).getTime();
      if (age > 5 * 60_000) throw new ReleaseCreatePendingError(true);
    }
    throw new ReleaseCreatePendingError();
  }
}

export async function completeReleaseCreate(
  memberId: string,
  requestId: string | undefined,
  result: ReleaseCreateResult,
) {
  if (!requestId) return;
  const db = await getDb();
  await db
    .collection<ReleaseCreateRequest>('release_create_requests')
    .updateOne(
      { member_id: memberId, request_id: requestId, status: 'pending' },
      { $set: { status: 'done', result, completed_at: new Date() } },
    );
}

export async function releaseReleaseCreate(memberId: string, requestId?: string) {
  if (!requestId) return;
  const db = await getDb();
  await db
    .collection<ReleaseCreateRequest>('release_create_requests')
    .deleteOne({ member_id: memberId, request_id: requestId, status: 'pending' });
}
