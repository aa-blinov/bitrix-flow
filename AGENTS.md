<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# AGENTS.md — agent context for `bitrix-flow`

BitrixFlow: рабочее пространство для задач и проектов Bitrix24 в духе Asana. Вход через
Bitrix24 OAuth, зеркало задач в MongoDB, события портала и Next.js-доска.

## Run / build / test

```bash
cp .env.example .env.local      # заполнить BITRIX24_*, MONGO_*, AUTH_*
npm ci                          # зависимости; .npmrc уже несёт legacy-peer-deps
npm run dev                     # локальная разработка на http://localhost:3000
npm test                        # юнит-тесты Vitest
npm run build                   # продакшен-сборка и проверка TypeScript
```

Полный набор проверок, как в CI:

```bash
npm run format:check
npm run lint
npm test
npm run check:contrast
npm run build
npm run check:utilities
npm run check:bundle-size
```

UI-тесты идут против отдельной базы и мока Битрикса:

```bash
npm run test:ui:db              # MongoDB 7 на 127.0.0.1:27018
npm run test:ui                 # seed + Playwright, системный Chrome
./scripts/ui-tests-docker.sh    # то же в образе Playwright, как в CI
```

Продакшен:

```bash
docker compose --env-file .env.local up -d --build
```

Версии: Node.js 24 LTS (Dockerfile и CI; в 20 AsyncLocalStorage Next и Sentry шёл через async_hooks, и девять параллельных запросов колонок канбана шли 250–310 мс против 160 на 24), MongoDB 7 (compose), Playwright 1.63.0
(`mcr.microsoft.com/playwright:v1.63.0-noble`).

## Where things live

| Path                    | Что там                                                                                   |
| ----------------------- | ----------------------------------------------------------------------------------------- |
| `src/app/(dashboard)/`  | Страницы: главная, мои задачи, все задачи, проекты, сводка, нагрузка, уведомления, поиск. |
| `src/app/api/`          | OAuth, сессия, события Bitrix24, задачи, уведомления, нагрузка, health.                   |
| `src/components/`       | Клиентские компоненты доски, карточки, фильтров и сайдбара.                               |
| `src/components/monos/` | Примитивы `@monos/ui`, перенесённые из Svelte в React.                                    |
| `src/lib/`              | Серверная логика: Mongo, OAuth, сессии, зеркало, запросы к Bitrix24.                      |
| `src/store/`            | Zustand-состояние доски и фильтров.                                                       |
| `src/hooks/`            | `useSSE`, `useIsMobile` и другие клиентские хуки.                                         |
| `tests/`                | Playwright-тесты, скриншот-эталоны, авторизация тестового пользователя.                   |
| `scripts/`              | Бэкапы, health-watch, seed тестовой базы, скриншоты, проверки палитры.                    |
| `docs/`                 | [architecture.md](docs/architecture.md), порт `@monos/ui`, скриншоты.                     |
| `.github/workflows/`    | CI и house-style.                                                                         |
| `caddy/Caddyfile`       | TLS, security-заголовки, SSE без буферизации.                                             |
| `docker-compose.yml`    | Приложение, MongoDB 7, Caddy, фиксированная подсеть.                                      |

## Traps

- **`.npmrc` обязателен.** В нём `legacy-peer-deps=true`: `@monos/ui` объявляет Tailwind 3
  peer-зависимостью, а приложение на Tailwind 4. Без флага `npm ci` падает на ERESOLVE.
- **Списки читают MongoDB, а не Bitrix.** `/api/tasks/all` собирает данные из `task_mirror`
  и `tasks`. Bitrix REST остаётся только на холодном старте, когда зеркала ещё нет.
  Добавленный запрос в портал на каждый рендер превращает открытие списка в десятки
  вызовов и 500.
- **Событие проверяет `application_token`.** Не ослабляй сравнение и не принимай событие
  по одному `member_id`. Токен установки подхватывается только в течение часа после
  установки, для старых установок.
- **URL обработчика берётся из `BITRIX24_APP_URL`.** Не из `Host` и не из тела запроса:
  иначе приложение станет пересыльщиком событий на чужой адрес.
- **Обработчик отвечает до синхронизации.** Тяжёлая работа идёт в `after()`. Если
  синхронизировать зеркало до ответа, Bitrix24 упрётся в таймаут.
- **Удаление задачи чистит обе коллекции.** `removeTask` удаляет запись из `task_mirror`
  и `tasks`; запись, снесённая только в одной, возвращается призраком из второй.
- **Теги требуют второго запроса.** `tasks.task.get` без `select` не отдаёт теги, а с
  `select` отдаёт только их. Оба вызова идут параллельно в `syncTaskMirror`.
- **Параллельный перебор адресов только для чтения.** Мутации идут по одному адресу:
  повтор POST создаёт вторую задачу или комментарий. IPv4 и таймауты живут в
  `src/lib/bitrix-request.ts`.
- **Состояние входа для UI-тестов не хранит кэш приложения.** `auth.setup.ts` оставляет в
  `state-N.json` только куки и `bitrix_member_id`: кэш `bitrix-kanban-cache` со стадиями проекта
  главная страница записывает за разное время, и тесты то стартовали с готовыми стадиями (в
  карточке задачи рисуется селект фазы), то без них. Это ломало снимок карточки на мобильном.
- **UI-тесты требуют `MOCK_B24=1` и базу `bitrix_kanban_test`.** Эталоны сняты в образе
  Playwright 1.63.0; локальный Chrome рисует шрифты иначе и ломает попиксельное сравнение.
- **У каждого потока UI-тестов свой сервер и своя база.** Потоков `UI_WORKERS` (по умолчанию 2):
  порт `3111 + N`, база `bitrix_kanban_test` и `bitrix_kanban_test_N`, правило в `tests/workers.ts`.
  Тесты импортируют `test` из `tests/fixtures.ts`, а не из `@playwright/test`, иначе пойдут в
  чужой сервер без входа. Прямой доступ к базе из теста идёт через фикстуру `testDb`.
- **На телефоне идут только тесты с тегом `@mobile`.** Вешай тег, если на телефоне другая вёрстка,
  жесты или снимок экрана; иначе тест повторяет десктоп и удлиняет прогон.
- **Сборка для UI-тестов кэшируется.** `scripts/ui-build.sh` пересобирает, только если изменился
  отпечаток `src`, `public` и конфигов; `npm ci` в докере идёт только при смене `package-lock.json`.
- **Compose использует фиксированные адреса.** `172.32.10.0/24` появился потому, что
  Docker DNS периодически переставал резолвить имена, и Caddy отдавал 502 при живом
  приложении. У MongoDB нет порта на хост.
- **Мессенджер не пускает произвольные `im.*`.** Роуты `/api/messenger/*` проверяют
  `DIALOG_ID` и вызывают фиксированные методы; не добавляй `im.*` в белый список
  прокси задач. Сообщения не зеркалятся в MongoDB, события о них портал не шлёт,
  поэтому обновление идёт опросом.
- **Файлы чата не открываются ссылками портала.** `urlShow` и `urlDownload` из
  `im.dialog.messages.get` без cookie портала ведут на страницу входа; отдаёт файл
  `/api/messenger/file` через `im.v2.File.download`. Отправка файла это один вызов
  `im.v2.File.upload` (JSON, base64), `im.message.add` файл не несёт. Признак
  голосового сообщения REST выставить не даёт: свои записи узнаются по имени
  `VOICE_NAME`. `readed_list` из `im.dialog.get` нет в документации, но он есть в ответе.
- **REST не отдаёт «ответ на сообщение».** `REPLY_ID` принимается в `im.message.add`, но в
  `im.dialog.messages.get` связь не возвращается, поэтому ответ и пересылка уходят цитатой
  `[QUOTE]` в тексте. Пустой `MESSAGE` в `im.message.update` удаляет сообщение: роут правки
  отклоняет пустой текст сам.
- **События чата читает серверный поллер, а не браузер.** `im.v2.Event.get` подтверждает
  прочитанное, и один пользователь отдаёт очередь только одному приложению: не запускай второй
  читатель с тем же токеном, он украдёт события. Поллер спит без вкладок и в mock-режиме.
- **Микрофон открывает заголовок `Permissions-Policy`.** С `microphone=()` браузер молча
  отказывает в `getUserMedia`, и запрос разрешения не появляется. Боевой Caddy читает
  `/home/ubuntu/infra/caddy/Caddyfile`, а не копию в `caddy/`; файл примонтирован одним
  файлом, поэтому после `sed -i` контейнер видит старый inode, и правку надо подавать через
  `docker cp` и `caddy reload --config <копия>`. В iframe портала запись заработает только
  при `allow="microphone"` на самом iframe.
- **Строки интерфейса идут через `t()`.** Ключ это русский текст, перевод в `src/lib/i18n-en.ts`.
  Таблицы на уровне модуля делай геттерами или оборачивай при показе: язык известен только после
  монтирования. Форматтеры дат берись из `dateFormat`, а не `new Intl`. Тексты для коллег в Битриксе
  не переводятся.
- **Публичный маршрут добавляется в `src/proxy.ts`.** Список `PUBLIC_PATHS` это
  единственное место, где маршрут обходит проверку сессии.
- **MCP зовёт роуты, а не дублирует их.** `/api/mcp` проверяет Bearer сам (он в `PUBLIC_PATHS`) и
  выдаёт токену обычную серверную сессию владельца, с ней тулы из `src/app/api/mcp/tools.ts` зовут
  `GET` существующих роутов в процессе. Новый тул это вызов роута, а не копия его логики. Цель MCP
  это ответы о состоянии работы, сырой Битрикс уже есть в bx24 MCP. Записи только в реестр
  проектов (`update_project_status`, `delete_project_status`) и план спринта
  (`move_task_to_sprint`, `set_task_size`); новые записи только по решению.
- **Спринты живут в обычных задачах и тегах Битрикса.** Общий спринт команды это задача с
  `bitrixflow:sprint` в скрытой группе `BitrixFlow: Спринты` (`bitrixflow:sprints` в ключевых словах),
  размер задачи это `size:XS|S|M|L`, а `size:XL` это пометка «разбейте»: её ставят только вне спринта, в спринт
  такую задачу не пускают ни экран, ни `/api/sprints`, ни общий редактор тегов (`XL_IN_SPRINT`, `XL_NOT_PLANNABLE`),
  участие это `sprint:<id>`. Бэклог собирается из всех проектов, колонки доски по статусам задач.
  Не переводи проекты в нативный скрам и не используй `tasks.api.scrum.*` в новом коде.
  Служебные группа и задачи скрываются из обычных списков и отчётов, reserved-теги не
  редактируются generic-редактором. Старый скрам оставлен только как архивный код и старые данные Bitrix.
- **Перегруз ловится и вне экрана спринтов.** После синка зеркала в `after()` обработчик зовёт
  `checkSprintOverload` (`src/lib/sprint-overload.ts`): считает ёмкость по зеркалу и говорит только о тех,
  кто перешёл порог. Состояние лежит в `sprint_overloads`; пока там нет записи `__seeded__`, существующий
  перегруз запоминается молча. Не зови проверку до `processTaskMirrorJobs` и не трогай её для комментариев:
  зеркало ещё старое, а нагрузку комментарий не меняет. Сообщение уходит в чат служебной задачи спринта,
  сбой портала его не отменяет.
- **OAuth MCP живёт рядом с CSP.** Боевой Caddy ставит `form-action 'self'`, поэтому согласие на
  `/oauth/authorize` не редиректит формой, а получает адрес JSON-ом и уходит по нему сам. Адрес
  возврата сверяется с зарегистрированным до любого перехода, схемы вроде `javascript:` отклоняет
  регистрация. Адреса discovery и issuer берутся из `BITRIX24_APP_URL`, не из `Host`.
- **`next dev` перезаписывает блок в начале файла.** Не удаляй его из диффа, иначе он
  вернётся как незакоммиченное изменение.

## Style / safety rails

- **Комментарии объясняют почему, а не что.** Код говорит, что он делает. Комментарий
  нужен для причины: почему таймаут короткий, почему адрес считается мёртвым, почему
  выбрана одна коллекция вместо другой.
- **Без эмодзи** в любом файле. House-style падает на них.
- **Новая зависимость только с причиной**, записанной рядом. Стек уже большой, и каждая
  зависимость это поверхность обновления.
- **Цвет только ролью.** `bg-surface`, `text-ink-soft`, `border-line`, `rounded-ui`.
  Сырые `#fff` и `text-slate-500` запрещены, `dark:`-варианты тоже: тему задаёт палитра.
- **Обе темы обязательны.** Любая новая поверхность проверяется в светлом и тёмном режиме.
- **Bitrix24 главный.** Новых сущностей, которых нет в портале, не заводим; зеркало не
  становится источником правды.
- **Не ослабляй вход.** `timingSafeEqual`, лимит попыток, серверная запись сессии и
  HttpOnly-кука это не украшение, а защита от подбора и кражи куки.
- **Документы на русском.** README, PRODUCT, DESIGN, AGENTS и `docs/` говорят на языке
  команды, кроме названий канонических секций.

## Before push

CI гоняет `npm run format:check`, `npm run lint`, `npm test`, `npm run check:contrast`,
`npm run build`, `npm run check:utilities` и `npm run check:bundle-size`. UI-тесты идут
отдельной джобой. Прогоняй локально то же самое:

```bash
npm run format && npm run lint && npm test
```

`npm run format` (prettier --write) лучше, чем `format:check`: сразу чинит вместо того,
чтобы ругаться. Перед коммитом проверь, что `.env.local`, `node_modules` и `.next` не
попали в индекс.
