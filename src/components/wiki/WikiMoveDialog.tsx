'use client';

import { useMemo, useState } from 'react';
import { Button } from '@/components/monos/Button';
import { Modal } from '@/components/monos/Modal';
import { SelectField } from '@/components/monos/SelectField';
import type { WikiDocument, WikiTreeNode, WikiTrees } from '@/lib/wiki-types';
import { t } from '@/lib/i18n';

type FlatNode = { node: WikiTreeNode; depth: number };

function collectSubtree(node: WikiTreeNode, ids = new Set<number>()) {
  ids.add(node.id);
  for (const child of node.children) collectSubtree(child, ids);
  return ids;
}

function flatten(nodes: WikiTreeNode[], depth = 0): FlatNode[] {
  return nodes.flatMap((node) => [{ node, depth }, ...flatten(node.children, depth + 1)]);
}

export function WikiMoveDialog({
  open,
  trees,
  document,
  saving,
  error,
  onClose,
  onMove,
}: {
  open: boolean;
  trees: WikiTrees | null;
  document: WikiDocument;
  saving: boolean;
  error: string;
  onClose: () => void;
  onMove: (parentId: number | null) => void;
}) {
  const [parentId, setParentId] = useState(() =>
    document.parentId ? String(document.parentId) : '',
  );
  const options = useMemo(() => {
    const all = flatten([...(trees?.product || []), ...(trees?.technical || [])]);
    const unique = new Map<number, FlatNode>();
    for (const entry of all) if (!unique.has(entry.node.id)) unique.set(entry.node.id, entry);
    const candidates = [...unique.values()];
    const current = candidates.find(({ node }) => node.id === document.id)?.node;
    const excluded = current ? collectSubtree(current) : new Set([document.id]);
    return candidates
      .filter(({ node }) => node.collectionId === document.collectionId && !excluded.has(node.id))
      .map(({ node, depth }) => ({
        value: String(node.id),
        label: `${'— '.repeat(depth)}${node.title}`,
      }));
  }, [trees, document]);
  const unchanged = (parentId ? Number(parentId) : null) === document.parentId;

  return (
    <Modal
      open={open}
      onClose={() => !saving && onClose()}
      title={t('Переместить статью')}
      description={t('Вместе со статьёй перемещаются все вложенные страницы.')}
      size="md"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            {t('Отмена')}
          </Button>
          <Button
            onClick={() => onMove(parentId ? Number(parentId) : null)}
            disabled={saving || unchanged}
            loading={saving}
          >
            {t('Переместить')}
          </Button>
        </>
      }
    >
      <div className="grid gap-4">
        <p className="min-w-0 break-words text-sm font-medium text-ink">{document.title}</p>
        <SelectField
          variant="boxed"
          label={t('Новый родитель')}
          value={parentId}
          onChange={(event) => setParentId(event.target.value)}
          placeholder={t('Без родителя')}
          options={options}
        />
        {error && (
          <p role="alert" className="text-sm text-danger-text">
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
}
