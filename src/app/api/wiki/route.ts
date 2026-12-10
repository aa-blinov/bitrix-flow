import { NextRequest, NextResponse } from 'next/server';
import { getAuthorizedMemberId, getAuthorizedPerson } from '@/lib/authorized-member';
import {
  createWikiDocument,
  loadWikiDocumentById,
  loadWikiDocuments,
  moveWikiDocument,
  updateWikiDocument,
} from '@/lib/wiki';
import { sessionCookie } from '@/lib/session';

function errorStatus(error: unknown) {
  const code = error instanceof Error ? error.message : '';
  if (code === 'AUTHORIZATION_REQUIRED') return 401;
  if (
    [
      'WIKI_TITLE_INVALID',
      'WIKI_MARKDOWN_INVALID',
      'WIKI_DOCUMENT_ID_INVALID',
      'WIKI_PARENT_COLLECTION_MISMATCH',
      'WIKI_DOCUMENT_OUT_OF_SCOPE',
      'WIKI_PAGINATION_LOOP',
      'WIKI_ROOT_MOVE_FORBIDDEN',
      'WIKI_MOVE_CYCLE',
    ].includes(code)
  )
    return 400;
  if (code === 'NOTE_DOCUMENT_HAS_UNSAVED_CHANGES') return 409;
  const portalCode = (error as { portalCode?: string } | null)?.portalCode || '';
  if (/ACCESS|FORBIDDEN|DENIED/i.test(portalCode)) return 403;
  return 502;
}

export async function GET(req: NextRequest) {
  const memberId = await getAuthorizedMemberId(req.cookies.get(sessionCookie.name)?.value);
  if (!memberId) return NextResponse.json({ error: 'AUTHORIZATION_REQUIRED' }, { status: 401 });

  try {
    const force = req.nextUrl.searchParams.get('force') === '1';
    const requestedId = Number(req.nextUrl.searchParams.get('doc') || '');
    if (requestedId) {
      if (!Number.isInteger(requestedId) || requestedId <= 0)
        return NextResponse.json({ error: 'WIKI_DOCUMENT_ID_INVALID' }, { status: 400 });
      return NextResponse.json({
        document: await loadWikiDocumentById(memberId, requestedId, force),
      });
    }
    return NextResponse.json(await loadWikiDocuments(memberId, force));
  } catch (error) {
    const message = error instanceof Error ? error.message : 'WIKI_FAILED';
    console.warn('[wiki] документация недоступна:', message);
    return NextResponse.json({ error: 'WIKI_FAILED', message }, { status: errorStatus(error) });
  }
}

export async function POST(req: NextRequest) {
  const person = await getAuthorizedPerson(req.cookies.get(sessionCookie.name)?.value);
  if (!person) return NextResponse.json({ error: 'AUTHORIZATION_REQUIRED' }, { status: 401 });
  const body = await req.json().catch(() => null);
  if (!body || typeof body.action !== 'string')
    return NextResponse.json({ error: 'UNKNOWN_ACTION' }, { status: 400 });

  try {
    if (body.action === 'create') {
      if (body.kind !== 'product' && body.kind !== 'technical')
        return NextResponse.json({ error: 'WIKI_KIND_INVALID' }, { status: 400 });
      let parentId: number | null = null;
      if (body.parentId !== undefined && body.parentId !== null && body.parentId !== '') {
        if (!/^[1-9]\d{0,11}$/.test(String(body.parentId)))
          return NextResponse.json({ error: 'WIKI_DOCUMENT_ID_INVALID' }, { status: 400 });
        parentId = Number(body.parentId);
      }
      const document = await createWikiDocument(person.memberId, String(person.userId), {
        kind: body.kind,
        parentId,
        title: body.title,
        markdown: body.markdown,
      });
      return NextResponse.json({ document });
    }
    if (body.action === 'update') {
      const document = await updateWikiDocument(
        person.memberId,
        String(person.userId),
        Number(body.id),
        {
          title: body.title,
          markdown: body.markdown,
        },
      );
      return NextResponse.json({ document });
    }
    if (body.action === 'move') {
      let parentId: number | null = null;
      if (body.parentId !== undefined && body.parentId !== null && body.parentId !== '') {
        if (!/^[1-9]\d{0,11}$/.test(String(body.parentId)))
          return NextResponse.json({ error: 'WIKI_DOCUMENT_ID_INVALID' }, { status: 400 });
        parentId = Number(body.parentId);
      }
      const document = await moveWikiDocument(
        person.memberId,
        String(person.userId),
        Number(body.id),
        parentId,
      );
      return NextResponse.json({ document });
    }
    return NextResponse.json({ error: 'UNKNOWN_ACTION' }, { status: 400 });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'WIKI_FAILED';
    console.warn('[wiki] сохранение не удалось:', message);
    return NextResponse.json({ error: 'WIKI_FAILED', message }, { status: errorStatus(error) });
  }
}
