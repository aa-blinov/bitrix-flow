'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { CircleCheck, Pencil, Play, Plus, RotateCcw, Square } from 'lucide-react';
import PageHeader from '@/components/PageHeader';
import TaskGrid from '@/components/TaskGrid';
import { Badge } from '@/components/monos/Badge';
import { Button } from '@/components/monos/Button';
import { Card } from '@/components/monos/Card';
import { DateField } from '@/components/monos/DateField';
import { EmptyState } from '@/components/monos/EmptyState';
import { Modal } from '@/components/monos/Modal';
import { Notice } from '@/components/monos/Notice';
import { Progress } from '@/components/monos/Progress';
import { SelectField } from '@/components/monos/SelectField';
import { TextArea } from '@/components/monos/TextArea';
import { TextField } from '@/components/monos/TextField';
import { useTaskToasts } from '@/components/monos/toast';
import { fetchTaskGridPage } from '@/lib/task-grid-page';
import { dateFormat, t } from '@/lib/i18n';
import type { Release, ReleaseBoard } from '@/lib/release-shared';
import { useKanbanStore } from '@/store/kanban';

const DATE_FORMAT = dateFormat({ dateStyle: 'medium' });
const releaseStatusLabel = (status: Release['status']) =>
  status === 'planned' ? t('Запланирован') : status === 'active' ? t('Идёт') : t('Завершён');

type Form = {
  name: string;
  goal: string;
  responsibleId: string;
  dateStart: string;
  dateEnd: string;
};

const emptyForm = (): Form => ({
  name: '',
  goal: '',
  responsibleId: '',
  dateStart: '',
  dateEnd: '',
});

export default function ReleasesBoard() {
  const searchParams = useSearchParams();
  const users = useKanbanStore((state) => state.users);
  const currentUser = useKanbanStore((state) => state.currentUser);
  const tasksVersion = useKanbanStore((state) => state.tasksVersion);
  const toasts = useTaskToasts();
  const [board, setBoard] = useState<ReleaseBoard | null>(null);
  const [selectedId, setSelectedId] = useState(searchParams.get('release') || '');
  useEffect(() => {
    const fromUrl = searchParams.get('release');
    if (fromUrl) setSelectedId(fromUrl);
    else setSelectedId(boardRef.current?.releases[0]?.id || '');
  }, [searchParams]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Release | null>(null);
  const [form, setForm] = useState<Form>(emptyForm);
  const [formRequestId, setFormRequestId] = useState('');
  const [saving, setSaving] = useState(false);
  const lastTasksVersion = useRef(tasksVersion);
  const loadSeq = useRef(0);
  const boardRef = useRef<ReleaseBoard | null>(null);
  useEffect(() => {
    boardRef.current = board;
  }, [board]);

  const load = useCallback(async () => {
    const seq = ++loadSeq.current;
    setLoading(true);
    setError('');
    try {
      const response = await fetch('/api/releases');
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || t('Не удалось загрузить релизы'));
      if (seq !== loadSeq.current) return;
      setBoard(data);
      setSelectedId((current) =>
        current && data.releases?.some((release: Release) => release.id === current)
          ? current
          : data.releases?.[0]?.id || '',
      );
    } catch (reason) {
      if (seq === loadSeq.current)
        setError(reason instanceof Error ? reason.message : t('Не удалось загрузить релизы'));
    } finally {
      if (seq === loadSeq.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (lastTasksVersion.current === tasksVersion) return;
    lastTasksVersion.current = tasksVersion;
    const timer = window.setTimeout(() => void load(), 300);
    return () => window.clearTimeout(timer);
  }, [tasksVersion, load]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (selectedId) params.set('release', selectedId);
    else params.delete('release');
    window.history.replaceState(
      null,
      '',
      params.toString() ? `?${params}` : window.location.pathname,
    );
  }, [selectedId]);

  const selected = useMemo(
    () => board?.releases.find((release) => release.id === selectedId) || null,
    [board, selectedId],
  );

  const openCreate = () => {
    setEditing(null);
    setForm({ ...emptyForm(), responsibleId: currentUser.id || users[0]?.id || '' });
    setFormRequestId((current) => current || crypto.randomUUID());
    setFormOpen(true);
  };
  const openEdit = (release: Release) => {
    setEditing(release);
    setForm({
      name: release.name,
      goal: release.goal,
      responsibleId: release.ownerId || currentUser.id,
      dateStart: release.dateStart?.slice(0, 10) || '',
      dateEnd: release.dateEnd?.slice(0, 10) || '',
    });
    setFormOpen(true);
  };

  const save = async () => {
    if (!form.name.trim() || !form.responsibleId) return;
    setSaving(true);
    try {
      const response = await fetch('/api/releases', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: editing ? 'updateRelease' : 'createRelease',
          releaseId: editing?.id,
          name: form.name.trim(),
          goal: form.goal.trim(),
          responsibleId: form.responsibleId,
          dateStart: form.dateStart || undefined,
          dateEnd: form.dateEnd || undefined,
          requestId: editing ? undefined : formRequestId,
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || t('Не удалось сохранить релиз'));
      if (!editing) setFormRequestId('');
      setFormOpen(false);
      toasts.saved(editing ? t('Релиз изменён') : t('Релиз создан'));
      await load();
      if (!editing && data.releaseId) setSelectedId(data.releaseId);
    } catch (reason) {
      toasts.failed(t('Не удалось сохранить релиз'), reason);
    } finally {
      setSaving(false);
    }
  };

  const action = async (
    name: 'startRelease' | 'stopRelease' | 'reopenRelease' | 'completeRelease',
  ) => {
    if (!selected) return;
    setSaving(true);
    try {
      const response = await fetch('/api/releases', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: name, releaseId: selected.id }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || t('Не удалось изменить статус релиза'));
      toasts.saved(t('Статус релиза изменён'));
      await load();
    } catch (reason) {
      toasts.failed(t('Не удалось изменить статус релиза'), reason);
    } finally {
      setSaving(false);
    }
  };

  const loadPage = useCallback(
    (request: Parameters<typeof fetchTaskGridPage>[0], signal?: AbortSignal) =>
      fetchTaskGridPage(
        request,
        selectedId ? { releaseId: selectedId } : { releaseId: 'none' },
        signal,
      ),
    [selectedId],
  );

  return (
    <div className="min-h-screen bg-canvas pb-6">
      <PageHeader
        title={t('Релизы')}
        description={t('Состав, готовность и сроки релизов')}
        actions={
          board?.canManage === true ? (
            <Button size="sm" icon={<Plus size={14} strokeWidth={1.7} />} onClick={openCreate}>
              {t('Новый релиз')}
            </Button>
          ) : undefined
        }
      />

      <div className="space-y-4 p-4 lg:p-6">
        {error && <Notice tone="danger">{error}</Notice>}
        {loading && !board ? (
          <div className="text-sm text-ink-soft">{t('Загружаем релизы…')}</div>
        ) : !board?.releases.length ? (
          <EmptyState
            title={t('Релизов пока нет')}
            description={t('Создайте первый релиз и добавляйте в него задачи из карточек.')}
            actions={
              board?.canManage === true ? (
                <Button size="sm" onClick={openCreate}>
                  {t('Новый релиз')}
                </Button>
              ) : undefined
            }
          />
        ) : (
          <>
            <div className="flex gap-2 overflow-x-auto pb-1">
              {board.releases.map((release) => (
                <button
                  key={release.id}
                  type="button"
                  aria-pressed={release.id === selectedId}
                  onClick={() => setSelectedId(release.id)}
                  className={`min-w-48 rounded-ui border px-3 py-2 text-left transition-colors ${
                    release.id === selectedId
                      ? 'border-accent bg-accent/10'
                      : 'border-line bg-surface hover:border-line-strong'
                  }`}
                >
                  <span className="flex items-center justify-between gap-2">
                    <span className="truncate text-sm font-medium text-ink">{release.name}</span>
                    <Badge
                      tone={
                        release.status === 'completed'
                          ? 'success'
                          : release.status === 'active'
                            ? 'accent'
                            : 'neutral'
                      }
                    >
                      {releaseStatusLabel(release.status)}
                    </Badge>
                  </span>
                  <span className="mt-1 block text-xs text-ink-faint">
                    {t('Готовность {0}%', release.stats.readiness)} ·{' '}
                    {t('Задач: {0}', release.stats.tasks)}
                  </span>
                </button>
              ))}
            </div>

            {selected && (
              <Card padding="none" className="p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className="truncate text-lg font-bold text-ink">{selected.name}</h2>
                    <p className="mt-1 line-clamp-2 text-sm text-ink-soft">
                      {selected.goal || t('Без описания')}
                    </p>
                    <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-ink-faint">
                      {selected.dateStart && (
                        <span>{DATE_FORMAT.format(new Date(selected.dateStart))}</span>
                      )}
                      {selected.dateEnd && (
                        <span>→ {DATE_FORMAT.format(new Date(selected.dateEnd))}</span>
                      )}
                      {selected.ownerName && (
                        <span>
                          {t('Ответственный')}: {selected.ownerName}
                        </span>
                      )}
                    </div>
                  </div>
                  {board.canManage && (
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        variant="secondary"
                        size="sm"
                        icon={<Pencil size={14} strokeWidth={1.7} />}
                        disabled={saving}
                        onClick={() => openEdit(selected)}
                      >
                        {t('Изменить')}
                      </Button>
                      {selected.status === 'planned' && (
                        <Button
                          size="sm"
                          icon={<Play size={14} strokeWidth={1.7} />}
                          disabled={saving}
                          loading={saving}
                          onClick={() => void action('startRelease')}
                        >
                          {t('Запустить')}
                        </Button>
                      )}
                      {selected.status === 'active' && (
                        <>
                          <Button
                            variant="secondary"
                            size="sm"
                            icon={<Square size={14} strokeWidth={1.7} />}
                            disabled={saving}
                            loading={saving}
                            onClick={() => void action('stopRelease')}
                          >
                            {t('Остановить')}
                          </Button>
                          <Button
                            size="sm"
                            icon={<CircleCheck size={14} strokeWidth={1.7} />}
                            disabled={saving}
                            loading={saving}
                            onClick={() => void action('completeRelease')}
                          >
                            {t('Завершить')}
                          </Button>
                        </>
                      )}
                      {selected.status === 'completed' && (
                        <Button
                          variant="secondary"
                          size="sm"
                          icon={<RotateCcw size={14} strokeWidth={1.7} />}
                          disabled={saving}
                          loading={saving}
                          onClick={() => void action('reopenRelease')}
                        >
                          {t('Возобновить')}
                        </Button>
                      )}
                    </div>
                  )}
                </div>
                <div className="mt-4 grid gap-4 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
                  <div>
                    <Progress
                      value={selected.stats.readiness}
                      max={100}
                      label={t('Готовность релиза «{0}»', selected.name)}
                      showValue
                    />
                    <div className="mt-3 flex flex-wrap gap-4 text-xs text-ink-soft">
                      <span>{t('Задач: {0}', selected.stats.tasks)}</span>
                      <span>{t('Готово: {0}', selected.stats.done)}</span>
                      <span>{t('Осталось: {0}', selected.stats.open)}</span>
                      <span>{t('План: {0} ч', selected.stats.plannedHours)}</span>
                      <span>{t('Готово по плану: {0} ч', selected.stats.doneHours)}</span>
                    </div>
                  </div>
                  <div>
                    <p className="text-whisper font-bold uppercase tracking-widest text-ink-faint">
                      {t('Клиенты')}
                    </p>
                    <p className="mt-1 text-sm text-ink-soft">
                      {selected.stats.clients.length
                        ? selected.stats.clients.join(', ')
                        : t('Не указаны')}
                    </p>
                  </div>
                </div>
              </Card>
            )}

            {selectedId && (
              <TaskGrid
                showProject
                title={null}
                layoutScope="all"
                filterScope="release"
                hideReleaseFilter
                loadPage={loadPage}
              />
            )}
          </>
        )}
      </div>

      <Modal
        open={formOpen}
        onClose={() => !saving && setFormOpen(false)}
        title={editing ? t('Изменить релиз') : t('Новый релиз')}
        footer={
          <>
            <Button variant="secondary" onClick={() => setFormOpen(false)} disabled={saving}>
              {t('Отмена')}
            </Button>
            <Button
              onClick={() => void save()}
              disabled={!form.name.trim() || !form.responsibleId || saving}
              loading={saving}
            >
              {t('Сохранить')}
            </Button>
          </>
        }
      >
        <div className="grid gap-4">
          <TextField
            variant="boxed"
            label={t('Название')}
            value={form.name}
            onChange={(event) => setForm({ ...form, name: event.target.value })}
          />
          <TextArea
            variant="boxed"
            label={t('Цель')}
            value={form.goal}
            onChange={(event) => setForm({ ...form, goal: event.target.value })}
            rows={4}
          />
          <SelectField
            variant="boxed"
            label={t('Ответственный')}
            value={form.responsibleId}
            onChange={(event) => setForm({ ...form, responsibleId: event.target.value })}
            options={users.map((user) => ({ value: user.id, label: user.name }))}
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <DateField
              variant="boxed"
              label={t('Дата начала')}
              value={form.dateStart}
              onChange={(dateStart) => setForm({ ...form, dateStart })}
            />
            <DateField
              variant="boxed"
              label={t('Дата окончания')}
              value={form.dateEnd}
              onChange={(dateEnd) => setForm({ ...form, dateEnd })}
            />
          </div>
        </div>
      </Modal>
    </div>
  );
}
