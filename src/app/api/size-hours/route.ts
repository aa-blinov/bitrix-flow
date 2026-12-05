import { NextRequest, NextResponse } from 'next/server';
import { getAuthorizedMemberId } from '@/lib/authorized-member';
import { sessionCookie } from '@/lib/session';
import { sizeHoursSettings } from '@/lib/size-settings';

export const dynamic = 'force-dynamic';

// Часы размеров нужны любому вошедшему: по ним считаются ёмкость спринта и подписи.
// Читать можно всем, менять только админ (см. /api/admin/size-hours).
export async function GET(req: NextRequest) {
  const memberId = await getAuthorizedMemberId(req.cookies.get(sessionCookie.name)?.value);
  if (!memberId) return NextResponse.json({ error: 'MEMBER_ID_REQUIRED' }, { status: 401 });
  return NextResponse.json({ hours: await sizeHoursSettings() });
}
