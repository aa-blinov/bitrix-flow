import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getDb: vi.fn(),
  createWikiDocument: vi.fn(),
  updateWikiDocument: vi.fn(),
  moveWikiDocument: vi.fn(),
  loadWikiDocument: vi.fn(),
  loadWikiDocumentById: vi.fn(),
}));

vi.mock('./mongo', () => ({ getDb: mocks.getDb }));
vi.mock('./wiki', () => ({
  createWikiDocument: mocks.createWikiDocument,
  updateWikiDocument: mocks.updateWikiDocument,
  moveWikiDocument: mocks.moveWikiDocument,
  loadWikiDocument: mocks.loadWikiDocument,
  loadWikiDocumentById: mocks.loadWikiDocumentById,
}));

import {
  fetchOutlineDocuments,
  isOutlineSyncConfigured,
  orderParentsFirst,
  readOutlineSyncConfig,
  syncOutlineWiki,
  type OutlineSyncConfig,
} from './outline-wiki-sync';

const ROOT = {
  id: 5,
  title: 'Root',
  parentId: null,
  collectionId: 42,
  position: 0,
  markdown: '# Root',
  headings: [],
  updatedAt: '',
  url: 'https://example.bitrix24.ru/note/document/5/',
};

const config: OutlineSyncConfig = {
  apiUrl: 'https://outline.example/api',
  token: 'token',
  docIds: ['child', 'parent'],
  collectionIds: [],
  parentId: null,
  kind: 'technical',
  intervalMin: 0,
};

function outlineFetch(data: Record<string, unknown>) {
  return vi.fn(async (_url: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body || '{}')) as { id?: string; collectionId?: string };
    const payload = data[body.id || body.collectionId || ''];
    return new Response(JSON.stringify({ ok: true, data: payload }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as unknown as typeof fetch;
}

function memoryLinks() {
  const rows: Array<Record<string, any>> = [];
  return {
    rows,
    collection: {
      find: () => ({ toArray: async () => rows.map((row) => ({ ...row })) }),
      updateOne: async (filter: Record<string, any>, update: { $set: Record<string, any> }) => {
        const index = rows.findIndex((row) => row.outline_id === filter.outline_id);
        if (index >= 0) rows[index] = { ...rows[index], ...update.$set };
        else rows.push({ ...update.$set });
      },
      deleteOne: async (filter: Record<string, any>) => {
        const index = rows.findIndex((row) => row.outline_id === filter.outline_id);
        if (index >= 0) rows.splice(index, 1);
      },
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.loadWikiDocument.mockImplementation(async (_member: string, kind: string) => ({
    ...ROOT,
    id: kind === 'product' ? 5 : 7,
  }));
  mocks.loadWikiDocumentById.mockImplementation(async (_member: string, id: number) => ({
    ...ROOT,
    id,
  }));
});

describe('outline wiki sync config', () => {
  it('reads sources and defaults', () => {
    expect(readOutlineSyncConfig({ OUTLINE_API_TOKEN: 'secret' })).toMatchObject({
      apiUrl: 'https://outline.eora.ru/api',
      docIds: [],
      collectionIds: [],
      parentId: null,
      kind: 'technical',
      intervalMin: 0,
    });
    expect(isOutlineSyncConfigured({ OUTLINE_API_TOKEN: 'secret' })).toBe(false);
    const parsed = readOutlineSyncConfig({
      OUTLINE_API_URL: 'https://outline.example/api/',
      OUTLINE_API_TOKEN: 'secret',
      OUTLINE_WIKI_SYNC_DOC_IDS: ' a, b a ',
      OUTLINE_WIKI_SYNC_COLLECTION_IDS: 'col',
      OUTLINE_WIKI_SYNC_PARENT_ID: '7',
      OUTLINE_WIKI_SYNC_KIND: 'product',
      OUTLINE_WIKI_SYNC_INTERVAL_MIN: '99999',
    });
    expect(parsed).toEqual({
      apiUrl: 'https://outline.example/api',
      token: 'secret',
      docIds: ['a', 'b'],
      collectionIds: ['col'],
      parentId: 7,
      kind: 'product',
      intervalMin: 1440,
    });
    expect(
      isOutlineSyncConfigured({ OUTLINE_API_TOKEN: 'secret', OUTLINE_WIKI_SYNC_DOC_IDS: 'a' }),
    ).toBe(true);
  });
});

describe('outline document loading', () => {
  it('keeps live docs, skips archived, and puts parents before children', async () => {
    const docs = await fetchOutlineDocuments(
      config,
      outlineFetch({
        parent: {
          id: 'parent',
          title: 'Parent',
          text: '# Parent',
          parentDocumentId: null,
          updatedAt: '2026-12-18T10:00:00Z',
        },
        child: {
          id: 'child',
          title: 'Child',
          text: '# Child',
          parentDocumentId: 'parent',
          updatedAt: '2026-12-18T11:00:00Z',
        },
      }),
    );
    expect(docs.map((doc) => doc.id)).toEqual(['parent', 'child']);
    expect(docs[1].parentId).toBe('parent');

    const archived = await fetchOutlineDocuments(
      { ...config, docIds: ['gone'] },
      outlineFetch({
        gone: { id: 'gone', title: 'Gone', text: 'x', archivedAt: '2026-12-18T10:00:00Z' },
      }),
    );
    expect(archived).toEqual([]);
  });

  it('orders explicit children after parents regardless of env order', () => {
    const ordered = orderParentsFirst([
      { id: 'child', title: 'Child', markdown: 'c', parentId: 'parent', updatedAt: '', order: 0 },
      { id: 'parent', title: 'Parent', markdown: 'p', parentId: null, updatedAt: '', order: 1 },
    ]);
    expect(ordered.map((doc) => doc.id)).toEqual(['parent', 'child']);
  });

  it('reads collection documents with pagination', async () => {
    const calls: string[] = [];
    const fetchImpl = vi.fn(async (url: string) => {
      calls.push(url);
      const body = url.endsWith('collections.documents')
        ? {
            ok: true,
            data: [
              { id: 'b', title: 'B', children: [{ id: 'c', title: 'C' }] },
              { id: 'a', title: 'A' },
            ],
          }
        : {
            ok: true,
            data: [
              { id: 'a', title: 'A', text: '# A', parentDocumentId: null },
              { id: 'b', title: 'B', text: '# B', parentDocumentId: null },
              { id: 'c', title: 'C', text: '# C', parentDocumentId: 'b' },
            ],
            pagination: { total: 3 },
          };
      return new Response(JSON.stringify(body), { status: 200 });
    }) as unknown as typeof fetch;
    const docs = await fetchOutlineDocuments(
      { ...config, docIds: [], collectionIds: ['col'] },
      fetchImpl,
    );
    expect(docs.map((doc) => doc.id)).toEqual(['b', 'c', 'a']);
    expect(calls[0]).toContain('collections.documents');
  });
});

describe('outline wiki sync', () => {
  it('creates missing docs, updates changed ones, moves moved ones and skips unchanged', async () => {
    const links = memoryLinks();
    mocks.getDb.mockResolvedValue({
      collection: () => links.collection,
    });
    mocks.createWikiDocument.mockImplementation(async (_member, _user, input) => ({
      ...ROOT,
      id: 100 + input.title.length,
      ...input,
    }));
    mocks.updateWikiDocument.mockResolvedValue({ ...ROOT, id: 77 });
    mocks.moveWikiDocument.mockResolvedValue({ ...ROOT, id: 77 });
    links.rows.push({
      member_id: 'member',
      outline_id: 'same',
      bitrix_id: 88,
      outline_parent_id: null,
      bitrix_parent_id: 7,
      title: 'Same',
      hash: '',
      outline_updated_at: '',
      synced_at: new Date(),
    });
    links.rows.push({
      member_id: 'member',
      outline_id: 'moved',
      bitrix_id: 77,
      outline_parent_id: null,
      bitrix_parent_id: 7,
      title: 'Moved',
      hash: '',
      outline_updated_at: '',
      synced_at: new Date(),
    });
    mocks.loadWikiDocumentById.mockImplementation(async (_member, id) => {
      if (id === 88) return { ...ROOT, id: 88, title: 'Same', markdown: '# Same', parentId: 7 };
      return { ...ROOT, id: 77, title: 'Old moved', markdown: '# Moved', parentId: 7 };
    });
    const fetchImpl = outlineFetch({
      same: { id: 'same', title: 'Same', text: '# Same', parentDocumentId: null },
      moved: { id: 'moved', title: 'New moved', text: '# Moved', parentDocumentId: null },
      fresh: { id: 'fresh', title: 'Fresh', text: '# Fresh', parentDocumentId: 'same' },
    });
    const result = await syncOutlineWiki('member', {
      config: { ...config, docIds: ['same', 'moved', 'fresh'] },
      fetchImpl,
    });
    expect(result).toMatchObject({
      total: 3,
      created: 1,
      updated: 1,
      moved: 0,
      skipped: 1,
      failed: 0,
      kind: 'technical',
      parentId: 7,
    });
    expect(mocks.createWikiDocument).toHaveBeenCalledWith('member', '', {
      kind: 'technical',
      parentId: 88,
      title: 'Fresh',
      markdown: '# Fresh',
    });
    expect(mocks.updateWikiDocument).toHaveBeenCalledWith('member', '', 77, {
      title: 'New moved',
      markdown: '# Moved',
    });
    expect(links.rows.find((row) => row.outline_id === 'fresh')).toMatchObject({
      bitrix_id: 105,
      bitrix_parent_id: 88,
    });
  });

  it('rejects sync without configured sources', async () => {
    await expect(
      syncOutlineWiki('member', {
        config: { ...config, docIds: [], collectionIds: [] },
      }),
    ).rejects.toThrow('OUTLINE_SYNC_NOT_CONFIGURED');
  });
});
