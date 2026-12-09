import { getDb } from '@/lib/mongo';
import { bx24OAuth } from '@/lib/oauth-client';
import { refreshServerCache, serverCache } from '@/lib/server-cache';
import { extractWikiHeadings } from '@/lib/wiki-headings';
import type { WikiDocument, WikiKind } from '@/lib/wiki-types';

export type { WikiDocument, WikiHeading, WikiKind } from '@/lib/wiki-types';

// Контент живёт в базе знаний Bitrix24. Здесь только ID и короткий memory-кэш,
// чтобы открытие страницы не запрашивало портал на каждый переход.
const DOCUMENT_IDS: Record<WikiKind, number> = {
  product: Number(process.env.WIKI_PRODUCT_DOC_ID || 5),
  technical: Number(process.env.WIKI_TECH_DOC_ID || 7),
};
const WIKI_TTL_MS = 5 * 60 * 1000;

async function documentDomain(memberId: string): Promise<string> {
  const token = await (
    await getDb()
  )
    .collection('user_tokens')
    .findOne({ member_id: memberId }, { projection: { domain: 1 } });
  if (!token?.domain) throw new Error('WIKI_TOKEN_MISSING');
  return String(token.domain);
}

async function fetchDocument(memberId: string, id: number): Promise<WikiDocument> {
  if (!Number.isInteger(id) || id <= 0) throw new Error('WIKI_DOCUMENT_ID_INVALID');
  // База знаний портального уровня, поэтому читаем её токеном установки.
  // bx24OAuth сам обновляет просроченный токен и соблюдает контракт REST 3.0.
  const data = await bx24OAuth(
    memberId,
    'note.document.get',
    { id },
    {
      v3: true,
      json: true,
      parallel: true,
    },
  );
  const item = data?.item;
  if (!item?.id || typeof item.markdown !== 'string') throw new Error('WIKI_DOCUMENT_EMPTY');
  if (Number(item.id) !== id) throw new Error('WIKI_DOCUMENT_ID_MISMATCH');
  if (item.state && item.state !== 'live') throw new Error('WIKI_DOCUMENT_UNAVAILABLE');
  if (item.isArchived || item.isTrashed) throw new Error('WIKI_DOCUMENT_UNAVAILABLE');
  const domain = await documentDomain(memberId);
  return {
    id: Number(item.id),
    title: String(item.title || ''),
    markdown: item.markdown,
    headings: extractWikiHeadings(item.markdown),
    updatedAt: String(item.updatedAt || item.contentUpdatedAt || ''),
    url: `https://${domain}/note/document/${item.id}/`,
  };
}

export function loadWikiDocument(
  memberId: string,
  kind: WikiKind,
  force = false,
): Promise<WikiDocument> {
  const id = DOCUMENT_IDS[kind];
  const key = `${memberId}:wiki:${kind}:${id}`;
  const fetcher = () => fetchDocument(memberId, id);
  return force
    ? refreshServerCache(key, fetcher, WIKI_TTL_MS)
    : serverCache(key, fetcher, WIKI_TTL_MS);
}

export async function loadWikiDocuments(memberId: string, force = false) {
  const [product, technical] = await Promise.all([
    loadWikiDocument(memberId, 'product', force),
    loadWikiDocument(memberId, 'technical', force),
  ]);
  return { product, technical };
}
