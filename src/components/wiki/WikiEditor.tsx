'use client';

import { useMemo, useState } from 'react';
import { Eye, Pencil } from 'lucide-react';
import { Button } from '@/components/monos/Button';
import { TextArea } from '@/components/monos/TextArea';
import { TextField } from '@/components/monos/TextField';
import { Tabs } from '@/components/monos/Tabs';
import { WikiMarkdown } from '@/components/WikiMarkdown';
import { extractWikiHeadings } from '@/lib/wiki-headings';
import { t } from '@/lib/i18n';

export function WikiEditor({
  title,
  markdown,
  saving,
  error,
  onChange,
  onSave,
  onCancel,
}: {
  title: string;
  markdown: string;
  saving: boolean;
  error: string;
  onChange: (next: { title: string; markdown: string }) => void;
  onSave: () => void;
  onCancel: () => void;
}) {
  const [tab, setTab] = useState('edit');
  const headings = useMemo(() => extractWikiHeadings(markdown), [markdown]);
  return (
    <div className="space-y-4">
      <TextField
        variant="boxed"
        size="lg"
        label={t('Название')}
        value={title}
        onChange={(event) => onChange({ title: event.target.value, markdown })}
        disabled={saving}
      />
      <Tabs
        items={[
          { id: 'edit', label: t('Редактор') },
          { id: 'preview', label: t('Предпросмотр') },
        ]}
        value={tab}
        onChange={setTab}
        label={t('Редактор статьи')}
        variant="pill"
        panel={(active) =>
          active === 'edit' ? (
            <TextArea
              variant="boxed"
              value={markdown}
              onChange={(event) => onChange({ title, markdown: event.target.value })}
              rows={20}
              disabled={saving}
              aria-label={t('Текст статьи в Markdown')}
              className="[&_textarea]:min-h-[24rem] [&_textarea]:font-mono [&_textarea]:text-sm"
            />
          ) : (
            <article className="rounded-ui border border-line bg-surface px-4 py-5 sm:px-6">
              <WikiMarkdown markdown={markdown} headings={headings} />
            </article>
          )
        }
      />
      {error && (
        <p role="alert" className="text-sm text-danger-text">
          {error}
        </p>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="secondary" onClick={onCancel} disabled={saving}>
          {t('Отмена')}
        </Button>
        <Button
          onClick={onSave}
          disabled={!title.trim() || saving}
          loading={saving}
          icon={
            tab === 'preview' ? (
              <Eye size={16} strokeWidth={1.7} />
            ) : (
              <Pencil size={16} strokeWidth={1.7} />
            )
          }
        >
          {t('Сохранить')}
        </Button>
      </div>
    </div>
  );
}
