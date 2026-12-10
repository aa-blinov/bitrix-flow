'use client';

import { useMemo, useState } from 'react';
import { Button } from '@/components/monos/Button';
import { Modal } from '@/components/monos/Modal';
import { SelectField } from '@/components/monos/SelectField';
import { TextArea } from '@/components/monos/TextArea';
import { TextField } from '@/components/monos/TextField';
import type { WikiKind, WikiTreeNode, WikiTrees } from '@/lib/wiki-types';
import { t } from '@/lib/i18n';

type FlatNode = { node: WikiTreeNode; depth: number };

function flatten(nodes: WikiTreeNode[], depth = 0): FlatNode[] {
  return nodes.flatMap((node) => [{ node, depth }, ...flatten(node.children, depth + 1)]);
}

export function WikiCreateDialog({
  open,
  trees,
  saving,
  error,
  onClose,
  onCreate,
}: {
  open: boolean;
  trees: WikiTrees | null;
  saving: boolean;
  error: string;
  onClose: () => void;
  onCreate: (input: {
    kind: WikiKind;
    parentId: number | null;
    title: string;
    markdown: string;
  }) => void;
}) {
  const [kind, setKind] = useState<WikiKind>('product');
  const [parentId, setParentId] = useState(() => {
    const first = flatten(trees?.product || [])[0];
    return first ? String(first.node.id) : '';
  });
  const [title, setTitle] = useState('');
  const [markdown, setMarkdown] = useState('');
  const options = useMemo(() => flatten(trees?.[kind] || []), [trees, kind]);

  const changeKind = (next: WikiKind) => {
    setKind(next);
    const first = flatten(trees?.[next] || [])[0];
    setParentId(first ? String(first.node.id) : '');
  };

  return (
    <Modal
      open={open}
      onClose={() => !saving && onClose()}
      title={t('Новая статья')}
      size="xl"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            {t('Отмена')}
          </Button>
          <Button
            onClick={() =>
              onCreate({
                kind,
                parentId: parentId ? Number(parentId) : null,
                title,
                markdown,
              })
            }
            disabled={!title.trim() || saving}
            loading={saving}
          >
            {t('Создать статью')}
          </Button>
        </>
      }
    >
      <div className="grid gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <SelectField
            variant="boxed"
            label={t('Раздел документации')}
            value={kind}
            onChange={(event) => changeKind(event.target.value as WikiKind)}
            options={[
              { value: 'product', label: t('Продуктовая документация') },
              { value: 'technical', label: t('Техническая документация') },
            ]}
          />
          <SelectField
            variant="boxed"
            label={t('Родительская статья')}
            value={parentId}
            onChange={(event) => setParentId(event.target.value)}
            placeholder={t('Без родителя')}
            options={options.map(({ node, depth }) => ({
              value: String(node.id),
              label: `${'— '.repeat(depth)}${node.title}`,
            }))}
          />
        </div>
        <TextField
          variant="boxed"
          size="lg"
          label={t('Название')}
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          disabled={saving}
        />
        <TextArea
          variant="boxed"
          label={t('Текст статьи в Markdown')}
          value={markdown}
          onChange={(event) => setMarkdown(event.target.value)}
          rows={14}
          disabled={saving}
          className="[&_textarea]:min-h-[18rem] [&_textarea]:font-mono [&_textarea]:text-sm"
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
