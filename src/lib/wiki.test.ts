import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ findOne: vi.fn() }));

vi.mock('@/lib/mongo', () => ({
  getDb: vi.fn(async () => ({
    collection: () => ({ findOne: mocks.findOne }),
  })),
}));

vi.mock('@/lib/oauth-client', () => ({ bx24OAuth: vi.fn() }));

import { bx24OAuth } from '@/lib/oauth-client';
import { loadWikiDocument } from './wiki';

beforeEach(() => {
  vi.clearAllMocks();
  mocks.findOne.mockResolvedValue({ domain: 'example.bitrix24.ru' });
});

describe('loadWikiDocument', () => {
  it('reads the document through the REST 3.0 OAuth helper', async () => {
    vi.mocked(bx24OAuth).mockResolvedValue({
      item: {
        id: 5,
        title: 'Документация',
        markdown: '# Текст\n\n| A | B |\n| --- | --- |\n| 1 | 2 |',
        updatedAt: '2026-12-09T10:00:00+03:00',
        state: 'live',
      },
    });

    const document = await loadWikiDocument('wiki-test-member', 'product');

    expect(bx24OAuth).toHaveBeenCalledWith(
      'wiki-test-member',
      'note.document.get',
      { id: 5 },
      {
        v3: true,
        json: true,
        parallel: true,
      },
    );
    expect(mocks.findOne).toHaveBeenCalledWith(
      { member_id: 'wiki-test-member' },
      { projection: { domain: 1 } },
    );
    expect(document).toEqual({
      id: 5,
      title: 'Документация',
      markdown: '# Текст\n\n- **A:** 1; **B:** 2\n',
      updatedAt: '2026-12-09T10:00:00+03:00',
      url: 'https://example.bitrix24.ru/note/document/5/',
    });
  });

  it('does not convert tables inside code fences or invalid separators', async () => {
    vi.mocked(bx24OAuth).mockResolvedValue({
      item: {
        id: 7,
        title: 'Техническая документация',
        markdown: '~~~\n| A | B |\n| --- | --- |\n| 1 | 2 |\n~~~\n\nAPI | CLI\n---',
        state: 'live',
      },
    });

    const document = await loadWikiDocument('wiki-test-code', 'technical');
    expect(document.markdown).toContain('| A | B |');
    expect(document.markdown).toContain('API | CLI\n---');
    expect(document.markdown).not.toContain('**A:**');
  });

  it('preserves Markdown escapes inside table cells', async () => {
    vi.mocked(bx24OAuth).mockResolvedValue({
      item: {
        id: 7,
        title: 'Техническая документация',
        markdown: 'x | y\\|\n--- | ---\n\n| A |\n| --- |\n| \\*literal\\* |',
        state: 'live',
      },
    });

    const document = await loadWikiDocument('wiki-test-escapes', 'technical');
    expect(document.markdown).toContain('**y|:**');
    expect(document.markdown).toContain('\\*literal\\*');
  });

  it('rejects archived documents and empty responses', async () => {
    vi.mocked(bx24OAuth).mockResolvedValue({
      item: { id: 7, title: 'Архив', markdown: 'текст', state: 'archived' },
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
