import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ findOne: vi.fn() }));

vi.mock('@/lib/mongo', () => ({
  getDb: vi.fn(async () => ({
    collection: () => ({ findOne: mocks.findOne }),
  })),
}));

vi.mock('@/lib/oauth-client', () => ({ bx24OAuth: vi.fn() }));

import { bx24OAuth } from '@/lib/oauth-client';
import {
  createWikiDocument,
  loadWikiDocument,
  loadWikiDocuments,
  loadWikiTree,
  updateWikiDocument,
} from './wiki';

const item = (id: number, overrides: Record<string, unknown> = {}) => ({
  id,
  title: `Документ ${id}`,
  markdown: `# Текст ${id}\n\n| A | B |\n| --- | --- |\n| 1 | 2 |`,
  collectionId: 42,
  parentId: id === 5 ? null : 5,
  position: id === 5 ? 1000 : id * 100,
  contentUpdatedAt: '2026-12-09T10:00:00+03:00',
  state: 'live',
  ...overrides,
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.findOne.mockResolvedValue({ domain: 'example.bitrix24.ru' });
});

describe('wiki documents', () => {
  it('reads the document through the REST 3.0 OAuth helper', async () => {
    vi.mocked(bx24OAuth).mockResolvedValue({ item: item(5) });

    const document = await loadWikiDocument('wiki-test-member', 'product');

    expect(bx24OAuth).toHaveBeenCalledWith(
      'wiki-test-member',
      'note.document.get',
      { id: 5 },
      { v3: true, json: true, parallel: true },
    );
    expect(document).toEqual({
      id: 5,
      title: 'Документ 5',
      parentId: null,
      collectionId: 42,
      position: 1000,
      markdown: '# Текст 5\n\n| A | B |\n| --- | --- |\n| 1 | 2 |',
      headings: [{ id: 'текст-5', text: 'Текст 5', level: 1, line: 1 }],
      updatedAt: '2026-12-09T10:00:00+03:00',
      url: 'https://example.bitrix24.ru/note/document/5/',
    });
  });

  it('builds a sorted article tree from note.document.list', async () => {
    vi.mocked(bx24OAuth).mockImplementation(async (_member, method, params) => {
      if (method === 'note.document.get')
        return { item: item(Number((params as Record<string, number>).id)) };
      if (method === 'note.document.list')
        return {
          items: [
            item(8, { parentId: 6, position: 2000 }),
            item(6, { parentId: 5, position: 1100 }),
            item(5, { parentId: null, position: 1000 }),
            item(7, { parentId: 5, position: 1200 }),
          ],
          nextCursor: null,
        };
      return {};
    });

    const result = await loadWikiDocuments('wiki-tree-member');

    expect(result.trees.product.map((node) => node.id)).toEqual([5]);
    expect(result.trees.product[0].children.map((node) => node.id)).toEqual([6, 7]);
    expect(result.trees.product[0].children[0].children.map((node) => node.id)).toEqual([8]);
  });

  it('keeps root documents available when the tree request fails', async () => {
    vi.mocked(bx24OAuth).mockImplementation(async (_member, method, params) => {
      if (method === 'note.document.get')
        return { item: item(Number((params as Record<string, number>).id)) };
      if (method === 'note.document.list') throw new Error('BITRIX24_HTTP_503');
      return {};
    });

    const result = await loadWikiDocuments('wiki-tree-fallback-member', true);

    expect(result.trees.product.map((node) => node.id)).toEqual([5]);
    expect(result.trees.technical.map((node) => node.id)).toEqual([7]);
  });

  it('stops pagination when Bitrix repeats the same cursor', async () => {
    vi.mocked(bx24OAuth).mockImplementation(async (_member, method, params) => {
      if (method === 'note.document.get')
        return { item: item(Number((params as Record<string, number>).id)) };
      if (method === 'note.document.list') return { items: [], nextCursor: { after: 'same' } };
      return {};
    });

    await expect(loadWikiTree('wiki-tree-loop-member', 'product', true)).rejects.toThrow(
      'WIKI_PAGINATION_LOOP',
    );
  });

  it('rejects archived documents and empty responses', async () => {
    vi.mocked(bx24OAuth).mockResolvedValue({
      item: item(7, { state: 'archived' }),
    });
    await expect(loadWikiDocument('wiki-test-archived', 'technical')).rejects.toThrow(
      'WIKI_DOCUMENT_UNAVAILABLE',
    );

    vi.mocked(bx24OAuth).mockResolvedValue({});
    await expect(loadWikiDocument('wiki-test-empty', 'technical')).rejects.toThrow(
      'WIKI_DOCUMENT_EMPTY',
    );
  });
});

describe('wiki writes', () => {
  it('creates a nested document with the user token and refreshes it', async () => {
    vi.mocked(bx24OAuth).mockImplementation(async (_member, method, params) => {
      if (method === 'note.document.get')
        return { item: item(Number((params as Record<string, number>).id)) };
      if (method === 'note.document.add') return { item: item(9, { parentId: 5 }) };
      return {};
    });

    const document = await createWikiDocument('wiki-create-member', '17', {
      kind: 'product',
      parentId: 5,
      title: 'Новая статья',
      markdown: '# Новая статья\n\nТекст',
    });

    expect(bx24OAuth).toHaveBeenCalledWith(
      'wiki-create-member',
      'note.document.add',
      {
        fields: {
          collectionId: 42,
          parentId: 5,
          title: 'Новая статья',
          markdown: '# Новая статья\n\nТекст',
        },
      },
      { v3: true, json: true, asUser: '17', parallel: false },
    );
    expect(document.id).toBe(9);
  });

  it('does not report a created document as failed when the follow-up read fails', async () => {
    vi.mocked(bx24OAuth).mockImplementation(async (_member, method, params) => {
      if (method === 'note.document.get') {
        const id = Number((params as Record<string, number>).id);
        if (id === 9) throw new Error('BITRIX24_HTTP_503');
        return { item: item(id) };
      }
      if (method === 'note.document.add') return { item: item(9) };
      return {};
    });

    const document = await createWikiDocument('wiki-create-read-failure-member', '17', {
      kind: 'product',
      parentId: null,
      title: 'Новая статья',
      markdown: '# Новая статья\n\nТекст',
    });

    expect(document).toMatchObject({
      id: 9,
      title: 'Новая статья',
      markdown: '# Новая статья\n\nТекст',
      collectionId: 42,
      url: 'https://example.bitrix24.ru/note/document/9/',
    });
    expect(bx24OAuth).toHaveBeenCalledTimes(3);
  });

  it('updates title and Markdown without overwriting collaborative changes', async () => {
    vi.mocked(bx24OAuth).mockImplementation(async (_member, method, params) => {
      if (method === 'note.document.update') return { item: item(5, { title: 'Обновлено' }) };
      if (method === 'note.document.get')
        return {
          item: item(Number((params as Record<string, number>).id), { title: 'Обновлено' }),
        };
      return {};
    });

    const document = await updateWikiDocument('wiki-update-member', '17', 5, {
      title: 'Обновлено',
      markdown: '# Обновлено',
    });

    expect(bx24OAuth).toHaveBeenCalledWith(
      'wiki-update-member',
      'note.document.update',
      { id: 5, fields: { title: 'Обновлено', markdown: '# Обновлено' }, overwrite: false },
      { v3: true, json: true, asUser: '17', parallel: false },
    );
    expect(document.title).toBe('Обновлено');
  });

  it('keeps the saved state when the follow-up read fails', async () => {
    let updated = false;
    vi.mocked(bx24OAuth).mockImplementation(async (_member, method, params) => {
      if (method === 'note.document.update') {
        updated = true;
        return { item: item(5) };
      }
      if (method === 'note.document.get') {
        if (updated) throw new Error('BITRIX24_HTTP_503');
        return { item: item(Number((params as Record<string, number>).id)) };
      }
      return {};
    });

    const document = await updateWikiDocument('wiki-update-read-failure-member', '17', 5, {
      title: 'Обновлено',
      markdown: '# Обновлено',
    });

    expect(document).toMatchObject({ id: 5, title: 'Обновлено', markdown: '# Обновлено' });
    expect(document.headings).toEqual([{ id: 'обновлено', text: 'Обновлено', level: 1, line: 1 }]);
  });

  it('rejects updates to documents outside the configured wiki collections', async () => {
    vi.mocked(bx24OAuth).mockImplementation(async (_member, method, params) => {
      if (method === 'note.document.get') {
        const id = Number((params as Record<string, number>).id);
        return { item: item(id, id === 99 ? { collectionId: 99 } : {}) };
      }
      return {};
    });

    await expect(
      updateWikiDocument('wiki-update-scope-member', '17', 99, {
        title: 'Чужая статья',
        markdown: 'Текст',
      }),
    ).rejects.toThrow('WIKI_DOCUMENT_OUT_OF_SCOPE');
    expect(bx24OAuth).not.toHaveBeenCalledWith(
      'wiki-update-scope-member',
      'note.document.update',
      expect.anything(),
      expect.anything(),
    );
  });

  it('validates title and Markdown size before calling Bitrix', async () => {
    await expect(
      createWikiDocument('wiki-invalid-member', '17', {
        kind: 'product',
        title: '',
        markdown: 'текст',
      }),
    ).rejects.toThrow('WIKI_TITLE_INVALID');
    await expect(
      updateWikiDocument('wiki-invalid-member', '17', 5, {
        title: 'Ок',
        markdown: 'x'.repeat(1_048_577),
      }),
    ).rejects.toThrow('WIKI_MARKDOWN_INVALID');
    expect(bx24OAuth).not.toHaveBeenCalled();
  });
});
