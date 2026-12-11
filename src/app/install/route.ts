import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/mongo';
import { EN } from '@/lib/i18n-en';
import { getProtectedMemberId } from '@/lib/portal';

const APP_URL = process.env.BITRIX24_APP_URL || 'https://bitrix-flow.duckdns.org';

// Путь первоначальной установки - Битрикс24 перенаправляет сюда когда
// пользователь устанавливает приложение. Содержит auth токен в URL.
export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);

  const member_id = searchParams.get('member_id');
  const auth = searchParams.get('AUTH');
  const domain = searchParams.get('DOMAIN');
  const requestedLang = searchParams.get('lang') || searchParams.get('LANG');
  const lang = requestedLang?.toLowerCase().startsWith('en') ? 'en' : 'ru';
  const app_sid = searchParams.get('APP_SID');

  console.log('[INSTALL]', { member_id, domain, lang });

  // Если есть auth - сохраняем и редиректим в приложение
  if (member_id && auth) {
    // Адрес публичный: после первой установки он ничего не пишет. Иначе запрос со своим
    // member_id подменил бы портал приложения (берётся самый свежий токен), а с чужим
    // AUTH испортил бы токен фоновой синхронизации. Переустановка идёт через OAuth.
    if (await getProtectedMemberId())
      return NextResponse.redirect(
        `${process.env.BITRIX24_APP_URL || 'https://bitrix-flow.duckdns.org'}/`,
      );
    try {
      const db = await getDb();
      const realDomain = domain && !domain.includes('bitrix.info') ? domain : 'eora.bitrix24.ru';
      await db.collection('user_tokens').updateOne(
        { member_id },
        {
          $set: {
            member_id,
            access_token: auth,
            domain: realDomain,
            lang,
            app_sid,
            application_token: searchParams.get('APPLICATION_TOKEN') || undefined,
            scope: 'tasks,sonet_group,user,calendar,im,note',
            updated_at: new Date(),
            installed_at: new Date(),
          },
        },
        { upsert: true },
      );
    } catch (err) {
      console.error('Save install error:', err);
    }

    const APP_URL = process.env.BITRIX24_APP_URL || 'https://bitrix-flow.duckdns.org';
    return NextResponse.redirect(`${APP_URL}/?install=success&member_id=${member_id}`);
  }

  // Если нет auth - показываем страницу установки
  return new NextResponse(getInstallHtml(domain || '', lang), {
    status: 200,
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  });
}

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (char) => {
    const entities: Record<string, string> = {
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    };
    return entities[char];
  });
}

function getInstallHtml(domain: string, lang: 'ru' | 'en') {
  // Язык страницы известен из запроса, поэтому словарь читаем напрямую: глобальный
  // язык t() общий для серверных рендеров и не подходит для параллельных запросов.
  const text = (key: string) => (lang === 'en' ? EN[key] || key : key);
  return `<!DOCTYPE html>
<html lang="${lang}">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${text('BitrixFlow: установка')}</title>
  <style>
    /* Палитра и радиусы — из набора @monos/ui (грувбокс, светлая): бумага,
       одна чернильная гарнитура, один радиус. */
    :root {
      --bg: #fbf1c7;
      --surface: #ebdbb2;
      --surface-2: #d5c4a1;
      --ink: #3c3836;
      --ink-soft: #5b5149;
      --line: #d5c4a1;
      --accent: #2f595b;
      --success: #55550e;
      --radius: 6px;
      --shadow: rgba(0,0,0,0.03);
    }
    @media (prefers-color-scheme: dark) {
      :root {
        --bg: #282828;
        --surface: #3c3836;
        --surface-2: #504945;
        --ink: #ebdbb2;
        --ink-soft: #bdae93;
        --line: #504945;
        --accent: #8ec07c;
        --success: #b8bb26;
        --shadow: rgba(0,0,0,0.3);
      }
    }
    body { font-family: 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace; background: var(--bg); color: var(--ink); min-height: 100dvh; display: flex; align-items: center; justify-content: center; margin: 0; padding: 20px; }
    .card { background: var(--surface); border: 1px solid var(--line); border-radius: var(--radius); padding: 40px; box-shadow: 0 1px 2px var(--shadow); max-width: 480px; width: 100%; text-align: center; }
    .icon { width: 64px; height: 64px; margin: 0 auto 20px; background: var(--surface-2); color: var(--ink); border-radius: var(--radius); display: flex; align-items: center; justify-content: center; }
    .icon svg { width: 32px; height: 32px; fill: currentColor; }
    h1 { margin: 0 0 8px; font-size: 1.625rem; color: var(--ink); }
    .domain { color: var(--ink-soft); font-size: 1rem; margin-bottom: 24px; }
    p { color: var(--ink-soft); line-height: 1.6; margin-bottom: 24px; }
    .features { text-align: left; background: var(--surface-2); padding: 16px; border-radius: var(--radius); }
    .features li { padding: 6px 0; color: var(--ink-soft); font-size: 1rem; list-style: none; }
    .features li::before { content: "✓ "; color: var(--success); font-weight: bold; margin-right: 6px; }
  </style>
</head>
<body>
  <main class="card">
    <div class="icon">
      <svg viewBox="0 0 24 24"><path d="M3 3h7v7H3V3zm11 0h7v7h-7V3zm0 11h7v7h-7v-7zM3 14h7v7H3v-7z"/></svg>
    </div>
    <h1>BitrixFlow</h1>
    ${domain ? `<p class="domain">${escapeHtml(domain)}</p>` : ''}
    <p>${text('Современный интерфейс управления проектами в стиле Asana для Битрикс24')}</p>
    <ul class="features">
      ${[
        'Канбан-доска с реальной синхронизацией',
        'Все этапы проекта отображаются',
        'Учёт времени и оценка задач',
        'Комментарии в реальном времени',
        'Обновления в реальном времени через SSE',
      ]
        .map((feature) => `<li>${text(feature)}</li>`)
        .join('')}
    </ul>
  </main>
</body>
</html>`;
}
