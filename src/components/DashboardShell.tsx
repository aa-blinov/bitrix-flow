'use client';
import Sidebar from '@/components/Sidebar';
import KeyboardShortcuts from '@/components/KeyboardShortcuts';
import dynamic from 'next/dynamic';
import ConnectionStatus from '@/components/ConnectionStatus';
import UpdateNotice from '@/components/UpdateNotice';
import { useKanbanStore } from '@/store/kanban';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useSSE } from '@/hooks/useSSE';
import { useKeyboardOpen } from '@/hooks/useKeyboardOpen';
import { primeDialogs } from '@/components/messenger/dialog-cache';
import { Button } from '@/components/monos/Button';
import { Notice } from '@/components/monos/Notice';
import LoadingState from '@/components/LoadingState';
import { t } from '@/lib/i18n';

const CommandPalette = dynamic(() => import('@/components/CommandPalette'), { ssr: false });
const QuickCreateTask = dynamic(() => import('@/components/QuickCreateTask'), { ssr: false });

export default function DashboardShell({
  children,
  isAdmin,
}: {
  children: React.ReactNode;
  isAdmin: boolean;
}) {
  const rehydrate = useKanbanStore((s) => s.rehydrateFromStorage);
  const setMemberId = useKanbanStore((s) => s.setMemberId);
  const memberId = useKanbanStore((s) => s.memberId);
  const selectedProjectId = useKanbanStore((s) => s.selectedProjectId);
  const [connectionState, setConnectionState] = useState<'checking' | 'ready' | 'error'>(
    'checking',
  );
  const [connectionAttempt, setConnectionAttempt] = useState(0);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [quickCreateOpen, setQuickCreateOpen] = useState(false);

  // Тяжёлые окна не должны грузиться и гидратироваться на каждом экране.
  // Обработчики остаются в оболочке, а сами компоненты появляются только по действию.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setCommandPaletteOpen((value) => !value);
      }
    };
    const onQuickCreate = () => setQuickCreateOpen(true);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('bitrixflow:quick-create', onQuickCreate);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('bitrixflow:quick-create', onQuickCreate);
    };
  }, []);

  // Кеш проектов и пользователя поднимаем до первой отрисовки: иначе сайдбар успевал
  // нарисовать «Нет проектов», потом крутилку и только потом список, и подвал прыгал.
  useLayoutEffect(() => {
    rehydrate();

    const urlParams = new URLSearchParams(window.location.search);
    const memberIdFromUrl = urlParams.get('member_id');
    const memberIdFromStorage = localStorage.getItem('bitrix_member_id');

    if (memberIdFromUrl) {
      setMemberId(memberIdFromUrl);
    } else if (memberIdFromStorage) {
      setMemberId(memberIdFromStorage);
    }
  }, [rehydrate, setMemberId]);

  const pathname = usePathname();
  const router = useRouter();
  const isConnectionPage = pathname === '/connect' || pathname === '/connection-help';

  // Чаты загружаем заранее, когда браузер свободен: список отдаёт портал за полсекунду, и
  // первый вход в «Сообщения» начинался с пустой колонки.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const run = () => primeDialogs();
      if ('requestIdleCallback' in window) window.requestIdleCallback(run, { timeout: 5000 });
      else run();
    }, 3000);
    return () => window.clearTimeout(timer);
  }, []);

  // Проверять подключение на каждой смене маршрута незачем: ответ один и тот
  // же, а запрос уходил по три раза за одно открытие проекта. После сбоя флаг
  // не ставим, чтобы повтор действительно ушёл на сервер.
  const connectionChecked = useRef(false);
  useEffect(() => {
    if (isConnectionPage || connectionChecked.current) return;
    let cancelled = false;
    let storedMemberId = '';
    try {
      storedMemberId = localStorage.getItem('bitrix_member_id') || '';
    } catch {}
    setConnectionState('checking');

    const check = async () => {
      const response = await fetch('/api/oauth/check', {
        headers: { 'X-Member-Id': storedMemberId },
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) throw new Error(`HTTP_${response.status}`);
      const data = await response.json();
      if (cancelled) return;

      if (data.session === false) {
        connectionChecked.current = true;
        setConnectionState('ready');
        router.replace('/login');
        return;
      }
      if (data.error) throw new Error(data.error);
      if (data.connected) {
        // Единственный надёжный источник member_id: сессия. В localStorage он
        // появляется только после OAuth-редиректа, а без него молчали и
        // уведомления, и подписка на события.
        if (!data.member_id) throw new Error('MEMBER_ID_MISSING');
        setMemberId(data.member_id);
        connectionChecked.current = true;
        setConnectionState('ready');
        return;
      }
      if (data.session === true) {
        connectionChecked.current = true;
        setConnectionState('ready');
        const next = `${window.location.pathname}${window.location.search}`;
        router.replace(`/connect?next=${encodeURIComponent(next)}`);
        return;
      }
      throw new Error('INVALID_CONNECTION_RESPONSE');
    };

    void check().catch(() => {
      if (!cancelled) setConnectionState('error');
    });
    return () => {
      cancelled = true;
    };
  }, [isConnectionPage, router, setMemberId, connectionAttempt]);

  const retryConnection = () => {
    connectionChecked.current = false;
    setConnectionState('checking');
    setConnectionAttempt((attempt) => attempt + 1);
  };
  const connectionBlocked = !isConnectionPage && !memberId && connectionState === 'error';
  const connectionWaiting = !isConnectionPage && !memberId && connectionState === 'checking';

  // Свёрнутое меню это личная настройка браузера, как порядок пунктов: на сервере её негде
  // хранить. Читаем после монтирования, поэтому первая отрисовка всегда широкая.
  const [rail, setRail] = useState(false);
  useEffect(() => {
    try {
      setRail(localStorage.getItem('bitrix-flow-sidebar-rail') === '1');
    } catch {}
  }, []);
  const toggleRail = () => {
    setRail((current) => {
      const next = !current;
      try {
        localStorage.setItem('bitrix-flow-sidebar-rail', next ? '1' : '0');
      } catch {}
      return next;
    });
  };

  // С открытой клавиатурой таб-бар спрятан (Sidebar), и отступ под него не нужен:
  // композер мессенджера и липкие панели встанут вплотную к клавиатуре.
  const keyboardOpen = useKeyboardOpen();
  useEffect(() => {
    const root = document.documentElement;
    if (keyboardOpen) root.style.setProperty('--bottom-nav', '0px');
    else root.style.removeProperty('--bottom-nav');
    return () => {
      root.style.removeProperty('--bottom-nav');
    };
  }, [keyboardOpen]);

  // Список сам перезапрашивает открытую страницу. Раньше здесь грузилась первая
  // полусотня задач и заменяла стор: строки других страниц и сортировок не
  // обновлялись, а своя инлайн-правка на экране откатывалась к старому значению.
  useSSE(memberId, (event) => {
    if (event?.type === 'tasks-changed') useKanbanStore.getState().bumpTasksVersion();
  });

  return (
    <div
      className="min-h-dvh bg-canvas"
      style={{ '--sidebar-w': rail ? '4.5rem' : '16rem' } as React.CSSProperties}
      suppressHydrationWarning
    >
      <a
        href="#main-content"
        className="sr-only z-modal rounded-ui bg-ink px-4 py-2 text-sm font-bold text-canvas focus:not-sr-only focus:fixed focus:left-4 focus:top-4"
      >
        {t('Перейти к содержимому')}
      </a>
      <Sidebar isAdmin={isAdmin} rail={rail} onToggleRail={toggleRail} />
      {/* Кнопка меню висит над контентом: снизу оставляем место, иначе она
          перекрывает последнюю карточку списка. */}
      <KeyboardShortcuts />
      {commandPaletteOpen && <CommandPalette open onOpenChange={setCommandPaletteOpen} />}
      {quickCreateOpen && (
        <QuickCreateTask
          defaultProjectId={selectedProjectId || undefined}
          discoveryStatus={pathname === '/discovery' ? 'initiative' : undefined}
          open
          onOpenChange={setQuickCreateOpen}
          hideButton
        />
      )}
      <ConnectionStatus />
      <UpdateNotice />
      <main
        id="main-content"
        tabIndex={-1}
        aria-busy={connectionWaiting || undefined}
        className="min-h-dvh pb-[var(--bottom-nav)] transition-[padding] duration-fast focus:outline-none lg:pb-0 lg:pl-[var(--sidebar-w,16rem)]"
      >
        {connectionState === 'error' && !isConnectionPage && (
          <div className="mx-auto max-w-6xl px-4 pt-4 sm:px-8">
            <Notice tone="danger">
              {t('Не удалось проверить подключение к Битриксу.')}{' '}
              <Button size="sm" variant="text" onClick={retryConnection}>
                {t('Повторить')}
              </Button>
            </Notice>
          </div>
        )}
        {connectionBlocked ? null : connectionWaiting ? <LoadingState /> : children}
      </main>
    </div>
  );
}
