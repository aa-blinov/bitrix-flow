import { createHash } from 'node:crypto';
import { Agent, request as httpsRequest } from 'node:https';
import { gunzipSync } from 'node:zlib';
import { getDb } from './mongo';
import { getProtectedMemberId } from './portal';
import {
  createWikiDocument,
  loadWikiDocument,
  loadWikiDocumentById,
  moveWikiDocument,
  updateWikiDocument,
} from './wiki';
import type { WikiKind } from './wiki-types';

export type OutlineSyncConfig = {
  apiUrl: string;
  token: string;
  docIds: string[];
  collectionIds: string[];
  parentId: number | null;
  kind: WikiKind;
  intervalMin: number;
};

export type OutlineSyncDoc = {
  id: string;
  title: string;
  markdown: string;
  parentId: string | null;
  updatedAt: string;
  order: number;
};

export type OutlineSyncSummary = {
  configured: true;
  total: number;
  created: number;
  updated: number;
  moved: number;
  skipped: number;
  failed: number;
  parentId: number;
  kind: WikiKind;
  errors: Array<{ outlineId: string; title: string; error: string }>;
  syncedAt: string;
};

type OutlineRecord = {
  id?: string;
  title?: string;
  text?: string;
  parentDocumentId?: string | null;
  collectionId?: string | null;
  updatedAt?: string;
  publishedAt?: string;
  archivedAt?: string | null;
  deletedAt?: string | null;
};

type OutlineTreeItem = { id?: string; children?: OutlineTreeItem[] };

type OutlineFetch = typeof fetch;

const DEFAULT_API_URL = 'https://outline.eora.ru/api';
const FETCH_TIMEOUT_MS = 30_000;
const PAGE_LIMIT = 100;
const MAX_COLLECTION_DOCS = 1000;

// Node fetch в контейнере иногда зависает на больших ответах Outline; явный
// IPv4 + gzip делает обмен предсказуемым. Таймаут общий на запрос, как у fetch.
const outlineHttpFetch: OutlineFetch = (input, init) =>
  new Promise((resolve, reject) => {
    const url = new URL(typeof input === 'string' ? input : input.toString());
    const body = typeof init?.body === 'string' ? init.body : '';
    const headers: Record<string, string> = {};
    for (const [key, value] of new Headers(init?.headers).entries()) headers[key] = value;
    headers['Content-Length'] = String(Buffer.byteLength(body));
    const req = httpsRequest(
      url,
      {
        method: init?.method || 'POST',
        agent: new Agent({ family: 4, keepAlive: false }),
        headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
        res.on('end', () => {
          try {
            const raw = Buffer.concat(chunks);
            const decoded =
              res.headers['content-encoding'] === 'gzip'
                ? gunzipSync(raw).toString('utf8')
                : raw.toString('utf8');
            const response = new Response(decoded, {
              status: res.statusCode || 0,
              headers: { 'Content-Type': 'application/json' },
            });
            resolve(response);
          } catch (error) {
            reject(error);
          }
        });
        res.on('error', reject);
      },
    );
    const timer = setTimeout(() => {
      req.destroy(Object.assign(new Error('OUTLINE_TIMEOUT'), { name: 'TimeoutError' }));
    }, FETCH_TIMEOUT_MS);
    req.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    req.on('close', () => clearTimeout(timer));
    init?.signal?.addEventListener('abort', () => req.destroy(init.signal?.reason), { once: true });
    req.end(body);
  });

const splitIds = (value: string | undefined) => [
  ...new Set(
    String(value || '')
      .split(/[\s,]+/)
      .map((item) => item.trim())
      .filter((item) => /^[A-Za-z0-9_-]{1,128}$/.test(item)),
  ),
];

export function readOutlineSyncConfig(
  env: Record<string, string | undefined> = process.env,
): OutlineSyncConfig | null {
  const token = String(env.OUTLINE_API_TOKEN || '').trim();
  if (!token) return null;
  const rawParent = Number(env.OUTLINE_WIKI_SYNC_PARENT_ID || '');
  const parentId = Number.isInteger(rawParent) && rawParent > 0 ? rawParent : null;
  const rawInterval = Number(env.OUTLINE_WIKI_SYNC_INTERVAL_MIN || '');
  const intervalMin =
    Number.isFinite(rawInterval) && rawInterval > 0
      ? Math.min(24 * 60, Math.floor(rawInterval))
      : 0;
  const kind = env.OUTLINE_WIKI_SYNC_KIND === 'product' ? 'product' : 'technical';
  const apiUrl = String(env.OUTLINE_API_URL || DEFAULT_API_URL).replace(/\/+$/, '');
  return {
    apiUrl,
    token,
    docIds: splitIds(env.OUTLINE_WIKI_SYNC_DOC_IDS),
    collectionIds: splitIds(env.OUTLINE_WIKI_SYNC_COLLECTION_IDS),
    parentId,
    kind,
    intervalMin,
  };
}

export function isOutlineSyncConfigured(
  env: Record<string, string | undefined> = process.env,
): boolean {
  const config = readOutlineSyncConfig(env);
  return Boolean(config && (config.docIds.length || config.collectionIds.length));
}

export function outlineSyncPublicConfig(env: Record<string, string | undefined> = process.env) {
  const config = readOutlineSyncConfig(env);
  return {
    configured: Boolean(config && (config.docIds.length || config.collectionIds.length)),
    hasToken: Boolean(config),
    docCount: config?.docIds.length || 0,
    collectionCount: config?.collectionIds.length || 0,
    parentId: config?.parentId ?? null,
    kind: config?.kind || 'technical',
    intervalMin: config?.intervalMin || 0,
  };
}

export function outlineDocHash(title: string, markdown: string) {
  return createHash('sha256').update(`${title}\n${markdown}`).digest('hex');
}

async function outlineRequestBody<T>(
  config: OutlineSyncConfig,
  method: string,
  payload: Record<string, unknown>,
  fetchImpl: OutlineFetch,
): Promise<T> {
  const response = await fetchImpl(`${config.apiUrl}/${method}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${config.token}`,
      'Content-Type': 'application/json',
      // Сжатый ответ проходит через сеть контейнера без зависания на больших статьях.
      'Accept-Encoding': 'gzip',
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`OUTLINE_HTTP_${response.status}`);
  const body = (await response.json()) as { ok?: boolean; error?: string };
  if (body.ok === false) throw new Error(body.error || 'OUTLINE_API_ERROR');
  return body as T;
}

async function outlineRequest<T>(
  config: OutlineSyncConfig,
  method: string,
  payload: Record<string, unknown>,
  fetchImpl: OutlineFetch,
): Promise<T> {
  const body = await outlineRequestBody<{ data?: T }>(config, method, payload, fetchImpl);
  if (!body.data) throw new Error('OUTLINE_BAD_RESPONSE');
  return body.data;
}

function normalizeRef(doc: OutlineRecord | null | undefined) {
  if (!doc || !doc.id || !doc.title || typeof doc.text !== 'string') return null;
  if (doc.archivedAt || doc.deletedAt) return null;
  return {
    id: String(doc.id),
    title: String(doc.title).trim(),
    markdown: doc.text,
    parentId: doc.parentDocumentId ? String(doc.parentDocumentId) : null,
    updatedAt: String(doc.updatedAt || ''),
  };
}

function flattenTree(items: OutlineTreeItem[] | undefined): string[] {
  const ids: string[] = [];
  const visit = (nodes: OutlineTreeItem[] | undefined) => {
    for (const node of nodes || []) {
      if (node?.id) ids.push(String(node.id));
      visit(node?.children);
    }
  };
  visit(items);
  return ids;
}

/**
 * Собирает документы Outline в порядке родитель → ребёнок. Текст берём из
 * documents.info/documents.list, порядок — из дерева коллекции.
 */
export async function fetchOutlineDocuments(
  config: OutlineSyncConfig,
  fetchImpl: OutlineFetch = outlineHttpFetch,
): Promise<OutlineSyncDoc[]> {
  const docs = new Map<string, OutlineSyncDoc>();
  let order = 0;

  for (const id of config.docIds) {
    const data = await outlineRequest<OutlineRecord | { document?: OutlineRecord }>(
      config,
      'documents.info',
      { id },
      fetchImpl,
    );
    const record = 'document' in data ? data.document : (data as OutlineRecord);
    const doc = normalizeRef(record);
    if (doc && !docs.has(doc.id)) docs.set(doc.id, { ...doc, order: order++ });
  }

  for (const collectionId of config.collectionIds) {
    let treeOrder: string[] = [];
    try {
      const tree = await outlineRequest<OutlineTreeItem[]>(
        config,
        'collections.documents',
        { id: collectionId },
        fetchImpl,
      );
      treeOrder = flattenTree(Array.isArray(tree) ? tree : []);
    } catch {
      treeOrder = [];
    }
    const orderIndex = new Map(treeOrder.map((id, index) => [id, index]));
    let offset = 0;
    let fetched = 0;
    for (;;) {
      const data = await outlineRequestBody<{
        data?: OutlineRecord[];
        pagination?: { total?: number };
      }>(config, 'documents.list', { collectionId, limit: PAGE_LIMIT, offset }, fetchImpl);
      const page = Array.isArray(data.data) ? data.data : [];
      for (const record of page) {
        const doc = normalizeRef(record);
        if (!doc || docs.has(doc.id)) continue;
        docs.set(doc.id, {
          ...doc,
          order: orderIndex.get(doc.id) ?? 100_000 + order++,
        });
      }
      fetched += page.length;
      const total = Number(data.pagination?.total) || 0;
      if (page.length < PAGE_LIMIT || fetched >= total || fetched >= MAX_COLLECTION_DOCS) break;
      offset += page.length;
    }
  }

  const selected = [...docs.values()].sort((left, right) => left.order - right.order);
  return orderParentsFirst(selected);
}

/** Родитель в Bitrix создаётся раньше ребёнка, иначе некуда привязывать. */
export function orderParentsFirst(docs: OutlineSyncDoc[]): OutlineSyncDoc[] {
  const byId = new Map(docs.map((doc) => [doc.id, doc]));
  const visited = new Set<string>();
  const visiting = new Set<string>();
  const ordered: OutlineSyncDoc[] = [];
  const visit = (doc: OutlineSyncDoc) => {
    if (visited.has(doc.id) || visiting.has(doc.id)) return;
    visiting.add(doc.id);
    const parent = doc.parentId && byId.has(doc.parentId) ? byId.get(doc.parentId) : null;
    if (parent) visit(parent);
    visiting.delete(doc.id);
    visited.add(doc.id);
    ordered.push(doc);
  };
  for (const doc of docs) visit(doc);
  return ordered;
}

/**
 * Односторонняя синхронизация Outline → база знаний Bitrix24. Сопоставление
 * Outline id ↔ Bitrix id хранится в `wiki_outline_links`; документация Outline
 * считается источником правды, а статьи в Bitrix обновляются только через
 * `note.document.add/update/move`. Удалённые в Outline статьи не удаляются в
 * Bitrix автоматически: лучше оставить след, чем снести статью по ошибке API.
 */
export async function syncOutlineWiki(
  memberId: string,
  options: { config?: OutlineSyncConfig | null; fetchImpl?: OutlineFetch } = {},
): Promise<OutlineSyncSummary> {
  const config = options.config === undefined ? readOutlineSyncConfig() : options.config;
  if (!config || (!config.docIds.length && !config.collectionIds.length)) {
    throw new Error('OUTLINE_SYNC_NOT_CONFIGURED');
  }
  const fetchImpl = options.fetchImpl ?? outlineHttpFetch;
  const docs = await fetchOutlineDocuments(config, fetchImpl);
  if (!docs.length) throw new Error('OUTLINE_SYNC_EMPTY');

  // Корневой документ нужен, чтобы проверить коллекцию и понять раздел.
  const productRoot = await loadWikiDocument(memberId, 'product', true);
  const technicalRoot = await loadWikiDocument(memberId, 'technical', true);
  let kind: WikiKind = config.kind;
  let defaultParentId: number;
  if (config.parentId) {
    const parent = await loadWikiDocumentById(memberId, config.parentId, true);
    if (parent.collectionId === technicalRoot.collectionId) kind = 'technical';
    else if (parent.collectionId === productRoot.collectionId) kind = 'product';
    else throw new Error('WIKI_PARENT_COLLECTION_MISMATCH');
    defaultParentId = parent.id;
  } else {
    defaultParentId = kind === 'product' ? productRoot.id : technicalRoot.id;
    const root = kind === 'product' ? productRoot : technicalRoot;
    if (!root.collectionId) throw new Error('WIKI_COLLECTION_MISSING');
  }

  type LinkRow = {
    member_id: string;
    outline_id: string;
    bitrix_id: number;
    outline_parent_id: string | null;
    bitrix_parent_id: number | null;
    title: string;
    hash: string;
    outline_updated_at: string;
    synced_at: Date;
  };
  const db = await getDb();
  const linksCollection = db.collection<LinkRow>('wiki_outline_links');
  const existingRows = await linksCollection.find({ member_id: memberId }).toArray();
  const links = new Map<string, LinkRow>(existingRows.map((row) => [row.outline_id, row]));
  const selectedIds = new Set(docs.map((doc) => doc.id));
  const failedParents = new Set<string>();
  const errors: OutlineSyncSummary['errors'] = [];
  let created = 0;
  let updated = 0;
  let moved = 0;
  let skipped = 0;

  const fail = (doc: OutlineSyncDoc, error: unknown) => {
    failedParents.add(doc.id);
    errors.push({
      outlineId: doc.id,
      title: doc.title,
      error: error instanceof Error ? error.message : String(error),
    });
  };
  const saveLink = async (
    doc: OutlineSyncDoc,
    bitrixId: number,
    bitrixParentId: number | null,
    bitrixTitle = doc.title,
  ) => {
    const row: LinkRow = {
      member_id: memberId,
      outline_id: doc.id,
      bitrix_id: bitrixId,
      outline_parent_id: doc.parentId,
      bitrix_parent_id: bitrixParentId,
      title: bitrixTitle,
      hash: outlineDocHash(bitrixTitle, doc.markdown),
      outline_updated_at: doc.updatedAt,
      synced_at: new Date(),
    };
    await linksCollection.updateOne(
      { member_id: memberId, outline_id: doc.id },
      { $set: row },
      { upsert: true },
    );
    links.set(doc.id, row);
  };

  for (const doc of docs) {
    const parentOutlineId = doc.parentId && selectedIds.has(doc.parentId) ? doc.parentId : null;
    if (parentOutlineId && failedParents.has(parentOutlineId)) {
      fail(doc, new Error('PARENT_SYNC_FAILED'));
      continue;
    }
    const parentLink = parentOutlineId ? links.get(parentOutlineId) : null;
    const targetParentId = parentLink?.bitrix_id ?? defaultParentId;
    const link = links.get(doc.id);
    try {
      if (link) {
        let current = null;
        try {
          current = await loadWikiDocumentById(memberId, link.bitrix_id, true);
        } catch (error) {
          const code = error instanceof Error ? error.message : '';
          if (
            code !== 'WIKI_DOCUMENT_UNAVAILABLE' &&
            code !== 'WIKI_DOCUMENT_EMPTY' &&
            code !== 'WIKI_DOCUMENT_ID_MISMATCH'
          )
            throw error;
          await linksCollection.deleteOne({ member_id: memberId, outline_id: doc.id });
          links.delete(doc.id);
        }
        if (current) {
          const changed = current.title !== doc.title || current.markdown !== doc.markdown;
          const parentChanged = (current.parentId ?? null) !== targetParentId;
          if (changed) {
            await updateWikiDocument(memberId, '', current.id, {
              title: doc.title,
              markdown: doc.markdown,
            });
            updated += 1;
          }
          if (parentChanged) {
            await moveWikiDocument(memberId, '', current.id, targetParentId);
            moved += 1;
          }
          if (!changed && !parentChanged) skipped += 1;
          await saveLink(doc, current.id, targetParentId);
          continue;
        }
      }

      const createdDoc = await createWikiDocument(memberId, '', {
        kind,
        parentId: targetParentId,
        title: doc.title,
        markdown: doc.markdown,
      });
      created += 1;
      await saveLink(doc, createdDoc.id, targetParentId, createdDoc.title);
    } catch (error) {
      fail(doc, error);
    }
  }

  if (errors.length) {
    console.warn('[outline-wiki] синхронизация завершилась с ошибками:', errors);
  }
  return {
    configured: true,
    total: docs.length,
    created,
    updated,
    moved,
    skipped,
    failed: errors.length,
    parentId: defaultParentId,
    kind,
    errors,
    syncedAt: new Date().toISOString(),
  };
}

type SchedulerState = {
  timer: NodeJS.Timeout | null;
  interval: NodeJS.Timeout | null;
  inFlight: boolean;
  lastRunAt: number | null;
  lastResult: OutlineSyncSummary | null;
  lastError: string;
};
declare global {
  // eslint-disable-next-line no-var
  var __outlineWikiSync: SchedulerState | undefined;
}

function schedulerState(): SchedulerState {
  if (!globalThis.__outlineWikiSync) {
    globalThis.__outlineWikiSync = {
      timer: null,
      interval: null,
      inFlight: false,
      lastRunAt: null,
      lastResult: null,
      lastError: '',
    };
  }
  return globalThis.__outlineWikiSync;
}

async function runScheduledSync() {
  const state = schedulerState();
  if (state.inFlight) return;
  const config = readOutlineSyncConfig();
  if (!config || (!config.docIds.length && !config.collectionIds.length)) return;
  const memberId = await getProtectedMemberId();
  if (!memberId) return;
  state.inFlight = true;
  try {
    const result = await syncOutlineWiki(memberId, { config });
    state.lastRunAt = Date.now();
    state.lastResult = result;
    state.lastError = '';
    console.log(
      `[outline-wiki] создано ${result.created}, обновлено ${result.updated}, перемещено ${result.moved}, без изменений ${result.skipped}, ошибок ${result.failed}`,
    );
  } catch (error) {
    state.lastRunAt = Date.now();
    state.lastError = error instanceof Error ? error.message : String(error);
    // У DOMException TimeoutError в перечислимых свойствах 25 кодов DOM-ошибок:
    // печать объекта целиком заливала лог страницами шума вместо одной причины.
    const reason =
      error instanceof Error ? `${error.name}: ${error.message || 'timeout'}` : String(error);
    console.error(`[outline-wiki] синхронизация не удалась: ${reason}`);
  } finally {
    state.inFlight = false;
  }
}

export function getOutlineSyncSchedulerStatus() {
  const state = schedulerState();
  const config = readOutlineSyncConfig();
  return {
    configured: Boolean(config && (config.docIds.length || config.collectionIds.length)),
    running: Boolean(state.interval),
    intervalMin: config?.intervalMin || 0,
    inFlight: state.inFlight,
    lastRunAt: state.lastRunAt,
    lastError: state.lastError,
    lastResult: state.lastResult,
  };
}

export function startOutlineWikiSyncScheduler(): void {
  if (process.env.MOCK_B24 === '1') return;
  const config = readOutlineSyncConfig();
  if (!config || !config.intervalMin || (!config.docIds.length && !config.collectionIds.length))
    return;
  const state = schedulerState();
  if (state.interval) return;
  const intervalMs = config.intervalMin * 60_000;
  const run = () =>
    void runScheduledSync().catch((error) => console.error('[outline-wiki]', error));
  state.timer = setTimeout(run, 20_000);
  state.interval = setInterval(run, intervalMs);
  if (typeof state.timer.unref === 'function') state.timer.unref();
  if (typeof state.interval.unref === 'function') state.interval.unref();
  console.log(`[outline-wiki] автосинк запущен, интервал ${config.intervalMin} мин`);
}
