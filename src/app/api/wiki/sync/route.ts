import { NextRequest, NextResponse } from 'next/server';
import { withAdmin } from '@/lib/admin';
import { outlineSyncPublicConfig, syncOutlineWiki } from '@/lib/outline-wiki-sync';
import { getProtectedMemberId } from '@/lib/portal';

export const dynamic = 'force-dynamic';

export function GET(req: NextRequest) {
  return withAdmin(req, async () => NextResponse.json(outlineSyncPublicConfig()));
}

export async function POST(req: NextRequest) {
  return withAdmin(req, async () => {
    const memberId = await getProtectedMemberId();
    if (!memberId) return NextResponse.json({ error: 'PORTAL_NOT_CONNECTED' }, { status: 400 });
    try {
      const result = await syncOutlineWiki(memberId);
      return NextResponse.json(result);
    } catch (error) {
      const code = error instanceof Error ? error.message : 'OUTLINE_SYNC_FAILED';
      const status = code === 'OUTLINE_SYNC_NOT_CONFIGURED' ? 400 : 502;
      const message = error instanceof Error ? error.message : String(error);
      console.warn('[outline-wiki] ручная синхронизация не удалась:', message);
      return NextResponse.json({ error: code, message }, { status });
    }
  });
}
