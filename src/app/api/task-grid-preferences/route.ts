import { NextRequest, NextResponse } from 'next/server';
import { getAuthorizedPerson } from '@/lib/authorized-member';
import { sessionCookie } from '@/lib/session';
import { getDb } from '@/lib/mongo';
import {
  normalizeGridColumns,
  normalizeGridSorts,
  normalizeGridWidths,
} from '@/lib/task-grid-layout';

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
  const visibleColumns = normalizeGridColumns(config?.visibleColumns);
  if (visibleColumns.length === 0)
    return NextResponse.json({ error: 'INVALID_COLUMNS' }, { status: 400 });

  const columnWidths = normalizeGridWidths(config?.columnWidths);
  const sorts = normalizeGridSorts(config?.sorts);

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
