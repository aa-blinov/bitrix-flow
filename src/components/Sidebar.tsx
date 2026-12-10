'use client';
import { useKanbanStore } from '@/store/kanban';
import { NO_PROJECT_ID, NO_PROJECT_NAME } from '@/lib/no-project';
import {
  Activity,
  Bell,
  House,
  ListChecks,
  Menu,
  MessageSquare,
  LogOut,
  ChevronRight,
  ChevronUp,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Settings,
  Users,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { Button } from '@/components/monos/Button';
import { DateField } from '@/components/monos/DateField';
import { Checkbox } from '@/components/monos/Checkbox';
import { Drawer } from '@/components/monos/Drawer';
import { IconButton } from '@/components/monos/IconButton';
import { Modal } from '@/components/monos/Modal';
import { Notice } from '@/components/monos/Notice';
import { Popover } from '@/components/monos/Popover';
import { SelectField } from '@/components/monos/SelectField';
import { Separator } from '@/components/monos/Separator';
import { TextArea } from '@/components/monos/TextArea';
import { TextField } from '@/components/monos/TextField';
import Notifications from '@/components/Notifications';
import LanguageSwitcher from '@/components/LanguageSwitcher';
import ThemeSwitcher from '@/components/ThemeSwitcher';
import { getProjectInitials, usableAvatar } from '@/lib/utils';
import LoadingState from '@/components/LoadingState';
import SortableNav, { useNavOrder, useWideScreen } from '@/components/SortableNav';
import { useChatAlerts } from '@/components/messenger/useChatAlerts';
import { cn, unreadBadge } from '@/lib/utils';
import { t } from '@/lib/i18n';
import { fetchTaskCounters } from '@/lib/bitrix24';

// Подписи идут через t() при показе: язык известен только после монтирования.
const BOTTOM_NAV = [
  { href: '/', label: 'Главная', Icon: House },
  { href: '/my-tasks', label: 'Мои задачи', Icon: ListChecks },
  { href: '/messenger', label: 'Сообщения', Icon: MessageSquare },
  { href: '/notifications', label: 'Уведомления', Icon: Bell },
] as const;

export default function Sidebar({
  isAdmin,
  rail = false,
  onToggleRail,
}: {
  isAdmin: boolean;
  /** Свёрнутое меню на компьютере: остаются иконки, текст прячется. */
  rail?: boolean;
  onToggleRail?: () => void;
}) {
  // Селекторы, а не весь стор: иначе Sidebar ре-рендерится на любой set()
  // (загрузка задач, стадий, SSE) и меню моргает во время первой загрузки.
  const projects = useKanbanStore((s) => s.projects);
  const currentUser = useKanbanStore((s) => s.currentUser);
  // CDN Битрикса иногда не отдаёт фото — тогда вместо битой картинки инициалы.
  const [failedPhoto, setFailedPhoto] = useState('');
  const photo = usableAvatar(currentUser.photo);
  const isLoading = useKanbanStore((s) => s.isLoadingProjects);
  const isRehydrated = useKanbanStore((s) => s.isRehydrated);
  // Крутилка только при пустом списке: фоновое обновление кеша не прячет проекты.
  const projectsLoading = isLoading && !projects.length;
  const loadError = useKanbanStore((s) => s.projectsError);
  const loadProjects = useKanbanStore((s) => s.loadProjects);
  const createProject = useKanbanStore((s) => s.createProject);

  const [mobileOpen, setMobileOpen] = useState(false);
  const mobileMenuId = ['mobile', 'sidebar', 'menu'].join('-');
  const [projectQuery, setProjectQuery] = useState('');
  const [projectName, setProjectName] = useState('');
  const [projectDescription, setProjectDescription] = useState('');
  const [projectKeywords, setProjectKeywords] = useState('');
  const [projectStartDate, setProjectStartDate] = useState('');
  const [projectFinishDate, setProjectFinishDate] = useState('');
  const [projectVisible, setProjectVisible] = useState(true);
  const [projectOpened, setProjectOpened] = useState(false);
  const [invitePermissions, setInvitePermissions] = useState<'A' | 'E' | 'K'>('K');
  const [createError, setCreateError] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [creating, setCreating] = useState(false);

  // Раньше эффект перезапускал загрузку сразу после каждой ошибки: пока сервер
  // перезапускался, это был плотный цикл запросов, а в панели висело «Нет
  // проектов». Теперь после ошибки — повтор через 3с и честное сообщение.
  const projectsFailed = Boolean(loadError) && !projects.length;
  // До регидратации список пуст лишь потому, что кеш ещё не поднят. После неё один раз
  // обновляем проекты из портала: кеш мог устареть.
  const projectsRefreshed = useRef(false);
  useEffect(() => {
    if (!isRehydrated || projectsRefreshed.current) return;
    projectsRefreshed.current = true;
    void loadProjects(projects.length > 0);
  }, [isRehydrated, loadProjects, projects.length]);
  useEffect(() => {
    if (!projectsFailed) return;
    const timer = window.setTimeout(() => void loadProjects(), 3000);
    return () => window.clearTimeout(timer);
  }, [projectsFailed, loadError, loadProjects]);
  // Проекты могут создаваться прямо в Bitrix. Не заставляем человека ждать
  // пятиминутный кэш или искать кнопку обновления: проверяем список раз в минуту.
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === 'visible') void loadProjects(true);
    };
    const timer = window.setInterval(refresh, 60_000);
    window.addEventListener('focus', refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', refresh);
    };
  }, [loadProjects]);
  const closeMobile = () => setMobileOpen(false);
  const pathname = usePathname();
  // Активный проект может лежать ниже видимой части длинного списка: подводим его в поле зрения.
  const projectListRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    projectListRef.current
      ?.querySelector('[aria-current="page"]')
      ?.scrollIntoView({ block: 'nearest' });
  }, [pathname, projects.length]);
  const router = useRouter();
  const [navOrder, setNavOrder] = useNavOrder();
  const chatUnread = useChatAlerts();
  const overdue = useOverdueCount(pathname);
  // Постоянное меню с 1024px: только тогда справа от него есть место для панелей подвала.
  // Уже, в выдвижном меню, они открываются вверх.
  const wide = useWideScreen();

  // Недавно открытые — сверху: пятьдесят один проект по алфавиту означает, что
  // свои три-четыре приходится каждый раз искать заново.
  const [recentIds, setRecentIds] = useState<string[]>([]);
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('bitrix-flow-recent-projects') || '[]');
      if (Array.isArray(saved)) setRecentIds(saved.filter((id) => typeof id === 'string'));
    } catch {}
  }, []);
  useEffect(() => {
    const match = /^\/projects\/([^/?#]+)/.exec(pathname || '');
    if (!match) return;
    setRecentIds((current) => {
      const next = [match[1], ...current.filter((id) => id !== match[1])].slice(0, 4);
      try {
        localStorage.setItem('bitrix-flow-recent-projects', JSON.stringify(next));
      } catch {}
      return next;
    });
  }, [pathname]);

  const sortedProjects = useMemo(
    () =>
      [...projects]
        .sort((left, right) => left.name.localeCompare(right.name, 'ru', { sensitivity: 'base' }))
        .filter((project) =>
          project.name.toLocaleLowerCase('ru').includes(projectQuery.toLocaleLowerCase('ru')),
        ),
    [projects, projectQuery],
  );
  const activeProjects = useMemo(
    () => sortedProjects.filter((project) => !project.isArchived),
    [sortedProjects],
  );
  // Недавние показываем отдельным блоком и только когда не идёт поиск —
  // в результатах поиска порядок должен быть предсказуемым.
  const recentProjects = useMemo(
    () =>
      projectQuery
        ? []
        : recentIds
            .map((id) => activeProjects.find((project) => project.id === id))
            .filter((project): project is (typeof activeProjects)[number] => Boolean(project)),
    [projectQuery, recentIds, activeProjects],
  );

  function getInitials(name: string): string {
    return name
      .split(' ')
      .map((n) => n[0])
      .slice(0, 2)
      .join('')
      .toUpperCase();
  }

  async function createNewProject() {
    if (!projectName.trim()) return;
    if (projectStartDate && projectFinishDate && projectStartDate > projectFinishDate) {
      setCreateError(t('Дата окончания не может быть раньше даты начала.'));
      return;
    }
    setCreating(true);
    setCreateError('');
    try {
      const id = await createProject({
        name: projectName.trim(),
        description: projectDescription.trim(),
        keywords: projectKeywords.trim(),
        startDate: projectStartDate || undefined,
        finishDate: projectFinishDate || undefined,
        visible: projectVisible,
        opened: projectOpened,
        initiatePerms: invitePermissions,
      });
      setProjectName('');
      setProjectDescription('');
      setProjectKeywords('');
      setProjectStartDate('');
      setProjectFinishDate('');
      setProjectVisible(true);
      setProjectOpened(false);
      setInvitePermissions('K');
      setCreateOpen(false);
      setMobileOpen(false);
      router.push(`/projects/${id}`);
    } catch (error) {
      setCreateError(error instanceof Error ? error.message : t('Не удалось создать проект.'));
    } finally {
      setCreating(false);
    }
  }

  async function logout() {
    await fetch('/api/auth/logout', { method: 'POST' });
    try {
      localStorage.removeItem('bitrix-kanban-cache');
      localStorage.removeItem('bitrix_member_id');
      sessionStorage.clear();
    } catch {}
    window.location.assign('/login');
  }

  const projectLinkClass = (active: boolean) =>
    `flex min-h-9 items-center gap-2.5 rounded-ui px-2.5 text-sm transition-colors duration-fast max-sm:min-h-11 ${
      active ? 'bg-surface font-bold text-ink' : 'text-ink-soft hover:bg-surface hover:text-ink'
    }`;

  const SidebarContent = ({ compact }: { compact: boolean }) => (
    // ponytail: w-full + min-w-0 — без этого flex-child растягивается по
    // самому широкому контенту (поиск проектов) и вылезает за w-64 родителя.
    <div className="flex h-full w-full min-w-0 flex-col bg-canvas">
      {/* Logo and collapse */}
      <div
        className={cn(
          'flex h-16 shrink-0 items-center border-b border-line',
          compact ? 'justify-center px-1' : 'justify-between gap-2 px-4',
        )}
      >
        {!compact && <span className="text-lg font-bold tracking-tight text-ink">BitrixFlow</span>}
        {onToggleRail && (
          <IconButton
            label={rail ? t('Развернуть меню') : t('Свернуть меню')}
            variant="ghost"
            size="sm"
            tooltipText=""
            className="max-lg:hidden"
            onClick={onToggleRail}
          >
            {rail ? (
              <PanelLeftOpen size={16} strokeWidth={1.7} />
            ) : (
              <PanelLeftClose size={16} strokeWidth={1.7} />
            )}
          </IconButton>
        )}
      </div>

      {/* Navigation */}
      <nav
        className={cn(
          'flex min-h-0 flex-1 flex-col overflow-y-auto lg:overscroll-contain',
          compact ? 'items-center gap-2 px-1.5 py-3' : 'gap-5 px-3 py-4',
        )}
      >
        <SortableNav
          order={navOrder}
          onReorder={setNavOrder}
          pathname={pathname}
          onNavigate={closeMobile}
          badges={{ '/messenger': chatUnread, '/my-tasks': overdue }}
          alerts={{ '/my-tasks': t('просрочено') }}
          compact={compact}
        />

        {compact ? (
          // В свёрнутом меню проекты остаются значками с инициалами: по названию их не
          // набрать, но видно, в каком проекте ты сейчас, и до любого один клик.
          <div className="flex min-h-0 w-full flex-1 flex-col items-center gap-1 overflow-y-auto pt-1">
            <span className="h-px w-6 shrink-0 bg-line" aria-hidden />
            {activeProjects.map((project) => {
              const active = pathname === `/projects/${project.id}`;
              return (
                <Link
                  key={project.id}
                  href={`/projects/${project.id}`}
                  onClick={closeMobile}
                  aria-current={active ? 'page' : undefined}
                  aria-label={project.name}
                  title={project.name}
                  className={cn(
                    'flex size-9 shrink-0 items-center justify-center rounded-ui text-xs font-bold transition-colors duration-fast',
                    active
                      ? 'bg-surface text-ink'
                      : 'text-ink-soft hover:bg-surface hover:text-ink',
                  )}
                >
                  {getProjectInitials(project.name)}
                </Link>
              );
            })}
            {!isRehydrated || projectsLoading ? <LoadingState compact /> : null}
          </div>
        ) : (
          <div className="flex min-h-64 flex-1 flex-col">
            <div className="mb-2 flex items-center justify-between px-2.5">
              <p className="text-whisper font-bold uppercase tracking-widest text-ink-faint">
                {t('Проекты (')}
                {!isRehydrated || projectsLoading || projectsFailed
                  ? '…'
                  : projects.filter((project) => !project.isArchived).length}
                )
              </p>
              <IconButton
                label={t('Создать проект')}
                variant="ghost"
                size="sm"
                tooltipText=""
                onClick={() => setCreateOpen(true)}
              >
                <Plus size={16} strokeWidth={1.7} />
              </IconButton>
            </div>
            <TextField
              variant="boxed"
              size="sm"
              value={projectQuery}
              onChange={(event) => setProjectQuery(event.target.value)}
              placeholder={t('Найти проект…')}
              aria-label={t('Поиск по проектам')}
              className="mb-2"
            />
            <div
              ref={projectListRef}
              className="min-h-0 flex-1 space-y-0.5 overflow-y-auto pr-1 lg:overscroll-contain"
            >
              {!isRehydrated ? null : projectsLoading ? (
                <LoadingState compact />
              ) : sortedProjects.length > 0 ? (
                <>
                  {/* Задачи вне проектов иначе не увидеть: в Bitrix у них нет
                      ни группы, ни страницы. */}
                  {!projectQuery ? (
                    <Link
                      href={`/projects/${NO_PROJECT_ID}`}
                      onClick={closeMobile}
                      aria-current={pathname === `/projects/${NO_PROJECT_ID}` ? 'page' : undefined}
                      className={projectLinkClass(pathname === `/projects/${NO_PROJECT_ID}`)}
                    >
                      <span
                        className="flex size-5 shrink-0 items-center justify-center rounded-ui bg-surface-2 text-whisper font-bold text-ink-soft"
                        aria-hidden="true"
                      >
                        —
                      </span>
                      <span className="min-w-0 flex-1 truncate">{t(NO_PROJECT_NAME)}</span>
                    </Link>
                  ) : null}
                  {recentProjects.length > 1 ? (
                    <>
                      <p className="px-2.5 pt-1 pb-0.5 text-whisper font-bold uppercase tracking-widest text-ink-faint">
                        {t('Недавние')}
                      </p>
                      {recentProjects.map((project) => {
                        const active = pathname === `/projects/${project.id}`;
                        return (
                          <Link
                            key={`recent-${project.id}`}
                            href={`/projects/${project.id}`}
                            onClick={closeMobile}
                            aria-current={active ? 'page' : undefined}
                            className={projectLinkClass(active)}
                          >
                            <span
                              className="flex size-5 shrink-0 items-center justify-center rounded-ui bg-surface-2 text-whisper font-bold text-ink-soft"
                              aria-hidden="true"
                            >
                              {getInitials(project.name)}
                            </span>
                            <span className="truncate" title={project.name}>
                              {project.name}
                            </span>
                          </Link>
                        );
                      })}
                      <Separator className="my-1" />
                    </>
                  ) : null}
                  {activeProjects.map((project) => {
                    const active = pathname === `/projects/${project.id}`;
                    return (
                      <Link
                        key={project.id}
                        href={`/projects/${project.id}`}
                        onClick={() => setMobileOpen(false)}
                        aria-current={active ? 'page' : undefined}
                        className={projectLinkClass(active)}
                      >
                        <span
                          className="flex size-5 shrink-0 items-center justify-center rounded-ui bg-surface-2 text-whisper font-bold text-ink-soft"
                          aria-hidden="true"
                        >
                          {getProjectInitials(project.name)}
                        </span>
                        <span className="min-w-0 flex-1 truncate">{project.name}</span>
                      </Link>
                    );
                  })}
                </>
              ) : projectsFailed ? (
                <div
                  role="alert"
                  className="flex items-center justify-between gap-2 px-2.5 py-1.5 text-xs"
                >
                  <span className="text-danger-text">{t('Не удалось загрузить проекты')}</span>
                  <Button variant="quiet" size="sm" onClick={() => void loadProjects(true)}>
                    {t('Повторить')}
                  </Button>
                </div>
              ) : (
                <div className="px-2.5 py-1.5 text-xs text-ink-faint">{t('Нет проектов')}</div>
              )}
            </div>
            {/* Архивные проекты в меню не показываем: они остаются на главной
                (фильтр «Архив») и по прямой ссылке на проект. */}
          </div>
        )}
      </nav>

      {/* User — двухстрочный бар: имя сверху, действия снизу */}
      {/* Подвал одной строкой: имя открывает панель с оформлением, языком, учётками и
          выходом. Четыре строки настроек раньше занимали место, которого не хватало проектам. */}
      {/* relative здесь, а у панелей static: обе открываются от края всего подвала, то есть
          сразу справа от меню, а не поверх списка проектов. */}
      <div className={cn('relative border-t border-line', compact ? 'p-1.5' : 'p-2')}>
        <div className={cn('flex items-center gap-1', compact && 'flex-col')}>
          <Popover
            placement={wide ? 'right' : 'top'}
            align="end"
            className={cn('min-w-0', wide ? 'static' : '', compact ? 'w-full' : 'flex-1')}
            trigger={
              <button
                type="button"
                className={cn(
                  'flex min-h-11 min-w-0 items-center rounded-ui text-left transition-colors duration-fast hover:bg-surface',
                  compact ? 'w-full justify-center' : 'w-full gap-2.5 px-1.5',
                )}
              >
                {photo && failedPhoto !== photo ? (
                  <img
                    src={photo}
                    alt=""
                    className="size-8 shrink-0 rounded-full object-cover"
                    onError={() => setFailedPhoto(photo)}
                  />
                ) : (
                  <span
                    aria-hidden="true"
                    className="flex size-8 shrink-0 items-center justify-center rounded-full bg-surface-2 text-xs font-bold text-ink"
                  >
                    {currentUser.id ? getInitials(currentUser.name) : '…'}
                  </span>
                )}
                {/* «Не определён» пугал, пока профиль просто грузился. */}
                {!compact && (
                  <span className="min-w-0 flex-1 truncate text-sm font-medium text-ink">
                    {currentUser.id ? currentUser.name : '…'}
                  </span>
                )}
                {/* Имя кнопки начинается с видимого имени человека: голосовой ввод ищет
                    кнопку по тому, что видно на экране. */}
                <span className="sr-only">
                  {currentUser.id ? `${currentUser.name}. ` : ''}
                  {t('Профиль и настройки')}
                </span>
                {/* Стрелка показывает, куда откроется панель. */}
                {!compact &&
                  (wide ? (
                    <ChevronRight size={14} strokeWidth={1.7} className="shrink-0 text-ink-muted" />
                  ) : (
                    <ChevronUp size={14} strokeWidth={1.7} className="shrink-0 text-ink-muted" />
                  ))}
              </button>
            }
          >
            <div className="flex flex-col gap-3">
              <ThemeSwitcher>
                <LanguageSwitcher />
              </ThemeSwitcher>
              <Separator />
              {isAdmin && (
                <Link
                  href="/admin"
                  onClick={closeMobile}
                  className="flex min-h-9 items-center gap-2 rounded-ui px-2 text-sm text-ink-soft hover:bg-surface-2 hover:text-ink max-sm:min-h-11"
                >
                  <Activity size={16} strokeWidth={1.7} />
                  {t('Админка')}
                </Link>
              )}
              {isAdmin && (
                <Link
                  href="/accounts"
                  onClick={closeMobile}
                  className="flex min-h-9 items-center gap-2 rounded-ui px-2 text-sm text-ink-soft hover:bg-surface-2 hover:text-ink max-sm:min-h-11"
                >
                  <Users size={16} strokeWidth={1.7} />
                  {t('Учётные записи')}
                </Link>
              )}
              {isAdmin && (
                <Link
                  href="/settings"
                  onClick={closeMobile}
                  className="flex min-h-9 items-center gap-2 rounded-ui px-2 text-sm text-ink-soft hover:bg-surface-2 hover:text-ink max-sm:min-h-11"
                >
                  <Settings size={16} strokeWidth={1.7} />
                  {t('Настройки')}
                </Link>
              )}
              <button
                type="button"
                onClick={() => void logout()}
                className="flex min-h-9 items-center gap-2 rounded-ui px-2 text-left text-sm text-ink-soft hover:bg-surface-2 hover:text-ink max-sm:min-h-11"
              >
                <LogOut size={16} strokeWidth={1.7} />
                {t('Выйти')}
              </button>
            </div>
          </Popover>
          <Notifications
            placement={wide ? 'right' : 'bottom'}
            align="end"
            className={wide ? 'static' : undefined}
          />
        </div>
      </div>
    </div>
  );

  return (
    <>
      {/* Mobile navigation opens separately from page headers, so it never
          competes with a close button or project actions. */}
      {/* Обёртка fixed, а не сама кнопка: подсказка кнопки это строчный span, и в потоке
          страницы он занимал пустую строку в 24 px над всем содержимым. */}
      <Drawer
        open={mobileOpen}
        onClose={() => setMobileOpen(false)}
        side="bottom"
        title={t('Меню')}
        // Шторка снизу, выше нижней навигации: пальцу не надо тянуться к левому краю.
        className="h-[85dvh] p-0 pb-[env(safe-area-inset-bottom)] lg:hidden [&>h2]:sr-only"
      >
        <div id={mobileMenuId} className="h-full">
          {mobileOpen && SidebarContent({ compact: false })}
        </div>
      </Drawer>

      {/* Desktop sidebar */}
      {/* Постоянное меню — с 1024px: на планшете в портрете 256px съедали доску. */}
      {/* Выше шапки страниц (z-menu): панель уведомлений выходит за край сайдбара и иначе пряталась под ними. */}
      {wide && (
        <aside className="fixed inset-y-0 left-0 z-[45] hidden h-screen w-[var(--sidebar-w,16rem)] border-r border-line bg-canvas transition-[width] duration-fast lg:flex">
          {SidebarContent({ compact: rail })}
        </aside>
      )}

      {/* Нижняя навигация по Material: пять целей, подпись у каждой, 56px высоты и отступ под
          жестовую панель. Раньше меню было одной плавающей кнопкой, и до сообщений или
          задач надо было открывать панель. */}
      <nav
        aria-label={t('Основная навигация')}
        className="fixed inset-x-0 bottom-0 z-menu flex border-t border-line bg-canvas pb-[env(safe-area-inset-bottom)] lg:hidden"
      >
        {BOTTOM_NAV.map(({ href, label, Icon }) => {
          const active = href === '/' ? pathname === '/' : pathname.startsWith(href);
          const badge =
            (href === '/messenger' ? chatUnread : href === '/my-tasks' ? overdue : 0) || 0;
          return (
            <Link
              key={href}
              href={href}
              aria-current={active ? 'page' : undefined}
              className={cn(
                'relative flex min-h-14 min-w-0 flex-1 touch-manipulation select-none flex-col items-center justify-center gap-0.5 px-0.5 text-[10px] leading-none outline-none [-webkit-tap-highlight-color:transparent] focus-visible:bg-surface active:bg-surface',
                active ? 'font-bold text-ink' : 'text-ink-soft',
              )}
            >
              <span
                className={cn(
                  'relative flex h-7 w-14 items-center justify-center rounded-full transition-colors duration-fast',
                  active ? 'bg-surface-2' : '',
                )}
              >
                <Icon size={20} strokeWidth={1.7} aria-hidden />
                {badge > 0 && (
                  <span
                    aria-hidden
                    className="absolute right-2.5 top-0 min-w-4 rounded-full bg-danger px-1 text-center text-[10px] font-bold leading-4 text-canvas"
                  >
                    {unreadBadge(badge)}
                  </span>
                )}
              </span>
              <span className="max-w-full truncate">{t(label)}</span>
            </Link>
          );
        })}
        <button
          type="button"
          aria-label={t('Открыть меню')}
          aria-expanded={mobileOpen}
          aria-controls={mobileOpen ? mobileMenuId : undefined}
          onClick={() => setMobileOpen(!mobileOpen)}
          className="flex min-h-14 min-w-0 flex-1 touch-manipulation select-none flex-col items-center justify-center gap-0.5 px-0.5 text-[10px] leading-none text-ink-soft outline-none [-webkit-tap-highlight-color:transparent] focus-visible:bg-surface"
        >
          <span
            className={cn(
              'flex h-7 w-14 items-center justify-center rounded-full',
              mobileOpen ? 'bg-surface-2' : '',
            )}
          >
            <Menu size={20} strokeWidth={1.7} aria-hidden />
          </span>
          <span>{t('Меню')}</span>
        </button>
      </nav>

      <Modal
        open={createOpen}
        onClose={() => {
          setCreateOpen(false);
        }}
        title={t('Новый проект')}
        size="lg"
        footer={
          <>
            <Button variant="secondary" onClick={() => setCreateOpen(false)} disabled={creating}>
              {t('Отмена')}
            </Button>
            <Button
              onClick={() => void createNewProject()}
              disabled={!projectName.trim() || creating}
              loading={creating}
            >
              {t('Создать проект')}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <TextField
            label={t('Название проекта')}
            variant="boxed"
            value={projectName}
            onChange={(event) => setProjectName(event.target.value)}
            placeholder={t('Например, Запуск нового продукта')}
            autoFocus
          />
          <TextArea
            label={t('Описание')}
            variant="boxed"
            value={projectDescription}
            onChange={(event) => setProjectDescription(event.target.value)}
            placeholder={t('Цель, контекст и ожидаемый результат')}
            rows={3}
          />
          <TextField
            label={t('Ключевые слова')}
            variant="boxed"
            value={projectKeywords}
            onChange={(event) => setProjectKeywords(event.target.value)}
            placeholder={t('Например, запуск, mobile, клиент')}
            hint={t('Разделяйте слова запятыми.')}
          />
          <div className="grid gap-3 sm:grid-cols-2">
            <DateField
              label={t('Дата начала')}
              variant="boxed"
              value={projectStartDate}
              onChange={setProjectStartDate}
            />
            <DateField
              label={t('Дата окончания')}
              variant="boxed"
              value={projectFinishDate}
              onChange={setProjectFinishDate}
            />
          </div>
          <div className="flex flex-col gap-3 rounded-ui border border-line p-3">
            <Checkbox
              checked={projectVisible}
              onChange={(event) => setProjectVisible(event.target.checked)}
            >
              {t('Показывать проект в общем списке')}
            </Checkbox>
            <Checkbox
              checked={projectOpened}
              onChange={(event) => setProjectOpened(event.target.checked)}
            >
              {t('Разрешить свободное вступление')}
            </Checkbox>
            <SelectField
              label={t('Кто может приглашать участников')}
              variant="boxed"
              value={invitePermissions}
              onChange={(event) => setInvitePermissions(event.target.value as 'A' | 'E' | 'K')}
              options={[
                { value: 'A', label: t('Только владелец') },
                { value: 'E', label: t('Владелец и модераторы') },
                { value: 'K', label: t('Все участники') },
              ]}
            />
          </div>
          {createError ? <Notice tone="danger">{createError}</Notice> : null}
        </div>
      </Modal>
    </>
  );
}

// Счётчик просрочек портала, тот же, что Битрикс показывает в «Моих задачах». Перечитываем
// при переходах и раз в пять минут: событий об изменении счётчика портал не шлёт.
function useOverdueCount(pathname: string) {
  const [count, setCount] = useState<number | undefined>(undefined);
  const loadedAt = useRef(0);
  useEffect(() => {
    let cancelled = false;
    const load = () => {
      loadedAt.current = Date.now();
      void fetchTaskCounters()
        .then((counters) => !cancelled && setCount(counters.expired))
        .catch(() => {});
    };
    // Счётчик живёт в портале: вызов на каждый переход по меню стоил до секунды на экран.
    // После правки задачи переход через минуту уже покажет свежую цифру.
    // Первый вызов чуть позже: он стартовал одновременно с доской и отбирал main thread.
    const first =
      Date.now() - loadedAt.current > 60_000 ? window.setTimeout(load, 1500) : undefined;
    const timer = window.setInterval(load, 5 * 60_000);
    return () => {
      cancelled = true;
      window.clearTimeout(first);
      window.clearInterval(timer);
    };
  }, [pathname]);
  return count;
}
