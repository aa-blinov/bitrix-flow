import { NextRequest, NextResponse } from 'next/server';
import { getAuthorizedMemberId } from '@/lib/authorized-member';
import { loadWikiDocuments } from '@/lib/wiki';
import { sessionCookie } from '@/lib/session';

export async function GET(req: NextRequest) {
  const memberId = await getAuthorizedMemberId(req.cookies.get(sessionCookie.name)?.value);
  if (!memberId) return NextResponse.json({ error: 'AUTHORIZATION_REQUIRED' }, { status: 401 });

  try {
    const force = req.nextUrl.searchParams.get('force') === '1';
    return NextResponse.json(await loadWikiDocuments(memberId, force));
  } catch (error) {
    const message = error instanceof Error ? error.message : 'WIKI_FAILED';
    console.warn('[wiki] документация недоступна:', message);
    return NextResponse.json({ error: 'WIKI_FAILED', message }, { status: 502 });
  }
}
