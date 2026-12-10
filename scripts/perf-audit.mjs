// Замер производительности всех экранов на локальной сборке с моками.
// Запуск: node scripts/perf-audit.mjs [baseUrl]
// Печатает таблицу по каждому маршруту: время до данных, LCP, длинные задачи,
// сколько JS приехало и сколько узлов в DOM. Нужен для поиска тяжёлых экранов,
// а не для CI: цифры зависят от машины, поэтому порогов здесь нет.
import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';

const base = process.argv[2] || 'http://127.0.0.1:3122';
// Телефон это главный сценарий: 4x замедление процессора повторяет средний
// Android и показывает длинные задачи, которых на десктопе не видно.
const CPU = Number(process.env.PERF_CPU || 1);
const MOBILE = process.env.PERF_MOBILE === '1';
const state = JSON.parse(readFileSync('tests/.auth/state-0.json', 'utf8'));

const PROJECT = '/projects/10';
const ROUTES = [
  '/',
  '/my-tasks',
  '/all-tasks',
  '/sprints',
  '/my-plan',
  '/delivery',
  '/discovery',
  '/releases',
  '/rnd',
  '/roadmap',
  '/wiki',
  '/templates',
  '/analytics',
  '/dashboards',
  '/projects-summary',
  '/project-status',
  '/team-workload',
  '/notifications',
  '/messenger',
  '/search',
  '/reports/plan-fact',
  '/reports/deadlines',
  '/reports/throughput',
  '/reports/defects',
  '/reports/timesheets',
  '/reports/stale',
  '/reports/shifts',
  '/reports/untracked',
  '/reports/client',
  '/settings',
  '/admin',
  '/accounts',
  '/projects/10',
  '/projects/10?view=grid',
  '/projects/10?view=deadlines',
  '/projects/10?view=calendar',
  '/projects/10?view=gantt',
  '/projects/10?view=feed',
];

const INIT = () => {
  window.__perf = { lcp: 0, long: [], cls: 0 };
  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) window.__perf.lcp = entry.startTime;
    }).observe({ type: 'largest-contentful-paint', buffered: true });
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries())
        window.__perf.long.push({ start: entry.startTime, duration: entry.duration });
    }).observe({ type: 'longtask', buffered: true });
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries())
        if (!entry.hadRecentInput) window.__perf.cls += entry.value;
    }).observe({ type: 'layout-shift', buffered: true });
  } catch {}
};

async function measure(page, route) {
  await page.goto(`${base}${route}`, { waitUntil: 'load', timeout: 60_000 });
  // Ждём, пока экран догрузит данные: сеть затихает, но не дольше 8 с.
  await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
  const data = await page.evaluate(() => {
    const nav = performance.getEntriesByType('navigation')[0] || {};
    const paints = Object.fromEntries(
      performance.getEntriesByType('paint').map((e) => [e.name, e.startTime]),
    );
    const resources = performance.getEntriesByType('resource');
    const jsBytes = resources
      .filter((entry) => /\.js(\?|$)/.test(entry.name))
      .reduce((sum, entry) => sum + (entry.encodedBodySize || 0), 0);
    const longTasks = window.__perf.long;
    // Самый долгий запрос экрана: серверная работа важнее размера бандла, когда
    // база вырастает, а код тот же.
    const api = resources
      .filter((entry) => entry.name.includes('/api/') && !entry.name.includes('/api/events'))
      .map((entry) => ({ path: new URL(entry.name).pathname, ms: Math.round(entry.duration) }))
      .sort((a, b) => b.ms - a.ms);
    return {
      apiMs: api[0]?.ms ?? 0,
      apiPath: api[0]?.path ?? '',
      ttfb: Math.round(nav.responseStart || 0),
      dcl: Math.round(nav.domContentLoadedEventEnd || 0),
      load: Math.round(nav.loadEventEnd || 0),
      fcp: Math.round(paints['first-contentful-paint'] || 0),
      lcp: Math.round(window.__perf.lcp || 0),
      longMs: Math.round(longTasks.reduce((sum, item) => sum + item.duration, 0)),
      longCount: longTasks.length,
      cls: Math.round((window.__perf.cls || 0) * 1000) / 1000,
      jsKiB: Math.round(jsBytes / 1024),
      requests: resources.length + 1,
      nodes: document.getElementsByTagName('*').length,
    };
  });
  return data;
}

const browser = await chromium.launch(process.env.CI ? {} : { channel: 'chrome' });

// Свой контекст на маршрут: кэш браузера иначе показывал бы нули в размере JS,
// и понять, сколько реально тянет экран, было бы нельзя.
async function coldPage() {
  const context = await browser.newContext({
    baseURL: base,
    storageState: state,
    ...(MOBILE
      ? {
          viewport: { width: 412, height: 915 },
          isMobile: true,
          hasTouch: true,
          deviceScaleFactor: 2,
        }
      : { viewport: { width: 1440, height: 900 } }),
    locale: 'ru-RU',
    timezoneId: 'Europe/Moscow',
  });
  await context.addInitScript(INIT);
  const page = await context.newPage();
  if (CPU > 1) {
    const session = await context.newCDPSession(page);
    await session.send('Emulation.setCPUThrottlingRate', { rate: CPU });
  }
  return { context, page };
}

const rows = [];
for (const route of ROUTES) {
  const { context, page } = await coldPage();
  try {
    const data = await measure(page, route);
    rows.push({ route, ...data });
    const line = [
      route.padEnd(30),
      String(data.dcl).padStart(5),
      String(data.load).padStart(6),
      String(data.lcp).padStart(6),
      String(data.longMs).padStart(6),
      String(data.longCount).padStart(3),
      String(data.jsKiB).padStart(5),
      String(data.requests).padStart(4),
      String(data.nodes).padStart(6),
      String(data.apiMs).padStart(5),
      ' ' + data.apiPath,
    ].join(' ');
    console.log(line);
  } catch (error) {
    rows.push({ route, error: String(error).slice(0, 120) });
    console.log(`${route.padEnd(30)} ОШИБКА ${String(error).slice(0, 80)}`);
  } finally {
    await context.close();
  }
}

console.log(
  '\n' +
    [
      'маршрут'.padEnd(30),
      '  DCL',
      '  load',
      '   LCP',
      '  long',
      '  #',
      '  JS',
      ' req',
      ' nodes',
      '  API',
      ' самый долгий запрос',
    ].join(' '),
);
const slow = [...rows]
  .filter((row) => !row.error)
  .sort((a, b) => b.dcl + b.longMs - (a.dcl + a.longMs))
  .slice(0, 8);
console.log('\nСамые тяжёлые по DCL+длинные задачи:');
for (const row of slow)
  console.log(
    `  ${row.route}: DCL ${row.dcl} мс, long ${row.longMs} мс, LCP ${row.lcp} мс, JS ${row.jsKiB} КиБ, API ${row.apiMs} мс ${row.apiPath}`,
  );

await browser.close();
