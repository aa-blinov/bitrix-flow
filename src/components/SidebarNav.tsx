'use client';

import {
  Activity,
  Bug,
  BookOpen,
  CalendarClock,
  CalendarDays,
  CalendarSync,
  ChartNoAxesColumn,
  ClipboardList,
  Clock,
  Copy,
  FileText,
  FlaskConical,
  Gauge,
  Hourglass,
  LayoutDashboard,
  ListChecks,
  MessagesSquare,
  PanelsTopLeft,
  Rocket,
  Scale,
  Search,
  SquareKanban,
  TableProperties,
  TimerOff,
  UserCheck,
} from 'lucide-react';
import Link from 'next/link';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Badge } from '@/components/monos/Badge';
import { Skeleton } from '@/components/monos/Skeleton';
import { cn } from '@/lib/utils';
import { t } from '@/lib/i18n';

export const NAV_ITEMS = [
  {
    href: '/',
    icon: LayoutDashboard,
    section: 'work',
    get label() {
      return t('Главная');
    },
  },
  {
    href: '/my-tasks',
    icon: UserCheck,
    section: 'work',
    get label() {
      return t('Мои задачи');
    },
  },
  {
    href: '/all-tasks',
    icon: ListChecks,
    section: 'work',
    get label() {
      return t('Все задачи');
    },
  },
  {
    href: '/messenger',
    icon: MessagesSquare,
    section: 'work',
    get label() {
      return t('Сообщения');
    },
  },
  {
    href: '/search',
    icon: Search,
    section: 'work',
    get label() {
      return t('Поиск');
    },
  },
  {
    href: '/delivery',
    icon: SquareKanban,
    section: 'planning',
    get label() {
      return t('Delivery Board');
    },
  },
  {
    href: '/discovery',
    icon: FlaskConical,
    section: 'planning',
    get label() {
      return t('Discovery Board');
    },
  },
  {
    href: '/rnd',
    icon: FlaskConical,
    section: 'planning',
    get label() {
      return t('R&D');
    },
  },
  {
    href: '/roadmap',
    icon: CalendarDays,
    section: 'planning',
    get label() {
      return t('Roadmap');
    },
  },
  {
    href: '/sprints',
    icon: CalendarSync,
    section: 'planning',
    get label() {
      return t('Спринты');
    },
  },
  {
    href: '/releases',
    icon: Rocket,
    section: 'planning',
    get label() {
      return t('Релизы');
    },
  },
  {
    href: '/my-plan',
    icon: SquareKanban,
    section: 'planning',
    get label() {
      return t('Мой план');
    },
  },
  {
    href: '/projects-summary',
    icon: TableProperties,
    section: 'control',
    get label() {
      return t('Сводка по проектам');
    },
  },
  {
    href: '/project-status',
    icon: ClipboardList,
    section: 'control',
    get label() {
      return t('Статусы проектов');
    },
  },
  {
    href: '/team-workload',
    icon: CalendarDays,
    section: 'control',
    get label() {
      return t('Нагрузка команды');
    },
  },
  {
    href: '/analytics',
    icon: ChartNoAxesColumn,
    section: 'control',
    get label() {
      return t('Аналитика часов');
    },
  },
  {
    href: '/dashboards',
    icon: PanelsTopLeft,
    section: 'control',
    get label() {
      return t('Дашборды');
    },
  },
  {
    href: '/reports/plan-fact',
    icon: Scale,
    section: 'control',
    subsection: 'reports',
    get label() {
      return t('План и факт');
    },
  },
  {
    href: '/reports/deadlines',
    icon: CalendarClock,
    section: 'control',
    subsection: 'reports',
    get label() {
      return t('Сроки');
    },
  },
  {
    href: '/reports/throughput',
    icon: Activity,
    section: 'control',
    subsection: 'reports',
    get label() {
      return t('Поток задач');
    },
  },
  {
    href: '/reports/defects',
    icon: Bug,
    section: 'control',
    subsection: 'reports',
    get label() {
      return t('Брак');
    },
  },
  {
    href: '/reports/timesheets',
    icon: Clock,
    section: 'control',
    subsection: 'reports',
    get label() {
      return t('Списание часов');
    },
  },
  {
    href: '/reports/stale',
    icon: Hourglass,
    section: 'control',
    subsection: 'reports',
    get label() {
      return t('Зависшие задачи');
    },
  },
  {
    href: '/reports/shifts',
    icon: CalendarSync,
    section: 'control',
    subsection: 'reports',
    get label() {
      return t('Переносы сроков');
    },
  },
  {
    href: '/reports/untracked',
    icon: TimerOff,
    section: 'control',
    subsection: 'reports',
    get label() {
      return t('Закрыты без списаний');
    },
  },
  {
    href: '/reports/client',
    icon: FileText,
    section: 'control',
    subsection: 'reports',
    get label() {
      return t('Отчёт клиенту');
    },
  },
  {
    href: '/wiki',
    icon: BookOpen,
    section: 'knowledge',
    get label() {
      return t('Документация');
    },
  },
  {
    href: '/templates',
    icon: Copy,
    section: 'knowledge',
    get label() {
      return t('Шаблоны');
    },
  },
] as const;

type NavSection = (typeof NAV_ITEMS)[number]['section'];
type NavItem = (typeof NAV_ITEMS)[number];

export const NAV_GROUPS = [
  {
    key: 'work',
    icon: ListChecks,
    get label() {
      return t('Работа');
    },
  },
  {
    key: 'planning',
    icon: CalendarSync,
    get label() {
      return t('Планирование');
    },
  },
  {
    key: 'control',
    icon: Gauge,
    get label() {
      return t('Контроль');
    },
  },
  {
    key: 'knowledge',
    icon: BookOpen,
    get label() {
      return t('Знания');
    },
  },
] as const;

const sectionOf = (href: string) => NAV_ITEMS.find((item) => item.href === href)?.section;

// Постоянное меню с 1024px: только тогда справа от него есть место для панелей подвала.
export function useWideScreen() {
  const [wide, setWide] = useState(false);
  useLayoutEffect(() => {
    const query = window.matchMedia('(min-width: 1024px)');
    const apply = () => setWide(query.matches);
    apply();
    query.addEventListener('change', apply);
    return () => query.removeEventListener('change', apply);
  }, []);
  return wide;
}

function NavLink({
  item,
  pathname,
  onNavigate,
  badge,
  alert,
  compact = false,
}: {
  item: NavItem;
  pathname: string;
  onNavigate: () => void;
  badge?: number | null;
  alert?: string;
  compact?: boolean;
}) {
  const active = pathname === item.href;
  const Icon = item.icon;
  return (
    <Link
      href={item.href}
      onClick={onNavigate}
      aria-current={active ? 'page' : undefined}
      title={compact ? item.label : undefined}
      className={`relative flex min-h-9 items-center rounded-ui text-sm transition-colors duration-fast max-sm:min-h-11 ${
        compact ? 'w-9 justify-center px-0' : 'gap-2.5 px-2.5'
      } ${
        active
          ? 'bg-[color-mix(in_srgb,var(--ui-accent)_12%,transparent)] font-bold text-ink shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--ui-accent)_35%,transparent)]'
          : 'text-ink-soft hover:bg-surface hover:text-ink'
      }`}
    >
      <Icon size={16} strokeWidth={1.7} />
      {compact ? (
        <>
          <span className="sr-only">{item.label}</span>
          {badge !== null && badge !== undefined && badge > 0 ? (
            <span
              aria-hidden
              className={cn(
                'absolute right-1 top-1 size-2 rounded-full',
                alert ? 'bg-danger-text' : 'bg-ink-muted',
              )}
            />
          ) : null}
        </>
      ) : (
        <>
          <span className="min-w-0 flex-1 truncate">{item.label}</span>
          {badge === null ? (
            <Skeleton width="1.75rem" height="1.1rem" rounded="full" />
          ) : badge !== undefined && badge > 0 ? (
            <Badge tone={alert ? 'danger' : 'neutral'} title={alert}>
              {badge}
              {alert && <span className="sr-only"> {alert}</span>}
            </Badge>
          ) : null}
        </>
      )}
    </Link>
  );
}

export default function SidebarNav({
  pathname,
  onNavigate,
  badges = {},
  alerts = {},
  compact = false,
}: {
  pathname: string;
  onNavigate: () => void;
  badges?: Record<string, number | null | undefined>;
  alerts?: Record<string, string>;
  compact?: boolean;
}) {
  const activeSection = sectionOf(pathname);
  const [open, setOpen] = useState<string[]>(() =>
    activeSection && activeSection !== 'work' ? ['work', activeSection] : ['work'],
  );
  useEffect(() => {
    if (!activeSection) return;
    setOpen((current) => (current.includes(activeSection) ? current : [...current, activeSection]));
  }, [activeSection]);

  const [flyout, setFlyout] = useState<{ key: string; top: number; left: number } | null>(null);
  const flyoutRef = useRef<HTMLDivElement>(null);
  const buttons = useRef<Record<string, HTMLButtonElement | null>>({});
  useEffect(() => {
    if (!flyout) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (
        !flyoutRef.current?.contains(target) &&
        !Object.values(buttons.current).some((button) => button?.contains(target))
      )
        setFlyout(null);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      buttons.current[flyout.key]?.focus();
      setFlyout(null);
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [flyout]);

  const toggle = (key: string) =>
    setOpen((current) =>
      current.includes(key) ? current.filter((item) => item !== key) : [...current, key],
    );
  const toggleFlyout = (key: string) => {
    const button = buttons.current[key];
    if (!button || flyout?.key === key) return setFlyout(null);
    setFlyout({
      key,
      top: button.getBoundingClientRect().top,
      left: (button.closest('aside') ?? button).getBoundingClientRect().right,
    });
  };
  const navigate = () => {
    setFlyout(null);
    onNavigate();
  };

  const itemsOf = (section: NavSection) => NAV_ITEMS.filter((item) => item.section === section);
  const list = (section: NavSection, id?: string, flat = false) => {
    const items = itemsOf(section);
    return (
      <div
        id={id}
        className={`space-y-0.5 ${section === 'work' || flat || compact ? '' : 'pl-3'} ${
          compact ? 'flex flex-col items-center' : ''
        }`}
      >
        {items.map((item, index) => {
          const prev = items[index - 1];
          // Подпись подраздела один раз перед первым отчётом, а не перед каждым пунктом.
          const firstReport =
            'subsection' in item &&
            item.subsection === 'reports' &&
            !(prev && 'subsection' in prev && prev.subsection === 'reports');
          return (
            <div key={item.href}>
              {firstReport && !compact && (
                <p className="px-2.5 pt-2 pb-1 text-whisper font-bold uppercase tracking-widest text-ink-faint">
                  {t('Отчёты')}
                </p>
              )}
              <NavLink
                item={item}
                pathname={pathname}
                onNavigate={flat ? navigate : onNavigate}
                badge={badges[item.href]}
                alert={alerts[item.href]}
                compact={compact && !flat}
              />
            </div>
          );
        })}
      </div>
    );
  };

  return (
    <div className={cn('space-y-1', compact && 'flex flex-col items-center')}>
      {NAV_GROUPS.map((group) => {
        const expanded = compact ? flyout?.key === group.key : open.includes(group.key);
        const Icon = group.icon;
        const hidden = itemsOf(group.key).reduce((sum, item) => sum + (badges[item.href] || 0), 0);
        return (
          <div key={group.key} className={compact ? 'w-full' : undefined}>
            <button
              type="button"
              ref={(node) => {
                buttons.current[group.key] = node;
              }}
              aria-expanded={expanded}
              aria-controls={`nav-${group.key}`}
              title={compact ? group.label : undefined}
              onClick={() => (compact ? toggleFlyout(group.key) : toggle(group.key))}
              className={`relative flex min-h-9 w-full items-center rounded-ui text-sm transition-colors duration-fast hover:bg-surface hover:text-ink max-sm:min-h-11 ${
                compact ? 'justify-center px-0' : 'gap-2.5 px-2.5'
              } ${expanded ? 'bg-surface text-ink' : 'text-ink-soft'} ${
                activeSection === group.key ? 'font-bold text-ink' : ''
              }`}
            >
              <Icon size={16} strokeWidth={1.7} />
              {compact ? (
                <>
                  <span className="sr-only">{group.label}</span>
                  {!expanded && hidden > 0 ? (
                    <span
                      aria-hidden
                      className="absolute right-1 top-1 size-2 rounded-full bg-ink-faint"
                    />
                  ) : null}
                </>
              ) : (
                <>
                  <span className="min-w-0 flex-1 truncate text-left">{group.label}</span>
                  {!expanded && hidden > 0 ? <Badge tone="neutral">{hidden}</Badge> : null}
                  <svg
                    width="14"
                    height="14"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.7"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden
                    className={cn('transition-transform duration-fast', expanded && 'rotate-90')}
                  >
                    <path d="m9 18 6-6-6-6" />
                  </svg>
                </>
              )}
            </button>
            {expanded && !compact && (
              <div className="mt-1">{list(group.key, `nav-${group.key}`)}</div>
            )}
            {expanded && compact && flyout && (
              <div
                ref={flyoutRef}
                style={{
                  top: flyout.top,
                  left: flyout.left + 8,
                  maxHeight: `calc(100dvh - ${flyout.top}px - 8px)`,
                }}
                className="fixed z-menu w-60 overflow-y-auto rounded-ui border border-line bg-canvas p-2 shadow-overlay"
              >
                {list(group.key, `nav-${group.key}`, true)}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
