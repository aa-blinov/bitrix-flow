import { getDb } from './mongo';

export type SprintCreateResult = {
  sprintId: string;
  name: string;
  goal: string;
  status: 'planned';
  dateStart: string;
  dateEnd: string;
  /** Хвосты старой недели, перенесённые сразу при создании. */
  carried?: string[];
  carryFailed?: string[];
};

type SprintCreateRequest = {
  member_id: string;
  request_id: string;
  status: 'pending' | 'done';
  result?: SprintCreateResult;
  created_at: Date;
  completed_at?: Date;
};

export class SprintCreatePendingError extends Error {
  constructor() {
    super('Создание недели ещё не подтверждено');
    this.name = 'SprintCreatePendingError';
  }
}

export async function claimSprintCreate(
  memberId: string,
  requestId?: string,
): Promise<SprintCreateResult | null> {
  if (!requestId) return null;
  const db = await getDb();
  const requests = db.collection<SprintCreateRequest>('sprint_create_requests');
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
    throw new SprintCreatePendingError();
  }
}

export async function completeSprintCreate(
  memberId: string,
  requestId: string | undefined,
  result: SprintCreateResult,
) {
  if (!requestId) return;
  const db = await getDb();
  await db
    .collection<SprintCreateRequest>('sprint_create_requests')
    .updateOne(
      { member_id: memberId, request_id: requestId, status: 'pending' },
      { $set: { status: 'done', result, completed_at: new Date() } },
    );
}

export async function releaseSprintCreate(memberId: string, requestId?: string) {
  if (!requestId) return;
  const db = await getDb();
  await db
    .collection<SprintCreateRequest>('sprint_create_requests')
    .deleteOne({ member_id: memberId, request_id: requestId, status: 'pending' });
}
