import type { Metadata, Viewport } from 'next';
import './globals.css';
import { IBM_Plex_Sans, JetBrains_Mono } from 'next/font/google';
import { cn } from '@/lib/utils';
import { ToastProvider } from '@/components/monos/toast';
import { ConfirmProvider } from '@/components/monos/confirm-dialog';
import { ThemeProvider } from '@/components/monos/theme';
import LocaleProvider from '@/components/LocaleProvider';
import PwaRegister from '@/components/PwaRegister';

// JetBrains Mono — моноширина набора @monos/ui (код и цифры), IBM Plex Sans — интерфейс.
// Обе подгружаются с кириллицей, потому что интерфейс приложения русский.
const jetbrains = JetBrains_Mono({
  subsets: ['latin', 'cyrillic'],
  variable: '--font-jetbrains',
  display: 'swap',
});

// Интерфейс рисуется пропорциональным sans, как в Linear: на мелких размерах он
// читается заметно чётче моноширины. Моноширина остаётся коду и цифрам.
const plexSans = IBM_Plex_Sans({
  subsets: ['latin', 'cyrillic'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-plex',
  display: 'swap',
});

export const metadata: Metadata = {
  // %s подставляет заголовок страницы: вкладки перестают быть одинаковыми.
  title: { default: 'BitrixFlow', template: '%s — BitrixFlow' },
  description: 'BitrixFlow — управление задачами, проектами и процессами Bitrix24.',
  applicationName: 'BitrixFlow',
  // Данные портала за логином: поисковикам тут делать нечего.
  robots: { index: false, follow: false },
  formatDetection: { telephone: false },
  appleWebApp: { capable: true, title: 'BitrixFlow', statusBarStyle: 'default' },
  icons: { apple: '/apple-touch-icon.png' },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  // Под вырез и жестовую панель: отступы берутся из env(safe-area-inset-*).
  viewportFit: 'cover',
  // Клавиатура сжимает layout viewport (Android Chrome): dvh-раскладка уменьшается
  // вместе с видимой зоной, и композер/диалоги остаются над клавиатурой, а не под ней.
  // Без этого режим resizes-visual клал клавиатуру поверх вёрстки.
  interactiveWidget: 'resizes-content',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#fbf1c7' },
    { media: '(prefers-color-scheme: dark)', color: '#282828' },
  ],
  // Зум не блокируем: maximum-scale=1 ломает увеличение текста на телефоне
  // (WCAG 1.4.4) и ничего не давало взамен.
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="ru"
      className={cn('font-ui', jetbrains.variable, plexSans.variable)}
      suppressHydrationWarning
    >
      <body className="h-full antialiased">
        {/* Тема ставится до первой отрисовки, иначе страница моргает белым.
            Набор из @monos/ui различает палитру и режим атрибутами
            `[data-theme]` и `[data-mode]`. */}
        <script
          dangerouslySetInnerHTML={{
            __html: `(() => { try {
              const saved = localStorage.getItem('bitrix-flow-theme');
              const prefersDark = matchMedia('(prefers-color-scheme: dark)').matches;
              let theme = 'gruvbox';
              let mode = prefersDark ? 'dark' : 'light';
              if (saved) {
                const parts = saved.split(':');
                if (parts[0] && parts[0] !== 'mode') theme = parts[0];
                if (parts[1] === 'dark' || parts[1] === 'light') mode = parts[1];
                // 'auto' и старые записи без режима остаются системными.
                else if (saved === 'dark' || saved === 'light') mode = saved;
              }
              const el = document.documentElement;
              el.setAttribute('data-theme', theme);
              el.setAttribute('data-mode', mode);
              if (localStorage.getItem('bitrix-flow-dashboards-intro'))
                el.setAttribute('data-dashboards-intro', 'hidden');
            } catch {} })()`,
          }}
        />
        {/* Английский включается после монтирования (LocaleProvider), а до этого страница
            спрятана, чтобы не мелькал русский. Если скрипт не отработает, через три секунды
            страница откроется как есть. */}
        <script
          dangerouslySetInnerHTML={{
            __html: `(() => { try {
              const saved = /(?:^|; )bitrix-flow-locale=(en|ru)/.exec(document.cookie)?.[1];
              const lang = saved || ((navigator.language || '').toLowerCase().startsWith('en') ? 'en' : 'ru');
              if (lang === 'en') {
                const el = document.documentElement;
                el.setAttribute('data-locale-pending', '');
                setTimeout(() => el.removeAttribute('data-locale-pending'), 3000);
              }
            } catch {} })()`,
          }}
        />
        <PwaRegister />
        <LocaleProvider>
          <ThemeProvider>
            <ToastProvider>
              <ConfirmProvider>{children}</ConfirmProvider>
            </ToastProvider>
          </ThemeProvider>
        </LocaleProvider>
      </body>
    </html>
  );
}
