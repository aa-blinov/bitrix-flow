import { NextRequest, NextResponse } from 'next/server';
import { withAdmin } from '@/lib/admin';
import { normalizeSizeHours, saveSizeHoursSettings, sizeHoursSettings } from '@/lib/size-settings';

export const dynamic = 'force-dynamic';

// Часы размера меняют ёмкость спринтов и нагрузку команды: правит админ.
export function GET(req: NextRequest) {
  return withAdmin(req, async () => NextResponse.json({ hours: await sizeHoursSettings() }));
}

export function PUT(req: NextRequest) {
  return withAdmin(req, async () => {
    const hours = normalizeSizeHours(await req.json().catch(() => null));
    if (!hours) return NextResponse.json({ error: 'INVALID_SETTINGS' }, { status: 400 });
    await saveSizeHoursSettings(hours);
    return NextResponse.json({ hours: await sizeHoursSettings() });
  });
}
