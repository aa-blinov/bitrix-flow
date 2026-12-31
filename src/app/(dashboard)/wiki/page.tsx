'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { ExternalLink, FolderInput, Pencil, Plus, RefreshCw } from 'lucide-react';
import PageHeader from '@/components/PageHeader';
import LoadingState from '@/components/LoadingState';
import { WikiMarkdown } from '@/components/WikiMarkdown';
import { WikiCreateDialog } from '@/components/wiki/WikiCreateDialog';
import { WikiEditor } from '@/components/wiki/WikiEditor';
import { WikiMoveDialog } from '@/components/wiki/WikiMoveDialog';
import { WikiToc, WikiTocToggle } from '@/components/wiki/WikiToc';
import { WikiTree } from '@/components/wiki/WikiTree';
import { Button } from '@/components/monos/Button';
import { Drawer } from '@/components/monos/Drawer';
import { useIsMobile } from '@/hooks/useIsMobile';
import { Card } from '@/components/monos/Card';
import { Notice } from '@/components/monos/Notice';
import type { WikiDocument, WikiKind, WikiTrees } from '@/lib/wiki';
import { dateFormat, t } from '@/lib/i18n';

const UPDATED_FORMAT = dateFormat({ dateStyle: 'medium', timeStyle: 'short' });

type WikiPayload = {
  product: WikiDocument;
  technical: WikiDocument;
  trees: WikiTrees;
};

function flattenTree(nodes: WikiTrees['product']): WikiDocument['id'][] {
  return nodes.flatMap((node) => [node.id, ...flattenTree(node.children)]);
}

function errorMessage(code: unknown) {
  if (code === 'WIKI_TITLE_INVALID') return t('Введите название длиной до 255 символов.');
  if (code === 'WIKI_MARKDOWN_INVALID') return t('Текст статьи слишком большой.');
  if (code === 'WIKI_PARENT_COLLECTION_MISMATCH')
    return t('Родительская статья принадлежит другому разделу документации.');
  if (code === 'WIKI_DOCUMENT_OUT_OF_SCOPE')
    return t('Статья не принадлежит выбранному разделу документации.');
  if (code === 'WIKI_ROOT_MOVE_FORBIDDEN') return t('Корневую статью раздела перемещать нельзя.');
  if (code === 'WIKI_MOVE_CYCLE')
    return t('Нельзя переместить статью внутрь себя или вложенной страницы.');
  if (code === 'NOTE_DOCUMENT_HAS_UNSAVED_CHANGES')
    return t('Документ уже редактируется в Битриксе. Сохраните изменения там и повторите.');
  if (typeof code === 'string' && /ACCESS|FORBIDDEN|DENIED/i.test(code))
    return t('Недостаточно прав для редактирования этой статьи.');
  return t('Не удалось сохранить статью. Попробуйте ещё раз.');
}

// Сервер отдаёт сырой код портала в message: человеку он ни о чём не говорит,
// поэтому загрузка переводит его в общий текст, а не показывает BITRIX24_… (403).
function loadErrorMessage(code: unknown, fallback = t('Не удалось загрузить документацию')) {
  if (
    code === 'AUTHORIZATION_REQUIRED' ||
    (typeof code === 'string' && /ACCESS|FORBIDDEN|DENIED/i.test(code))
  )
    return t('Недостаточно прав для чтения документации.');
  return fallback;
}

export default function WikiPage() {
  const searchParams = useSearchParams();
  const requestedDoc = Number(searchParams.get('doc') || '');
  const [payload, setPayload] = useState<WikiPayload | null>(null);
  const [current, setCurrent] = useState<WikiDocument | null>(null);
  const [activeId, setActiveId] = useState<number | null>(requestedDoc || null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');
  const [saveError, setSaveError] = useState('');
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draftTitle, setDraftTitle] = useState('');
  const [draftMarkdown, setDraftMarkdown] = useState('');
  const [tocOpen, setTocOpen] = useState(true);
  const isMobile = useIsMobile() === true;
  const [mobileTocOpen, setMobileTocOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [moveOpen, setMoveOpen] = useState(false);

  const load = useCallback(
    async (force = false, preferredId?: number) => {
      setIsLoading(true);
      setError('');
      try {
        const response = await fetch(`/api/wiki${force ? '?force=1' : ''}`);
        const data = await response.json();
        if (!response.ok) throw new Error(loadErrorMessage(data.message));
        setPayload(data);
        const ids = [...flattenTree(data.trees.product), ...flattenTree(data.trees.technical)];
        const nextId =
          preferredId ||
          (requestedDoc && ids.includes(requestedDoc) ? requestedDoc : data.product.id);
        setActiveId(nextId);
        if (nextId === data.product.id) setCurrent(data.product);
        else if (nextId === data.technical.id) setCurrent(data.technical);
        else {
          const documentResponse = await fetch(`/api/wiki?doc=${nextId}`);
          const documentData = await documentResponse.json();
          if (!documentResponse.ok)
            throw new Error(
              loadErrorMessage(documentData.message, t('Не удалось загрузить статью')),
            );
          setCurrent(documentData.document);
        }
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : t('Не удалось загрузить документацию'));
      } finally {
        setIsLoading(false);
      }
    },
    [requestedDoc],
  );

  useEffect(() => {
    void load();
  }, [load]);

  const selectDocument = useCallback(
    async (id: number) => {
      if (id === activeId) return;
      setActiveId(id);
      setEditing(false);
      setSaveError('');
      const params = new URLSearchParams(window.location.search);
      params.set('doc', String(id));
      window.history.replaceState(null, '', `?${params.toString()}`);
      if (payload?.product.id === id) {
        setCurrent(payload.product);
        return;
      }
      if (payload?.technical.id === id) {
        setCurrent(payload.technical);
        return;
      }
      setIsLoading(true);
      try {
        const response = await fetch(`/api/wiki?doc=${id}`);
        const data = await response.json();
        if (!response.ok)
          throw new Error(loadErrorMessage(data.message, t('Не удалось загрузить статью')));
        setCurrent(data.document);
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : t('Не удалось загрузить статью'));
      } finally {
        setIsLoading(false);
      }
    },
    [activeId, payload],
  );

  const startEdit = () => {
    if (!current) return;
    setDraftTitle(current.title);
    setDraftMarkdown(current.markdown);
    setSaveError('');
    setEditing(true);
  };

  const save = async () => {
    if (!current) return;
    setSaving(true);
    setSaveError('');
    try {
      const response = await fetch('/api/wiki', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'update',
          id: current.id,
          title: draftTitle,
          markdown: draftMarkdown,
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || data.error || 'WIKI_FAILED');
      setCurrent(data.document);
      setPayload((value) =>
        value
          ? {
              ...value,
              product: value.product.id === data.document.id ? data.document : value.product,
              technical: value.technical.id === data.document.id ? data.document : value.technical,
            }
          : value,
      );
      setEditing(false);
      await load(true, current.id);
    } catch (reason) {
      setSaveError(errorMessage(reason instanceof Error ? reason.message : reason));
    } finally {
      setSaving(false);
    }
  };

  const create = async (input: {
    kind: WikiKind;
    parentId: number | null;
    title: string;
    markdown: string;
  }) => {
    setSaving(true);
    setSaveError('');
    try {
      const response = await fetch('/api/wiki', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'create', ...input }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || data.error || 'WIKI_FAILED');
      setCreateOpen(false);
      if (data.document?.id) {
        setCurrent(data.document);
        const params = new URLSearchParams(window.location.search);
        params.set('doc', String(data.document.id));
        window.history.replaceState(null, '', `?${params.toString()}`);
        await load(true, data.document.id);
      } else {
        await load(true);
      }
    } catch (reason) {
      setSaveError(errorMessage(reason instanceof Error ? reason.message : reason));
    } finally {
      setSaving(false);
    }
  };

  const move = async (parentId: number | null) => {
    if (!current) return;
    setSaving(true);
    setSaveError('');
    try {
      const response = await fetch('/api/wiki', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'move', id: current.id, parentId }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || data.error || 'WIKI_FAILED');
      setCurrent(data.document);
      setMoveOpen(false);
      await load(true, current.id);
    } catch (reason) {
      setSaveError(errorMessage(reason instanceof Error ? reason.message : reason));
    } finally {
      setSaving(false);
    }
  };

  const canMove = Boolean(
    payload && current && current.id !== payload.product.id && current.id !== payload.technical.id,
  );
  const toc = useMemo(
    () => (current?.headings?.length ? <WikiToc headings={current.headings} /> : null),
    [current],
  );
  const gridClass =
    toc && tocOpen
      ? 'lg:grid-cols-[240px_minmax(0,1fr)_240px]'
      : 'lg:grid-cols-[240px_minmax(0,1fr)]';

  return (
    <div className="flex flex-1 flex-col gap-4">
      <PageHeader
        title={t('Документация')}
        description={t('Источник: база знаний Bitrix24')}
        actions={
          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              className="max-sm:[&>span]:hidden"
              icon={<RefreshCw className="size-4" strokeWidth={1.7} />}
              loading={isLoading}
              title={t('Обновить')}
              aria-label={t('Обновить')}
              onClick={() => void load(true)}
            >
              {/* На телефоне две текстовые кнопки сжимали заголовок до «Документац..»: как у CSV на сводке, оставляем иконку. */}
              <span className="hidden sm:inline">{t('Обновить')}</span>
            </Button>
            <Button
              size="sm"
              className="max-sm:w-11 max-sm:px-0 max-sm:[&>span]:hidden"
              aria-label={t('Новая статья')}
              icon={<Plus className="size-4" strokeWidth={1.7} />}
              onClick={() => {
                setSaveError('');
                setCreateOpen(true);
              }}
            >
              <span className="max-sm:hidden">{t('Новая статья')}</span>
            </Button>
          </div>
        }
      />

      {error && (
        <Notice tone="danger" className="mx-4 sm:mx-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>{error}</span>
            <Button
              size="sm"
              variant="text"
              className="ml-auto shrink-0"
              onClick={() => void load(true)}
            >
              {t('Повторить')}
            </Button>
          </div>
        </Notice>
      )}

      {isLoading && !payload ? (
        <LoadingState />
      ) : payload && current ? (
        <div className={`mx-4 mb-6 grid min-w-0 gap-4 sm:mx-6 ${gridClass}`}>
          <aside className="min-w-0">
            <div className="lg:sticky lg:top-[var(--page-header-h,80px)]">
              {/* Свёрнуто: дерево занимало пол-экрана телефона до текста статьи. */}
              <details className="rounded-ui border border-line bg-surface p-3 lg:hidden">
                <summary className="cursor-pointer text-sm font-bold text-ink">
                  {t('Иерархия статей')}
                </summary>
                <div className="mt-3 max-h-[50vh] overflow-y-auto">
                  <WikiTree trees={payload.trees} activeId={current.id} onSelect={() => {}} />
                </div>
              </details>
              <div className="hidden max-h-[calc(100dvh-var(--page-header-h,80px)-2rem)] overflow-y-auto rounded-ui border border-line bg-surface p-3 lg:block">
                <WikiTree trees={payload.trees} activeId={current.id} onSelect={() => {}} />
              </div>
            </div>
          </aside>

          <Card padding="none" className="min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3 sm:px-6">
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-ink">{current.title}</p>
                {current.updatedAt && !Number.isNaN(new Date(current.updatedAt).getTime()) && (
                  <p className="text-xs text-ink-faint">
                    {t('Обновлено')}: {UPDATED_FORMAT.format(new Date(current.updatedAt))}
                  </p>
                )}
              </div>
              <div className="flex min-w-0 max-w-full flex-wrap items-center justify-end gap-1">
                <WikiTocToggle
                  open={isMobile ? mobileTocOpen : tocOpen}
                  onClick={() =>
                    isMobile ? setMobileTocOpen((value) => !value) : setTocOpen((value) => !value)
                  }
                />
                {!editing && (
                  <Button
                    variant="quiet"
                    size="sm"
                    icon={<Pencil size={14} strokeWidth={1.7} />}
                    onClick={startEdit}
                  >
                    {t('Правка')}
                  </Button>
                )}
                {!editing && canMove && (
                  <Button
                    variant="quiet"
                    size="sm"
                    icon={<FolderInput size={14} strokeWidth={1.7} />}
                    onClick={() => {
                      setSaveError('');
                      setMoveOpen(true);
                    }}
                  >
                    {t('Переместить')}
                  </Button>
                )}
                <Button
                  variant="quiet"
                  size="sm"
                  href={current.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  icon={<ExternalLink size={14} strokeWidth={1.7} />}
                >
                  {t('Bitrix24')}
                </Button>
              </div>
            </div>

            {/* На телефоне оглавление — нижняя шторка, а не блок над статьёй. */}
            {isMobile && (
              <Drawer
                open={mobileTocOpen}
                onClose={() => setMobileTocOpen(false)}
                side="bottom"
                title={t('Содержание')}
                className="lg:hidden"
              >
                <div
                  onClick={(event) => {
                    if ((event.target as HTMLElement).closest('a')) setMobileTocOpen(false);
                  }}
                >
                  {toc}
                </div>
              </Drawer>
            )}

            <div className="p-4 sm:p-6">
              {editing ? (
                <WikiEditor
                  title={draftTitle}
                  markdown={draftMarkdown}
                  saving={saving}
                  error={saveError}
                  onChange={(next) => {
                    setDraftTitle(next.title);
                    setDraftMarkdown(next.markdown);
                  }}
                  onSave={() => void save()}
                  onCancel={() => {
                    setEditing(false);
                    setSaveError('');
                  }}
                />
              ) : (
                <article>
                  <WikiMarkdown markdown={current.markdown} headings={current.headings} />
                </article>
              )}
            </div>
          </Card>

          {toc && tocOpen && (
            <aside id="wiki-toc" className="hidden min-w-0 lg:block">
              <div className="sticky top-[var(--page-header-h,80px)] max-h-[calc(100dvh-var(--page-header-h,80px)-2rem)] overflow-y-auto rounded-ui border border-line bg-surface p-3">
                <p className="mb-2 text-xs font-bold uppercase tracking-widest text-ink-faint">
                  {t('Содержание')}
                </p>
                {toc}
              </div>
            </aside>
          )}
        </div>
      ) : null}

      {createOpen && (
        <WikiCreateDialog
          open
          trees={payload?.trees || null}
          saving={saving}
          error={saveError}
          onClose={() => {
            setCreateOpen(false);
            setSaveError('');
          }}
          onCreate={(input) => void create(input)}
        />
      )}

      {moveOpen && current && (
        <WikiMoveDialog
          open
          trees={payload?.trees || null}
          document={current}
          saving={saving}
          error={saveError}
          onClose={() => {
            setMoveOpen(false);
            setSaveError('');
          }}
          onMove={(parentId) => void move(parentId)}
        />
      )}
    </div>
  );
}
