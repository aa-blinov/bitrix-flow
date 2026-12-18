import { getDb } from '@/lib/mongo';
import { bx24OAuth } from '@/lib/oauth-client';
import { invalidateByPrefix, refreshServerCache, serverCache } from '@/lib/server-cache';
import { extractWikiHeadings } from '@/lib/wiki-headings';
import type {
  CreateWikiDocumentInput,
  UpdateWikiDocumentInput,
  WikiDocument,
  WikiKind,
  WikiTreeNode,
  WikiTrees,
} from '@/lib/wiki-types';

export type {
  CreateWikiDocumentInput,
  UpdateWikiDocumentInput,
  WikiDocument,
  WikiHeading,
  WikiKind,
  WikiTreeNode,
  WikiTrees,
} from '@/lib/wiki-types';

const DOCUMENT_IDS: Record<WikiKind, number> = {
  product: Number(process.env.WIKI_PRODUCT_DOC_ID || 5),
  technical: Number(process.env.WIKI_TECH_DOC_ID || 7),
};
const WIKI_TTL_MS = 5 * 60 * 1000;
const MARKDOWN_LIMIT = 1_048_576;
const PAGE_LIMIT = 200;

type WikiItem = {
  id?: number | string;
  title?: string;
  markdown?: string;
  collectionId?: number | string | null;
  parentId?: number | string | null;
  position?: number | string;
  updatedAt?: string;
  contentUpdatedAt?: string;
  state?: string;
  isArchived?: boolean;
  isTrashed?: boolean;
};

function positiveId(value: unknown): number | null {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
}

function validateText(title: unknown, markdown: unknown) {
  if (typeof title !== 'string' || !title.trim() || title.trim().length > 255)
    throw new Error('WIKI_TITLE_INVALID');
  if (typeof markdown !== 'string' || Buffer.byteLength(markdown, 'utf8') > MARKDOWN_LIMIT)
    throw new Error('WIKI_MARKDOWN_INVALID');
  return { title: title.trim(), markdown };
}

async function documentDomain(memberId: string): Promise<string> {
  const token = await (
    await getDb()
  )
    .collection('user_tokens')
    .findOne({ member_id: memberId }, { projection: { domain: 1 } });
  if (!token?.domain) throw new Error('WIKI_TOKEN_MISSING');
  return String(token.domain);
}

function documentUrl(domain: string, id: number) {
  return `https://${domain}/note/document/${id}/`;
}

async function mapDocument(memberId: string, item: WikiItem, id: number): Promise<WikiDocument> {
  if (!positiveId(item?.id) || typeof item.markdown !== 'string')
    throw new Error('WIKI_DOCUMENT_EMPTY');
  if (Number(item.id) !== id) throw new Error('WIKI_DOCUMENT_ID_MISMATCH');
  if (item.state && item.state !== 'live') throw new Error('WIKI_DOCUMENT_UNAVAILABLE');
  if (item.isArchived || item.isTrashed) throw new Error('WIKI_DOCUMENT_UNAVAILABLE');
  const domain = await documentDomain(memberId);
  return {
    id: Number(item.id),
    title: String(item.title || ''),
    parentId: positiveId(item.parentId),
    collectionId: positiveId(item.collectionId),
    position: Number(item.position) || 0,
    markdown: item.markdown,
    headings: extractWikiHeadings(item.markdown),
    updatedAt: String(item.updatedAt || item.contentUpdatedAt || ''),
    url: documentUrl(domain, id),
  };
}

async function fetchDocument(memberId: string, id: number): Promise<WikiDocument> {
  if (!positiveId(id)) throw new Error('WIKI_DOCUMENT_ID_INVALID');
  const data = await bx24OAuth(
    memberId,
    'note.document.get',
    { id },
    { v3: true, json: true, parallel: true },
  );
  return mapDocument(memberId, (data?.item || data) as WikiItem, id);
}

async function fetchTree(memberId: string, kind: WikiKind): Promise<WikiTreeNode[]> {
  const root = await loadWikiDocument(memberId, kind);
  if (!root.collectionId) throw new Error('WIKI_COLLECTION_MISSING');
  const items: WikiItem[] = [];
  const seenCursors = new Set<string>();
  let afterCursor: Record<string, unknown> | undefined;
  for (;;) {
    const result = await bx24OAuth(
      memberId,
      'note.document.list',
      {
        filter: [['collectionId', '=', root.collectionId]],
        select: [
          'id',
          'title',
          'parentId',
          'collectionId',
          'position',
          'contentUpdatedAt',
          'state',
        ],
        pagination: { limit: PAGE_LIMIT, ...(afterCursor ? { afterCursor } : {}) },
      },
      { v3: true, json: true, parallel: true },
    );
    items.push(...((result?.items || []) as WikiItem[]));
    afterCursor = result?.nextCursor || undefined;
    if (!afterCursor) break;
    const cursorKey = JSON.stringify(afterCursor);
    if (seenCursors.has(cursorKey)) throw new Error('WIKI_PAGINATION_LOOP');
    seenCursors.add(cursorKey);
  }

  const domain = await documentDomain(memberId);
  const nodes = new Map<number, WikiTreeNode>();
  for (const item of items) {
    const id = positiveId(item.id);
    if (!id || (item.state && item.state !== 'live') || item.isArchived || item.isTrashed) continue;
    nodes.set(id, {
      id,
      title: String(item.title || ''),
      parentId: positiveId(item.parentId),
      collectionId: positiveId(item.collectionId),
      position: Number(item.position) || 0,
      updatedAt: String(item.updatedAt || item.contentUpdatedAt || ''),
      url: documentUrl(domain, id),
      children: [],
    });
  }
  if (!nodes.has(root.id)) nodes.set(root.id, { ...root, children: [] });

  const compare = (left: WikiTreeNode, right: WikiTreeNode) =>
    left.position - right.position ||
    left.title.localeCompare(right.title, 'ru', { sensitivity: 'base' });
  const roots: WikiTreeNode[] = [];
  for (const node of nodes.values()) {
    const parent = node.parentId ? nodes.get(node.parentId) : undefined;
    if (parent && parent.id !== node.id) parent.children.push(node);
    else roots.push(node);
  }
  const sortTree = (list: WikiTreeNode[]) => {
    list.sort(compare);
    for (const node of list) sortTree(node.children);
  };
  void roots;
  // Дерево раздела — только корневой документ и его потомки. В одной коллекции
  // Bitrix могут лежать оба корня (продуктовый и технический): без этого оба
  // дерева показывали весь набор статей, включая чужие разделы.
  const rootNode = nodes.get(root.id);
  if (!rootNode) return [{ ...root, children: [] }];
  sortTree([rootNode]);
  return [rootNode];
}

export function loadWikiDocument(
  memberId: string,
  kind: WikiKind,
  force = false,
): Promise<WikiDocument> {
  const id = DOCUMENT_IDS[kind];
  const key = `${memberId}:wiki:document:${id}`;
  const fetcher = () => fetchDocument(memberId, id);
  return force
    ? refreshServerCache(key, fetcher, WIKI_TTL_MS)
    : serverCache(key, fetcher, WIKI_TTL_MS);
}

export function loadWikiDocumentById(
  memberId: string,
  id: number,
  force = false,
): Promise<WikiDocument> {
  const key = `${memberId}:wiki:document:${id}`;
  const fetcher = () => fetchDocument(memberId, id);
  return force
    ? refreshServerCache(key, fetcher, WIKI_TTL_MS)
    : serverCache(key, fetcher, WIKI_TTL_MS);
}

export function loadWikiTree(
  memberId: string,
  kind: WikiKind,
  force = false,
): Promise<WikiTreeNode[]> {
  const id = DOCUMENT_IDS[kind];
  const key = `${memberId}:wiki:tree:${kind}:${id}`;
  const fetcher = () => fetchTree(memberId, kind);
  return force
    ? refreshServerCache(key, fetcher, WIKI_TTL_MS)
    : serverCache(key, fetcher, WIKI_TTL_MS);
}

export async function loadWikiDocuments(memberId: string, force = false) {
  const [product, technical, productTree, technicalTree] = await Promise.all([
    loadWikiDocument(memberId, 'product', force),
    loadWikiDocument(memberId, 'technical', force),
    loadWikiTree(memberId, 'product', force).then(
      (nodes) => ({ nodes }),
      (error) => {
        console.warn('[wiki] дерево продуктовой документации недоступно:', error);
        return { error };
      },
    ),
    loadWikiTree(memberId, 'technical', force).then(
      (nodes) => ({ nodes }),
      (error) => {
        console.warn('[wiki] дерево технической документации недоступно:', error);
        return { error };
      },
    ),
  ]);
  const trees: WikiTrees = {
    product: 'nodes' in productTree ? productTree.nodes : [{ ...product, children: [] }],
    technical: 'nodes' in technicalTree ? technicalTree.nodes : [{ ...technical, children: [] }],
  };
  return { product, technical, trees };
}

async function rootCollectionId(memberId: string, kind: WikiKind): Promise<number> {
  const root = await loadWikiDocument(memberId, kind, true);
  if (!root.collectionId) throw new Error('WIKI_COLLECTION_MISSING');
  return root.collectionId;
}

async function assertWikiDocument(memberId: string, id: number) {
  const document = await loadWikiDocumentById(memberId, id, true);
  const [product, technical] = await Promise.all([
    loadWikiDocument(memberId, 'product'),
    loadWikiDocument(memberId, 'technical'),
  ]);
  if (
    document.collectionId !== product.collectionId &&
    document.collectionId !== technical.collectionId
  )
    throw new Error('WIKI_DOCUMENT_OUT_OF_SCOPE');
  return document;
}

export async function createWikiDocument(
  memberId: string,
  userId: string,
  input: CreateWikiDocumentInput,
): Promise<WikiDocument> {
  const { title, markdown } = validateText(input.title, input.markdown);
  const collectionId = await rootCollectionId(memberId, input.kind);
  const parentId = positiveId(input.parentId);
  if (parentId) {
    const parent = await loadWikiDocumentById(memberId, parentId, true);
    if (parent.collectionId !== collectionId) throw new Error('WIKI_PARENT_COLLECTION_MISMATCH');
  }
  const domain = await documentDomain(memberId);
  const result = await bx24OAuth(
    memberId,
    'note.document.add',
    { fields: { collectionId, parentId, title, markdown } },
    { v3: true, json: true, asUser: userId, parallel: false },
  );
  const item = (result?.item || result) as WikiItem;
  const id = positiveId(item?.id);
  if (!id) throw new Error('WIKI_CREATE_FAILED');
  invalidateByPrefix(`${memberId}:wiki:`);

  // Запись уже выполнена: сбой повторного чтения не должен выглядеть как
  // ошибка создания, иначе повторный клик создаст вторую статью.
  let document: WikiDocument | null = null;
  try {
    document = await loadWikiDocumentById(memberId, id, true);
  } catch (error) {
    console.warn('[wiki] созданная статья недоступна для повторного чтения:', error);
  }
  if (document) {
    if (document.collectionId !== collectionId) throw new Error('WIKI_DOCUMENT_OUT_OF_SCOPE');
    return document;
  }
  return {
    id,
    title,
    markdown,
    parentId,
    collectionId,
    position: 0,
    headings: extractWikiHeadings(markdown),
    updatedAt: new Date().toISOString(),
    url: documentUrl(domain, id),
  };
}

export async function updateWikiDocument(
  memberId: string,
  userId: string,
  id: number,
  input: UpdateWikiDocumentInput,
): Promise<WikiDocument> {
  if (!positiveId(id)) throw new Error('WIKI_DOCUMENT_ID_INVALID');
  const { title, markdown } = validateText(input.title, input.markdown);
  const previous = await assertWikiDocument(memberId, id);
  await bx24OAuth(
    memberId,
    'note.document.update',
    { id, fields: { title, markdown }, overwrite: false },
    { v3: true, json: true, asUser: userId, parallel: false },
  );
  invalidateByPrefix(`${memberId}:wiki:`);

  // Мутация уже сохранена в Битриксе. Если чтение сразу после неё упало,
  // возвращаем локально известное состояние, а не провоцируем повторную запись.
  try {
    return await loadWikiDocumentById(memberId, id, true);
  } catch (error) {
    console.warn('[wiki] обновлённая статья недоступна для повторного чтения:', error);
    return {
      ...previous,
      title,
      markdown,
      headings: extractWikiHeadings(markdown),
      updatedAt: new Date().toISOString(),
    };
  }
}

export async function moveWikiDocument(
  memberId: string,
  userId: string,
  id: number,
  parentId: number | null,
): Promise<WikiDocument> {
  if (!positiveId(id)) throw new Error('WIKI_DOCUMENT_ID_INVALID');
  const nextParentId = parentId === null ? null : positiveId(parentId);
  if (parentId !== null && !nextParentId) throw new Error('WIKI_DOCUMENT_ID_INVALID');
  if (Object.values(DOCUMENT_IDS).includes(id)) throw new Error('WIKI_ROOT_MOVE_FORBIDDEN');

  const previous = await assertWikiDocument(memberId, id);
  if (!previous.collectionId) throw new Error('WIKI_COLLECTION_MISSING');
  if (nextParentId === previous.parentId) return previous;

  if (nextParentId) {
    const seen = new Set<number>();
    let cursor: number | null = nextParentId;
    while (cursor) {
      if (cursor === id) throw new Error('WIKI_MOVE_CYCLE');
      if (seen.has(cursor)) throw new Error('WIKI_MOVE_CYCLE');
      seen.add(cursor);
      const document = await loadWikiDocumentById(memberId, cursor, true);
      if (document.collectionId !== previous.collectionId)
        throw new Error('WIKI_PARENT_COLLECTION_MISMATCH');
      cursor = document.parentId;
    }
  }

  const result = await bx24OAuth(
    memberId,
    'note.document.move',
    {
      id,
      collectionId: previous.collectionId,
      ...(nextParentId ? { parentId: nextParentId } : {}),
    },
    { v3: true, json: true, asUser: userId, parallel: false },
  );
  invalidateByPrefix(`${memberId}:wiki:`);

  // Ответ move уже содержит документ. Если он неполный, пробуем перечитать его,
  // а при сетевом сбое возвращаем известное состояние: перемещение уже выполнено.
  try {
    const document = await mapDocument(memberId, (result?.item || result) as WikiItem, id);
    if (document.collectionId !== previous.collectionId)
      throw new Error('WIKI_DOCUMENT_OUT_OF_SCOPE');
    return document;
  } catch (error) {
    console.warn('[wiki] ответ move не содержит полный документ:', error);
  }
  try {
    return await loadWikiDocumentById(memberId, id, true);
  } catch (error) {
    console.warn('[wiki] перемещённая статья недоступна для повторного чтения:', error);
    return {
      ...previous,
      parentId: nextParentId,
      updatedAt: new Date().toISOString(),
    };
  }
}
