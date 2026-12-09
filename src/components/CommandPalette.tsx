'use client';

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import {
  ArrowRight,
  BarChart3,
  BookOpen,
  CheckSquare2,
  FolderKanban,
  Inbox,
  ListTodo,
  MessageSquare,
  Plus,
  Search,
  Users,
  FlaskConical,
  Rocket,
  CalendarDays,
  SquareKanban,
} from 'lucide-react';
import { Modal } from '@/components/monos/Modal';
import { Kbd } from '@/components/monos/Kbd';
import { t } from '@/lib/i18n';
import { useKanbanStore } from '@/store/kanban';

type TaskHit = {
  id: string;
  title: string;
  groupName?: string;
  responsibleName?: string;
};

type Command = {
  id: string;
  label: string;
  hint?: string;
  icon: ReactNode;
  run: () => void;
};

const NAVIGATION = [
  { path: '/my-tasks', label: 'Мои задачи', icon: ListTodo },
  { path: '/all-tasks', label: 'Все задачи', icon: CheckSquare2 },
  { path: '/delivery', label: 'Delivery Board', icon: SquareKanban },
  { path: '/discovery', label: 'Discovery Board', icon: FlaskConical },
  { path: '/rnd', label: 'R&D', icon: FlaskConical },
  { path: '/roadmap', label: 'Roadmap', icon: CalendarDays },
  { path: '/releases', label: 'Релизы', icon: Rocket },
  { path: '/projects-summary', label: 'Сводка проектов', icon: FolderKanban },
  { path: '/sprints', label: 'Спринты', icon: Users },
  { path: '/team-workload', label: 'Нагрузка команды', icon: Users },
  { path: '/reports/stale', label: 'Отчёты', icon: BarChart3 },
  { path: '/analytics', label: 'Аналитика часов', icon: BarChart3 },
  { path: '/messenger', label: 'Сообщения', icon: MessageSquare },
  { path: '/notifications', label: 'Уведомления', icon: Inbox },
  { path: '/wiki', label: 'Документация', icon: BookOpen },
];

const RECENT_KEY = 'bitrixflow:command-recents';

function readRecents(): TaskHit[] {
  try {
    const value = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]');
    return Array.isArray(value)
      ? value
          .filter((item) => item && typeof item.id === 'string' && typeof item.title === 'string')
          .slice(0, 5)
      : [];
  } catch {
    return [];
  }
}

function rememberRecent(task: TaskHit) {
  try {
    const next = [task, ...readRecents().filter((item) => item.id !== task.id)].slice(0, 5);
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {}
}

export default function CommandPalette() {
  const router = useRouter();
  const recentTasks = useKanbanStore((state) => state.allTasks);
  const projects = useKanbanStore((state) => state.projects);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [tasks, setTasks] = useState<TaskHit[]>([]);
  const [recentItems, setRecentItems] = useState<TaskHit[]>([]);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setQuery('');
        setTasks([]);
        setRecentItems(readRecents());
        setFailed(false);
        setLoading(false);
        setActive(0);
        setOpen((value) => !value);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    if (!open) return;
    const frame = window.requestAnimationFrame(() => input.current?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, [open]);

  useEffect(() => {
    const value = query.trim();
    if (!open || !value) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setLoading(true);
      try {
        const response = await fetch(
          `/api/tasks/all?query=${encodeURIComponent(value)}&limit=8&rank=true`,
          {
            signal: controller.signal,
          },
        );
        if (!response.ok) throw new Error(`HTTP_${response.status}`);
        const data = (await response.json()) as { tasks?: TaskHit[] };
        setTasks(data.tasks || []);
        setFailed(false);
        setActive(0);
      } catch {
        if (!controller.signal.aborted) {
          setTasks([]);
          setFailed(true);
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, 150);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [query, open]);

  const commands = useMemo<Command[]>(() => {
    const value = query.trim().toLowerCase();
    const actions: Command[] = [
      {
        id: 'create',
        label: t('Создать задачу'),
        hint: 'N',
        icon: <Plus size={16} strokeWidth={1.7} />,
        run: () => window.dispatchEvent(new CustomEvent('bitrixflow:quick-create')),
      },
      ...NAVIGATION.map((item) => ({
        id: item.path,
        label: t(item.label),
        icon: <item.icon size={16} strokeWidth={1.7} />,
        run: () => router.push(item.path),
      })),
      ...projects.map((project) => ({
        id: `project:${project.id}`,
        label: project.name,
        hint: t('Проект'),
        icon: <FolderKanban size={16} strokeWidth={1.7} />,
        run: () => router.push(`/projects/${project.id}`),
      })),
    ];
    return actions.filter((item) => !value || item.label.toLowerCase().includes(value));
  }, [query, projects, router]);

  const recent = useMemo<TaskHit[]>(() => {
    if (query.trim()) return tasks;
    const projectName = (id?: string) => projects.find((project) => project.id === id)?.name || '';
    const fallback = recentTasks.slice(0, 5).map((task) => ({
      id: task.id,
      title: task.title,
      groupName: projectName(task.projectId),
      responsibleName: task.assigneeName,
    }));
    return recentItems.length ? recentItems : fallback;
  }, [query, tasks, recentTasks, recentItems, projects]);

  const rows = [
    ...recent.map((task) => ({
      id: `task:${task.id}`,
      label: task.title,
      hint: [task.groupName, task.responsibleName].filter(Boolean).join(' · '),
      icon: <CheckSquare2 size={16} strokeWidth={1.7} />,
      run: () => {
        rememberRecent(task);
        setRecentItems(readRecents());
        router.push(`/all-tasks?task=${encodeURIComponent(task.id)}`);
      },
    })),
    ...commands,
  ];
  const safeActive = Math.min(active, Math.max(rows.length - 1, 0));

  const choose = (index: number) => {
    const row = rows[index];
    if (!row) return;
    setOpen(false);
    row.run();
  };

  return (
    <Modal
      open={open}
      onClose={() => setOpen(false)}
      size="lg"
      showClose={false}
      ariaLabel={t('Команды и поиск')}
      className="max-w-xl"
    >
      <div className="flex items-center gap-2 border-b border-line pb-3">
        <Search size={18} strokeWidth={1.7} className="shrink-0 text-ink-soft" aria-hidden />
        <input
          ref={input}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setFailed(false);
            if (!event.target.value) setLoading(false);
          }}
          placeholder={t('Найти задачу или команду')}
          aria-label={t('Поиск команд и задач')}
          role="combobox"
          aria-expanded="true"
          aria-controls="command-palette-list"
          aria-activedescendant={rows[safeActive] ? `command-${rows[safeActive].id}` : undefined}
          className="min-w-0 flex-1 bg-transparent text-sm text-ink outline-none placeholder:text-ink-faint"
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown') {
              event.preventDefault();
              setActive((value) => (rows.length ? (value + 1) % rows.length : 0));
            } else if (event.key === 'ArrowUp') {
              event.preventDefault();
              setActive((value) => (rows.length ? (value - 1 + rows.length) % rows.length : 0));
            } else if (event.key === 'Enter') {
              event.preventDefault();
              choose(safeActive);
            }
          }}
        />
        {loading && <span className="shrink-0 text-xs text-ink-faint">{t('Ищем задачи...')}</span>}
        <Kbd>Ctrl K</Kbd>
      </div>
      <div id="command-palette-list" role="listbox" className="mt-2 max-h-[60dvh] overflow-y-auto">
        {rows.map((row, index) => (
          <button
            key={row.id}
            id={`command-${row.id}`}
            type="button"
            role="option"
            aria-selected={index === safeActive}
            onMouseMove={() => setActive(index)}
            onClick={() => choose(index)}
            className={`flex w-full items-center gap-3 rounded-ui px-3 py-2 text-left text-sm ${
              index === safeActive ? 'bg-surface-2 text-ink' : 'text-ink-soft hover:bg-surface'
            }`}
          >
            <span className="shrink-0" aria-hidden>
              {row.icon}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-ink">{row.label}</span>
              {row.hint && (
                <span className="block truncate text-xs text-ink-faint">{row.hint}</span>
              )}
            </span>
            {index === safeActive && <ArrowRight size={14} strokeWidth={1.7} aria-hidden />}
          </button>
        ))}
        {!rows.length && (
          <p className="px-3 py-6 text-center text-sm text-ink-soft">
            {failed
              ? t('Не удалось поискать задачи.')
              : loading
                ? t('Ищем задачи...')
                : t('Ничего не нашлось')}
          </p>
        )}
      </div>
    </Modal>
  );
}
