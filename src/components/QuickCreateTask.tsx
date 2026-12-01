'use client';

// Создание задачи с любого экрана. Раньше кнопка жила только внутри проекта,
// хотя работают люди в «Моих задачах» и «Всех задачах».
import { useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import { useKanbanStore } from '@/store/kanban';
import { Button } from '@/components/monos/Button';
import { DateField } from '@/components/monos/DateField';
import { Modal } from '@/components/monos/Modal';
import { SelectField } from '@/components/monos/SelectField';
import { TextArea } from '@/components/monos/TextArea';
import { TextField } from '@/components/monos/TextField';
import { toolbarControl } from '@/components/monos/toolbar';
import { useTaskToasts } from '@/components/monos/toast';
import { t } from '@/lib/i18n';

type Props = {
  defaultProjectId?: string;
  /** Диалог открывается снаружи (задача из сообщения чата), кнопка тогда не нужна. */
  initial?: { title: string; description: string };
  onClose?: () => void;
};

export default function QuickCreateTask({ defaultProjectId, initial, onClose }: Props) {
  const projects = useKanbanStore((state) => state.projects);
  const users = useKanbanStore((state) => state.users);
  const currentUser = useKanbanStore((state) => state.currentUser);
  const createTask = useKanbanStore((state) => state.createTask);
  const bumpTasksVersion = useKanbanStore((state) => state.bumpTasksVersion);
  const toasts = useTaskToasts();

  const external = Boolean(initial);
  const [opened, setOpen] = useState(false);
  const open = external || opened;
  const close = () => {
    setOpen(false);
    onClose?.();
  };
  const [saving, setSaving] = useState(false);
  const [title, setTitle] = useState(initial?.title ?? '');
  const [description, setDescription] = useState(initial?.description ?? '');
  const [projectId, setProjectId] = useState(defaultProjectId || '');
  const [assigneeId, setAssigneeId] = useState(currentUser.id || '');
  const [deadline, setDeadline] = useState('');
  // currentUser приезжает позже первого рендера, поэтому поле исполнителя
  // оставалось пустым и Битрикс отвечал «Не указан исполнитель».
  useEffect(() => {
    if (currentUser.id) setAssigneeId((current) => current || currentUser.id);
  }, [currentUser.id]);
  useEffect(() => {
    if (defaultProjectId) setProjectId((current) => current || defaultProjectId);
  }, [defaultProjectId]);

  const submit = async () => {
    if (!title.trim() || !projectId || !assigneeId) return;
    setSaving(true);
    try {
      await createTask({
        title: title.trim(),
        description: description.trim() || undefined,
        responsibleId: assigneeId,
        deadline: deadline || undefined,
        projectId,
      });
      toasts.saved(t('Задача создана'));
      setTitle('');
      setDescription('');
      setDeadline('');
      close();
      bumpTasksVersion();
    } catch (error) {
      toasts.failed(t('Задачу не создали'), error);
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      {!external && (
        <Button
          size="sm"
          className={toolbarControl}
          icon={<Plus size={14} strokeWidth={1.7} />}
          onClick={() => setOpen(true)}
        >
          {t('Новая задача')}
        </Button>
      )}

      <Modal
        open={open}
        onClose={close}
        title={t('Новая задача')}
        size="lg"
        footer={
          <>
            <Button variant="secondary" onClick={close}>
              {t('Отмена')}
            </Button>
            <Button
              onClick={() => void submit()}
              disabled={!title.trim() || !projectId || !assigneeId || saving}
              loading={saving}
            >
              {t('Создать')}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3">
          <TextField
            variant="boxed"
            autoFocus
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder={t('Что нужно сделать')}
            aria-label={t('Название задачи')}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && title.trim() && projectId && assigneeId) void submit();
            }}
          />
          <TextArea
            variant="boxed"
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            placeholder={t('Описание (необязательно)')}
            aria-label={t('Описание задачи')}
            rows={3}
          />
          <div className="grid gap-3 sm:grid-cols-2">
            <SelectField
              variant="boxed"
              aria-label={t('Проект')}
              // Без проекта по умолчанию поле было пустым, и кнопка «Создать» молча не работала.
              placeholder={t('Выберите проект')}
              value={projectId}
              onChange={(event) => setProjectId(event.target.value)}
              options={projects.map((project) => ({ value: project.id, label: project.name }))}
            />
            <SelectField
              variant="boxed"
              aria-label={t('Исполнитель')}
              value={assigneeId}
              onChange={(event) => setAssigneeId(event.target.value)}
              options={users.map((user) => ({ value: user.id, label: user.name }))}
            />
          </div>
          <DateField
            variant="boxed"
            value={deadline}
            onChange={setDeadline}
            aria-label={t('Дедлайн')}
          />
        </div>
      </Modal>
    </>
  );
}
