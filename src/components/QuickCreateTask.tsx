'use client';

// Создание задачи с любого экрана. Раньше кнопка жила только внутри проекта,
// хотя работают люди в «Моих задачах» и «Всех задачах».
import { useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import { useKanbanStore } from '@/store/kanban';
import { Button } from '@/components/monos/Button';
import { Checkbox } from '@/components/monos/Checkbox';
import { DateField } from '@/components/monos/DateField';
import { Modal } from '@/components/monos/Modal';
import { SelectField } from '@/components/monos/SelectField';
import { TextArea } from '@/components/monos/TextArea';
import { TextField } from '@/components/monos/TextField';
import { MarkupPreview } from '@/components/BitrixText';
import { toolbarControl } from '@/components/monos/toolbar';
import { useTaskToasts } from '@/components/monos/toast';
import { t } from '@/lib/i18n';
import {
  isDiscoveryReservedTag,
  withDiscoveryStatus,
  type DiscoveryStatus,
} from '@/lib/discovery-shared';
import { isServiceSystemTag } from '@/lib/service-tasks';
import {
  KIND_LABELS,
  TASK_KINDS,
  TASK_PRIOS,
  TASK_SIZES,
  withKindTag,
  withPrioTag,
  withSizeTag,
  type TaskKind,
  type TaskPrio,
  type TaskSize,
} from '@/lib/sprint-shared';

type Props = {
  defaultProjectId?: string;
  /** Диалог открывается снаружи (задача из сообщения чата), кнопка тогда не нужна. */
  initial?: { title: string; description: string };
  /** Управляемое открытие из командной палитры. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  hideButton?: boolean;
  onClose?: () => void;
  discoveryStatus?: DiscoveryStatus;
  /** Создание уже готовой Delivery-задачи мимо Discovery. */
  skipDiscovery?: boolean;
  /** Подпись кнопки в шапке: по умолчанию «Новая задача». */
  label?: string;
  /** На телефоне оставить только плюс, чтобы главная кнопка не съедала строку. */
  iconOnlyOnMobile?: boolean;
};

export default function QuickCreateTask({
  defaultProjectId,
  initial,
  open: controlledOpen,
  onOpenChange,
  hideButton,
  onClose,
  discoveryStatus,
  skipDiscovery = false,
  label,
  iconOnlyOnMobile = false,
}: Props) {
  const projects = useKanbanStore((state) => state.projects);
  const users = useKanbanStore((state) => state.users);
  const currentUser = useKanbanStore((state) => state.currentUser);
  const createTask = useKanbanStore((state) => state.createTask);
  const bumpTasksVersion = useKanbanStore((state) => state.bumpTasksVersion);
  const toasts = useTaskToasts();

  const external = Boolean(initial);
  const [internalOpen, setInternalOpen] = useState(false);
  const open = external || (controlledOpen ?? internalOpen);
  const setOpen = (next: boolean) => {
    setInternalOpen(next);
    onOpenChange?.(next);
    if (!next) onClose?.();
  };
  const close = () => setOpen(false);
  const [saving, setSaving] = useState(false);
  const [title, setTitle] = useState(initial?.title ?? '');
  const [description, setDescription] = useState(initial?.description ?? '');
  const [projectId, setProjectId] = useState(defaultProjectId || '');
  const [assigneeId, setAssigneeId] = useState(currentUser.id || '');
  const [deadline, setDeadline] = useState('');
  const [prio, setPrio] = useState('');
  const [kind, setKind] = useState('');
  const [size, setSize] = useState('');
  const [tagsText, setTagsText] = useState('');
  const [another, setAnother] = useState(false);
  // currentUser приезжает позже первого рендера, поэтому поле исполнителя
  // оставалось пустым и Битрикс отвечал «Не указан исполнитель».
  useEffect(() => {
    if (currentUser.id) setAssigneeId((current) => current || currentUser.id);
  }, [currentUser.id]);
  useEffect(() => {
    if (defaultProjectId) setProjectId((current) => current || defaultProjectId);
  }, [defaultProjectId]);
  useEffect(() => {
    if (!hideButton) return;
    const show = () => {
      setInternalOpen(true);
      onOpenChange?.(true);
    };
    window.addEventListener('bitrixflow:quick-create', show);
    return () => window.removeEventListener('bitrixflow:quick-create', show);
  }, [hideButton, onOpenChange, onClose]);

  const submit = async () => {
    if (!title.trim() || !projectId || !assigneeId) return;
    setSaving(true);
    try {
      await createTask({
        title: title.trim(),
        description: description.trim() || undefined,
        responsibleId: assigneeId,
        deadline: deadline || undefined,
        tags: withDiscoveryStatus(
          withSizeTag(
            withKindTag(
              withPrioTag(
                tagsText
                  .split(',')
                  .map((tag) => tag.trim())
                  .filter((tag) => tag && !isDiscoveryReservedTag(tag) && !isServiceSystemTag(tag)),
                (prio || null) as TaskPrio | null,
              ),
              (kind || null) as TaskKind | null,
            ),
            (size || null) as TaskSize | null,
          ),
          skipDiscovery ? null : (discoveryStatus ?? 'initiative'),
        ),
        projectId,
        skipDiscovery,
      });
      toasts.saved(t('Задача создана'));
      setTitle('');
      setDescription('');
      setDeadline('');
      setPrio('');
      setKind('');
      setSize('');
      setTagsText('');
      // Пачка задач подряд: проект и исполнитель остаются, окно не закрывается.
      if (!another || external) close();
      bumpTasksVersion();
    } catch (error) {
      toasts.failed(t('Задачу не создали'), error);
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      {!external && !hideButton && (
        <Button
          size="sm"
          // На телефоне подпись скрыта, а обёртка детей у Button это flex-1:
          // без [&>span]:hidden она уводила плюс к левому краю квадратной кнопки.
          className={`${toolbarControl}${iconOnlyOnMobile ? ' max-sm:w-11 max-sm:px-0 max-sm:gap-0 max-sm:[&>span]:hidden' : ''}`}
          icon={<Plus size={iconOnlyOnMobile ? 18 : 14} strokeWidth={1.7} />}
          aria-label={label ?? t('Новая задача')}
          onClick={() => setOpen(true)}
        >
          <span className={iconOnlyOnMobile ? 'max-sm:hidden' : undefined}>
            {label ?? t('Новая задача')}
          </span>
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
        <div className="flex flex-col gap-4">
          <TextField
            variant="boxed"
            label={t('Название')}
            autoFocus
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder={t('Что нужно сделать')}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && title.trim() && projectId && assigneeId) void submit();
            }}
          />
          <div>
            <TextArea
              variant="boxed"
              label={t('Описание')}
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              placeholder={t('Контекст, ссылки, критерий готовности')}
              rows={5}
            />
            <MarkupPreview text={description} />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <SelectField
              variant="boxed"
              label={t('Проект')}
              // Без проекта по умолчанию поле было пустым, и кнопка «Создать» молча не работала.
              placeholder={t('Выберите проект')}
              value={projectId}
              onChange={(event) => setProjectId(event.target.value)}
              options={projects.map((project) => ({ value: project.id, label: project.name }))}
            />
            <SelectField
              variant="boxed"
              label={t('Исполнитель')}
              value={assigneeId}
              onChange={(event) => setAssigneeId(event.target.value)}
              options={users.map((user) => ({ value: user.id, label: user.name }))}
            />
            <SelectField
              variant="boxed"
              label={t('Тип задачи')}
              value={kind}
              onChange={(event) => setKind(event.target.value)}
              options={[
                { value: '', label: '—' },
                ...TASK_KINDS.map((value) => ({ value, label: t(KIND_LABELS[value]) })),
              ]}
            />
            <SelectField
              variant="boxed"
              label={t('Приоритет')}
              value={prio}
              onChange={(event) => setPrio(event.target.value)}
              options={[
                { value: '', label: '—' },
                ...TASK_PRIOS.map((value) => ({ value, label: value })),
              ]}
            />
            <SelectField
              variant="boxed"
              label={t('Размер задачи')}
              placeholder={t('Без размера')}
              value={size}
              onChange={(event) => setSize(event.target.value)}
              options={[
                { value: '', label: t('Без размера') },
                ...TASK_SIZES.map((item) => ({
                  value: item,
                  label: item === 'XL' ? t('XL (разбить)') : item,
                })),
              ]}
            />
            <DateField
              variant="boxed"
              label={t('Дедлайн')}
              value={deadline}
              onChange={setDeadline}
            />
            <TextField
              variant="boxed"
              label={t('Теги')}
              value={tagsText}
              onChange={(event) => setTagsText(event.target.value)}
              placeholder={t('Через запятую')}
            />
          </div>
          {!external && (
            <Checkbox checked={another} onChange={(event) => setAnother(event.target.checked)}>
              {t('Создать ещё одну после этой')}
            </Checkbox>
          )}
        </div>
      </Modal>
    </>
  );
}
