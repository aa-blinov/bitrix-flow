import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/mongo';
import { getAuthorizedPerson } from '@/lib/authorized-member';
import { personalNoticeFilter } from '@/lib/notifications';
import { sessionCookie } from '@/lib/session';

export const dynamic = 'force-dynamic';

async function getPerson(req: NextRequest) {
  return getAuthorizedPerson(req.cookies.get(sessionCookie.name)?.value);
}

// Лента постранично, как списки задач: page + limit, в ответе total.
export async function GET(req: NextRequest) {
  const person = await getPerson(req);
  if (!person) return NextResponse.json({ error: 'MEMBER_ID_REQUIRED' }, { status: 400 });
  const { memberId, userId } = person;
  const db = await getDb();
  const params = req.nextUrl.searchParams;
  const limit = Math.min(Math.max(Number(params.get('limit')) || 50, 1), 200);
  const page = Math.max(Math.floor(Number(params.get('page')) || 1), 1);
  const filter: Record<string, unknown> = { member_id: memberId };
  // Фильтры ленты: проект и тип события. Значения — строки из UI, в запрос
  // идут как есть, без операторов.
  const projectId = params.get('projectId');
  if (projectId && /^\d+$/.test(projectId)) filter.projectId = projectId;
  const type = params.get('type');
  if (type && /^[a-z_]+$/.test(type)) filter.type = type;
  const conditions: Record<string, unknown>[] = [];
  // По умолчанию лента личная: портал шлёт события по всем задачам компании.
  if (params.get('scope') !== 'all') conditions.push(personalNoticeFilter(userId));
  if (params.get('important') === '1')
    conditions.push({
      $or: [
        { type: { $in: ['task_added', 'task_deleted', 'sprint_overload', 'task_updated'] } },
        { type: 'comment_added', message: { $regex: '@|\\[USER=', $options: 'i' } },
      ],
    });
  if (conditions.length) filter.$and = conditions;
  const collection = db.collection('notifications');
  const sinceValue = Number(params.get('since'));
  const since = Number.isFinite(sinceValue) && sinceValue > 0 ? new Date(sinceValue) : null;
  const unreadFilter = since ? { ...filter, created_at: { $gt: since } } : filter;
  // Колокольчику в оболочке нужен только счётчик: полная лента грузится при открытии.
  if (params.get('summary') === '1') {
    const unread = await collection.countDocuments(unreadFilter);
    return NextResponse.json(
      { notifications: [], total: 0, unread },
      { headers: { 'Cache-Control': 'private, max-age=10' } },
    );
  }
  const [rows, total, unread] = await Promise.all([
    collection
      .find(filter, { projection: { raw_event: 0, groupKey: 0, userIds: 0 } })
      .sort({ created_at: -1, _id: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .toArray(),
    collection.countDocuments(filter),
    collection.countDocuments(unreadFilter),
  ]);
  return NextResponse.json(
    {
      notifications: rows.map(({ _id, member_id, ...item }) => ({
        id: _id.toString(),
        ...item,
      })),
      total,
      unread,
    },
    { headers: { 'Cache-Control': 'private, max-age=10' } },
  );
}

// Запись общая для всех адресатов, поэтому очистка убирает из адресатов только себя.
export async function DELETE(req: NextRequest) {
  const person = await getPerson(req);
  if (!person) return NextResponse.json({ error: 'MEMBER_ID_REQUIRED' }, { status: 400 });
  const result = await (
    await getDb()
  )
    .collection<{ member_id: string; userIds: string[] }>('notifications')
    .updateMany(
      { member_id: person.memberId, userIds: person.userId },
      { $pull: { userIds: person.userId } },
    );
  return NextResponse.json({ deleted: result.modifiedCount });
}
