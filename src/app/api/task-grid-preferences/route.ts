import { NextRequest, NextResponse } from 'next/server';
import { getAuthorizedPerson } from '@/lib/authorized-member';
import { sessionCookie } from '@/lib/session';
import { getDb } from '@/lib/mongo';

const COLUMN_KEYS = new Set([
  'title',
  'project',
  'stage',
  'assignee',
  'priority',
  'deadline',
  'estimate',
  'actual',
  'updated',
  'description',
  'created',
  'comments',
  'parent',
  'storyPoints',
  'size',
  'prio',
  'taskType',
  'tags',
]);

// Раскладка своя у каждого человека: общая на портал запись давала любому, кто включил
// колонку, менять таблицу всем остальным. Старые записи без userId просто не читаются.
async function owner(request: NextRequest) {
  const person = await getAuthorizedPerson(request.cookies.get(sessionCookie.name)?.value);
  return person ? { memberId: person.memberId, userId: person.userId } : null;
}

function normalizeScope(value: unknown): 'all' | 'my' | 'projects' {
  return value === 'my' || value === 'projects' ? value : 'all';
}

export async function GET(request: NextRequest) {
  const who = await owner(request);
  if (!who) return NextResponse.json({ error: 'AUTHENTICATION_REQUIRED' }, { status: 401 });

  const scope = normalizeScope(request.nextUrl.searchParams.get('scope'));
  const preference = await (
    await getDb()
  )
    .collection('task_grid_preferences')
    .findOne({ ...who, scope });
  return NextResponse.json({ preference: preference?.config || null });
}

export async function PUT(request: NextRequest) {
  const who = await owner(request);
  if (!who) return NextResponse.json({ error: 'AUTHENTICATION_REQUIRED' }, { status: 401 });

  const body = await request.json().catch(() => null);
  const scope = normalizeScope(body?.scope);
  const config = body?.config;
  const visibleColumns = Array.isArray(config?.visibleColumns)
    ? [
        ...new Set(
          config.visibleColumns.filter(
            (column: unknown) => typeof column === 'string' && COLUMN_KEYS.has(column),
          ),
        ),
      ]
    : [];
  if (!visibleColumns.includes('title')) visibleColumns.unshift('title');
  if (visibleColumns.length === 0)
    return NextResponse.json({ error: 'INVALID_COLUMNS' }, { status: 400 });

  const columnWidths: Record<string, number> = {};
  if (config?.columnWidths && typeof config.columnWidths === 'object') {
    for (const [column, width] of Object.entries(config.columnWidths)) {
      if (COLUMN_KEYS.has(column) && typeof width === 'number' && Number.isFinite(width)) {
        columnWidths[column] = Math.min(800, Math.max(80, Math.round(width)));
      }
    }
  }

  const sorts = (Array.isArray(config?.sorts) ? config.sorts : [])
    .filter(
      (sort: { key?: unknown; direction?: unknown }) =>
        COLUMN_KEYS.has(String(sort?.key)) && ['asc', 'desc'].includes(String(sort?.direction)),
    )
    .slice(0, 3)
    .map((sort: { key: string; direction: string }) => ({
      key: sort.key,
      direction: sort.direction,
    }));

  // Версия раскладки едет вместе с ней: без сохранения клиент на каждом открытии
  // считал бы раскладку старой, добавлял колонки заново и слал лишний PUT.
  const layoutVersion = Number(config?.layoutVersion) || 0;
  const savedConfig = { layoutVersion, visibleColumns, columnWidths, sorts };
  await (await getDb()).collection('task_grid_preferences').updateOne(
    { ...who, scope },
    {
      $set: { config: savedConfig, updatedAt: new Date() },
      $setOnInsert: { ...who, scope },
    },
    { upsert: true },
  );
  return NextResponse.json({ preference: savedConfig });
}
