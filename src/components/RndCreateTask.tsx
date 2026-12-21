'use client';

// Постановка задачи в R&D. Инициатор не читает статью о процессе: в каждом поле
// стоит подсказка из неё, а вопрос, гипотезы и лимит формулирует R&D на «Дизайне».
import { useState } from 'react';
import { Plus } from 'lucide-react';
import { useKanbanStore } from '@/store/kanban';
import { Button } from '@/components/monos/Button';
import { DateField } from '@/components/monos/DateField';
import { Modal } from '@/components/monos/Modal';
import { SelectField } from '@/components/monos/SelectField';
import { TextArea } from '@/components/monos/TextArea';
import { TextField } from '@/components/monos/TextField';
import { MarkupPreview } from '@/components/BitrixText';
import { toolbarControl } from '@/components/monos/toolbar';
import { useTaskToasts } from '@/components/monos/toast';
import {
  RND_SOURCES,
  type RndSource,
  RND_FIELD_HINTS,
  RND_FIELD_LABELS,
  RND_SOURCE_LABELS,
} from '@/lib/workflow-shared';
import { t } from '@/lib/i18n';

const EMPTY = {
  title: '',
  source: '',
  why: '',
  decide: '',
  constraints: '',
  context: '',
  projectId: '',
  deadline: '',
};

export default function RndCreateTask() {
  const projects = useKanbanStore((state) => state.projects);
  const createRndTask = useKanbanStore((state) => state.createRndTask);
  const toasts = useTaskToasts();
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState(EMPTY);
  const set = (key: keyof typeof EMPTY) => (value: string) =>
    setForm((current) => ({ ...current, [key]: value }));
  const ready = Boolean(
    form.title.trim() &&
    form.source &&
    form.why.trim() &&
    form.decide.trim() &&
    form.constraints.trim() &&
    form.projectId,
  );

  const submit = async () => {
    if (!ready || saving) return;
    setSaving(true);
    try {
      await createRndTask({
        title: form.title.trim(),
        projectId: form.projectId,
        deadline: form.deadline || undefined,
        source: form.source as RndSource,
        why: form.why,
        decide: form.decide,
        constraints: form.constraints,
        context: form.context,
      });
      toasts.saved(t('Задача поставлена в очередь R&D'));
      setForm(EMPTY);
      setOpen(false);
    } catch (error) {
      toasts.failed(t('Задачу не создали'), error);
    } finally {
      setSaving(false);
    }
  };

  const area = (key: 'why' | 'decide' | 'constraints' | 'context', required = true) => (
    <div>
      <TextArea
        variant="boxed"
        label={t(RND_FIELD_LABELS[key])}
        placeholder={t(RND_FIELD_HINTS[key])}
        required={required}
        rows={3}
        value={form[key]}
        onChange={(event) => set(key)(event.target.value)}
      />
      <MarkupPreview text={form[key]} />
    </div>
  );

  return (
    <>
      <Button
        size="sm"
        className={`${toolbarControl} max-sm:w-11 max-sm:px-0 max-sm:[&>span]:hidden`}
        aria-label={t('Новая задача')}
        icon={<Plus size={14} strokeWidth={1.7} />}
        onClick={() => setOpen(true)}
      >
        <span className="max-sm:hidden">{t('Новая задача')}</span>
      </Button>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={t('Новая задача R&D')}
        size="lg"
        footer={
          <>
            <Button variant="secondary" onClick={() => setOpen(false)}>
              {t('Отмена')}
            </Button>
            <Button onClick={() => void submit()} disabled={!ready || saving} loading={saving}>
              {t('Поставить в очередь')}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <p className="text-sm text-ink-soft">
            {t(
              'Опишите, что хотите, зачем и что решите, когда получите ответ. Вопрос исследования, гипотезы и лимит сформулирует R&D.',
            )}
          </p>
          <TextField
            variant="boxed"
            label={t('Название')}
            autoFocus
            required
            placeholder={t(
              'Что хотите узнать или получить. Можно хотелкой: R&D перепишет его вопросом',
            )}
            value={form.title}
            onChange={(event) => set('title')(event.target.value)}
          />
          <SelectField
            variant="boxed"
            label={t('Источник исследования')}
            required
            placeholder={t('Откуда пришёл запрос')}
            value={form.source}
            onChange={(event) => set('source')(event.target.value)}
            options={RND_SOURCES.map((value) => ({ value, label: t(RND_SOURCE_LABELS[value]) }))}
            hint={
              form.source === 'tech'
                ? t('У задач «Технологии» инициатор и принимающий — лид R&D')
                : undefined
            }
          />
          {area('why')}
          {area('decide')}
          {area('constraints')}
          {area('context', false)}
          <div className="grid gap-4 sm:grid-cols-2">
            <SelectField
              variant="boxed"
              label={t('Проект')}
              required
              placeholder={t('Выберите проект')}
              value={form.projectId}
              onChange={(event) => set('projectId')(event.target.value)}
              options={projects.map((project) => ({ value: project.id, label: project.name }))}
            />
            <DateField
              variant="boxed"
              label={t('Крайний срок')}
              hint={t('Если ответ нужен к дате. К какому событию, напишите в «Зачем»')}
              value={form.deadline}
              onChange={set('deadline')}
            />
          </div>
        </div>
      </Modal>
    </>
  );
}
