# BitrixFlow

English | [Русская версия](README.ru.md)

An Asana-style workspace for Bitrix24 projects and tasks. The app signs in through
Bitrix24 OAuth, keeps a mirror of tasks in MongoDB and consumes verified task events
for background updates.

UI is built with [@monos/ui](https://github.com/aa-blinov/monos-ui): palettes, tokens and
primitives come from the package instead of being written here. See [DESIGN.md](DESIGN.md)
for details.

The screenshots below were taken on the fixed dataset from the UI tests (`MOCK_B24=1`, see
UI tests below), not on a real portal: names, projects and tasks are fictional.

An internal tool for the EORA team: project managers and leads watch the project summary,
team workload and deadlines; contributors work their tasks in "My tasks", on the project
board and in the task card.

[![License](https://img.shields.io/badge/license-MIT-green)](LICENSE)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-blue)](tsconfig.json)
[![Next.js](https://img.shields.io/badge/Next.js-16-black)](https://nextjs.org)

---

## Quick start

```bash
cp .env.example .env.local
npm ci
npm run dev
```

Fill in every required value in `.env.local`. The file is in `.gitignore` on purpose: never
paste tokens, passwords, Mongo connection strings or production URLs into issues or commits.

The repository ships `.npmrc` with `legacy-peer-deps=true`: the UI package declares
Tailwind 3 as a peer dependency while the app uses Tailwind 4. Tokens and palettes of the
set do not depend on Tailwind, so the mismatch is harmless — but `npm ci` without the flag
fails on the peer conflict.

For production, point **HTTPS** URLs in `BITRIX24_APP_URL` and `BITRIX24_REDIRECT_URI` at
your deployment. Bitrix24 must be able to reach `/api/b24/handler` to deliver events.

You need Node.js 24 and MongoDB 7: the same versions as in the Dockerfile and CI.

## Features

- **Sign-in via Bitrix24.** The OAuth app is installed on the portal, the portal token is
  stored in MongoDB, and task events arrive at `/api/b24/handler`. Production sign-in goes
  through Bitrix: the portal owner becomes an administrator and everyone else a regular
  user. Accounts and roles are managed in the UI; `AUTH_USERNAME`/`AUTH_PASSWORD` remain for
  the mock mode.
- **Task mirror.** Lists and cards read from MongoDB instead of calling Bitrix REST on every
  request; the portal stays the source of truth.
- **Projects and boards.** Kanban, list, deadlines, calendar, Gantt and feed views; project
  stages, per-stage progress, planned vs actual hours.
- **Task card.** Description, tags, subtasks, checklist, time tracking, comments, files,
  results and history. Sprint membership and release membership are selectable right in the
  card, on top of the usual fields.
- **Grids and filters.** "My tasks" and "All tasks" with filters by assignee, project,
  stage, deadline, tag and priority, server-side grouping, saved views and a persisted
  column layout.
- **Sprint planning.** Weekly sprints as ordinary tasks with tags in a hidden group:
  task sizes (XS–XL), capacity and the 70/30 split, overload alerts into the sprint chat,
  frozen size-hour history for completed weeks. Sprint membership can also be set from
  the task window.
- **Discovery to Delivery workflow.** Discovery statuses and Definition of Ready are plain
  task tags: initiative, R&D, requirements, UI/UX, ready. Next to it the R&D queue walks a
  task through queue, design, confirmation, research and acceptance, with hints in every
  field of the brief form, and a Delivery board and a Roadmap show the downstream flow, and releases
  are service tasks with membership tags.
- **Summary and workload.** Planned vs actual hours per project, operational status,
  weekly workload calendar per assignee with overdue and deadline-less tasks, and nine
  PM reports (plan vs fact, deadlines, throughput, defects, timesheets, stale tasks,
  deadline shifts, closed-without-time and a client report).
- **Custom dashboards.** A small builder on top of the same numbers: widgets answer one
  question each, and clicking a number opens the tasks behind it.
- **Project registry.** Status, goal, next step, main risk and links (wiki, folder, chat,
  board) for every project, stored in a Bitrix universal list and mirrored locally.
- **Messenger.** Bitrix24 chats inside the app: dialogs, files, voice messages, quote
  replies, search by messages and chat settings. One server poller reads the event queue
  per portal token, so chats stay live without an extra reader stealing events.
- **Wiki.** Two Bitrix Knowledge Base 2.0 documents rendered as markdown with headings,
  anchors, table of contents and tables, plus an in-app hierarchy editor (create, edit,
  move articles) on top of them.
- **Personal notifications.** The bell and the notifications page default to your own tasks
  (participants and mentions); a "whole portal" scope is one checkbox away. A separate
  "Bitrix24" source shows portal reminders. Live updates arrive over SSE while a tab is
  open; closed-tab Web Push is currently disabled. A weekly digest can go to a Bitrix chat,
  Telegram, a webhook or email.
- **Search and keyboard.** Global search across projects, `Ctrl/Cmd+K` command palette,
  quick create, `j`/`k` navigation through cards and `g` then `h`/`t`/`m`/`w`/`s`
  go-to shortcuts.
- **Templates.** Task templates and recurring tasks from the Bitrix side.
- **My Plan.** Personal columns ("not planned", "this week", "later") for your own tasks,
  managed by drag-and-drop on desktop and by a select on mobile.
- **Admin and MCP.** Accounts, app settings (size hours, excluded service accounts, MCP
  tokens), a health/admin screen with poller and event-queue state, and an MCP server
  (`/api/mcp`) that answers work-state questions for agents by calling the normal API
  routes instead of duplicating them.
- **Mobile PWA.** Installable app with offline page and shortcuts, bottom navigation,
  safe-area insets, a keyboard-aware viewport (the layout shrinks when the software
  keyboard opens, so composers and dialogs stay above it), and touch alternatives to
  drag-and-drop everywhere (move menus, selects, bulk actions).
- **Themes and languages.** Six palettes in light and dark mode. The UI language is
  Russian or English: an explicit choice is stored in a cookie, otherwise the browser
  system locale decides on the first visit.

## Screens

**Home**: counters for overdue and deadline-less tasks; projects sorted with the most
overdue on top.

![Home](docs/screenshots/home.png)

**Project board**: kanban and list views, per-stage progress, planned vs actual hours.

![Project board](docs/screenshots/kanban.png)

**Task card**: description, tags, subtasks, checklist, time tracking and comments.
It opens over the board; the URL stays the single source of truth for back/forward.

![Task card](docs/screenshots/task-modal.png)

**Team workload**: weekly calendar per assignee with separate blocks for overdue tasks
and tasks without deadlines.

![Team workload](docs/screenshots/workload.png)

**Project summary**: planned vs actual hours, status per project, period filter.

![Project summary](docs/screenshots/projects-summary.png)

**Notifications**: task event feed (new task, comment, status change) with project and
event-type filters, paginated like the task table.

![Notifications](docs/screenshots/notifications.png)

**Search**: the same search as in the task table, but across all projects at once.

![Search](docs/screenshots/search.png)

## Configuration

Values come from `.env.local`. The template lives in [.env.example](.env.example);
`.env.local` itself is never committed.

| Variable                                                        | Default                                   | What it sets                                                                                                             |
| --------------------------------------------------------------- | ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `BITRIX24_CLIENT_ID`                                            | none                                      | Bitrix24 OAuth app ID.                                                                                                   |
| `BITRIX24_CLIENT_SECRET`                                        | none                                      | Bitrix24 OAuth app secret.                                                                                               |
| `BITRIX24_APP_URL`                                              | `http://localhost:3000` in `.env.example` | Public app URL. The event handler URL is built from it.                                                                  |
| `BITRIX24_REDIRECT_URI`                                         | `http://localhost:3000/api/oauth`         | Callback URL. Must match the Bitrix24 app settings.                                                                      |
| `MONGO_URL`                                                     | `mongodb://localhost:27017`               | MongoDB connection string.                                                                                               |
| `MONGO_DB`                                                      | `bitrix_kanban`                           | Database name.                                                                                                           |
| `MONGO_USERNAME`                                                | none                                      | MongoDB root user for Docker Compose.                                                                                    |
| `MONGO_PASSWORD`                                                | none                                      | Root password.                                                                                                           |
| `MONGO_APP_USERNAME`                                            | `bitrix_app`                              | App user in MongoDB. Compose refuses to start without it.                                                                |
| `MONGO_APP_PASSWORD`                                            | none                                      | App user password.                                                                                                       |
| `AUTH_USERNAME`                                                 | `admin`                                   | First administrator login in mock mode; in production the portal owner becomes admin on Bitrix OAuth sign-in.            |
| `AUTH_PASSWORD`                                                 | none                                      | First administrator password in mock mode; production sign-in uses Bitrix24 OAuth only.                                  |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`        | none                                      | Reserved in the template; active Web Push delivery is disabled, notifications arrive over SSE.                           |
| `AUTH_SESSION_SECRET`                                           | none                                      | HMAC key for the session cookie signature.                                                                               |
| `DUCKDNS_TOKEN`                                                 | none                                      | DuckDNS token for the Caddy TLS certificate.                                                                             |
| `SENTRY_DSN`                                                    | empty                                     | Sentry DSN. Without it error reporting is off.                                                                           |
| `SENTRY_AUTH_TOKEN`                                             | empty                                     | Source-map upload token at build time. Does not affect runtime.                                                          |
| `APP_RELEASE`                                                   | `dev`                                     | Release label on Sentry events.                                                                                          |
| `MOCK_B24`                                                      | `0`                                       | Bitrix24 mock for UI tests and screenshots. Never enable in production.                                                  |
| `BACKUP_PASSPHRASE`                                             | empty                                     | Mongo dump encryption passphrase.                                                                                        |
| `KEEP_DAYS`                                                     | `14`                                      | How many days of dumps to keep.                                                                                          |
| `HEALTH_URL`                                                    | `BITRIX24_APP_URL/api/health`             | Address checked by `scripts/health-watch.sh`.                                                                            |
| `DIGEST_DIALOG_ID`                                              | empty (off)                               | Bitrix chat for the weekly digest: a number or `chat<number>`. `DIGEST_WEEKDAY` (1 = Mon) and `DIGEST_HOUR` follow `TZ`. |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`                        | empty                                     | Telegram digest: bot token and chat number.                                                                              |
| `DIGEST_WEBHOOK_URL`                                            | empty                                     | Webhook digest (https only), body `{"text": "..."}`.                                                                     |
| `SMTP_URL`, `DIGEST_EMAIL_TO`, `DIGEST_EMAIL_FROM`              | empty                                     | Email digest: `smtps://user:pass@host:465`, recipients and sender.                                                       |
| `HOURS_EXCLUDED_USER_IDS`                                       | empty                                     | Comma-separated service accounts whose time logs are excluded from hour analytics. The UI setting overrides it.          |
| `WIKI_PRODUCT_DOC_ID`, `WIKI_TECH_DOC_ID`                       | none                                      | Bitrix Knowledge Base 2.0 document IDs behind the Wiki section.                                                          |
| `RND_LEAD_USER_ID`                                              | `35` in `docker-compose.yml`              | R&D lead: default acceptor, initiator of technology tasks and assignee of the brief form.                                |
| `OUTLINE_API_URL`, `OUTLINE_API_TOKEN`                          | `https://outline.eora.ru/api` / empty     | Outline API URL and token for syncing articles into the Bitrix24 knowledge base.                                         |
| `OUTLINE_WIKI_SYNC_DOC_IDS`, `OUTLINE_WIKI_SYNC_COLLECTION_IDS` | empty                                     | Which Outline documents or collections to sync into Bitrix (comma-separated).                                            |
| `OUTLINE_WIKI_SYNC_PARENT_ID`, `OUTLINE_WIKI_SYNC_KIND`         | empty / `technical`                       | Parent Bitrix Knowledge Base document and target section when no parent is set.                                          |
| `OUTLINE_WIKI_SYNC_INTERVAL_MIN`                                | `0`                                       | Background sync interval in minutes; 0 enables manual `POST /api/wiki/sync` only.                                        |
| `TEST_MONGO_URL`                                                | `mongodb://127.0.0.1:27018`               | UI-test database.                                                                                                        |
| `SCREENSHOT_PORT`                                               | `3112`                                    | Port of the build used for screenshots.                                                                                  |

Compose additionally sets `HOSTNAME`, `PORT` and `MONGO_URL` for the app container.
Keep passwords and tokens in hosting or GitHub secrets, not in repository files.

## How it works

The app is Next.js 16 (App Router, React 19), MongoDB 7 and Caddy in Docker Compose.
Short version:

```text
Bitrix24 OAuth   -> user_tokens
Bitrix24 events  -> /api/b24/handler -> notifications, events_stream
                                    -> task_sync_jobs -> task_mirror
task_mirror      -> /api/tasks/all   -> React
events_stream    -> /api/events (SSE) -> React
```

1. **OAuth.** `/api/oauth` without `code` creates `state` and redirects to Bitrix24; the
   callback or a marketplace install exchanges the code for tokens, stores the personal
   token in `person_tokens` and, on a clean install, makes the first token the portal token
   in `user_tokens`. The app then subscribes to `OnTaskAdd`, `OnTaskUpdate`, `OnTaskDelete`
   and `OnTaskCommentAdd`.
2. **Session.** Production sign-in goes through Bitrix24 OAuth: the portal owner gets the
   `admin` role and everyone else `user`. Password `/api/auth/login` remains for
   `MOCK_B24=1` and local bootstrap (`AUTH_USERNAME`/`AUTH_PASSWORD`). A successful sign-in
   issues a signed HttpOnly cookie for 8 hours and stores the session hash in MongoDB.
   `src/proxy.ts` closes everything except sign-in, install, OAuth, the event handler,
   health and public PWA files.
3. **Mirror.** A background sync started from `src/instrumentation.ts` polls every 60
   seconds for tasks changed since the last pass and folds them into `task_mirror`.
   Every 10 minutes it reconciles the full task set and deletes tasks that no longer
   exist in Bitrix. A separate poller reads messenger events (one reader per portal
   token) and sleeps while no tab is open.
4. **Events.** The handler verifies `application_token`, marks summaries stale, queues a
   point mirror update and answers immediately. In `after()` it enriches the event with the
   task participants (responsible, creator, co-executors, watchers and users mentioned via
   `[USER=id]`), writes a notification and an `events_stream` record, and then refreshes the
   mirror.
5. **Reading.** `/api/tasks/all` assembles lists from `task_mirror` and `tasks` with a
   MongoDB aggregation, with server-side filters, sorting and grouping. `/api/events`
   serves the SSE stream from `events_stream` with a `forMe` flag for the personal bell.

Workflow state (discovery statuses, DoR confirmations, sprint and release membership,
task sizes) lives in ordinary Bitrix task tags and service tasks in hidden groups, so
the portal remains the source of truth and the mirror only reflects it.

Details and the reasons behind decisions: [docs/architecture.md](docs/architecture.md)
(in Russian). Weekly planning from a PM's chair: [docs/sprints-for-pm.md](docs/sprints-for-pm.md)
(in Russian).

### Design and i18n

The UI language, Russian or English, follows the browser system locale on the first
visit and an explicit cookie choice after switching in the sidebar. A new string in code
goes through `t('russian text')`, and the English variant is added to
`src/lib/i18n-en.ts`: without it `npm test` fails.

The UI is built on [@monos/ui](https://github.com/aa-blinov/monos-ui): six palettes in
light and dark mode, IBM Plex Sans for the UI with JetBrains Mono for code and figures, one radius, and color means state,
not decoration.

| What               | How                                                                                    |
| ------------------ | -------------------------------------------------------------------------------------- |
| Palettes and modes | `data-theme` and `data-mode` on `<html>`, chosen in the sidebar                        |
| Tokens             | `@monos/ui/styles.css`, wired in `src/app/globals.css`                                 |
| Tailwind names     | `@theme inline` bridge: the set preset targets Tailwind 3, the app lives on Tailwind 4 |
| Primitives         | `src/components/monos/*` — the set ported to React                                     |

The palette choice is stored in `localStorage` (`bitrix-flow-theme`) and survives reloads.
Porting rules and the class-replacement table live in
[docs/monos-ui-porting.md](docs/monos-ui-porting.md) (in Russian).

Muted roles in some palettes of the set miss WCAG AA: in gruvbox, for example, `ink-soft`
on a raised surface gives 3.65:1 instead of 4.5:1. Those roles are therefore overridden
in `src/app/globals.css` — per palette and mode, shifted towards black in light mode and
towards white in dark mode. The character of the palettes is preserved.
`npm run check:contrast` verifies this.

## Development

You need Node.js 24, MongoDB 7 and npm. UI tests additionally need Docker: reference
screenshots are compared in the Playwright image, not in a local Chrome.

### Commands

```bash
npm run lint            # ESLint and Next.js rules
npm run format:check    # Prettier check
npm run format          # apply Prettier
npm test                # unit tests
npm run check:contrast  # contrast of every palette in the set (WCAG AA)
npm run build           # production build and TypeScript check
npm run check:utilities # set classes actually landed in CSS
npm run check:bundle-size # gzip budget of client chunks
npm run screenshots     # recapture README pictures
```

GitHub Actions runs these checks on pull requests and on pushes to `main`; after a green
run on `main`, the `Deploy production` job deploys the commit to the host automatically.

### UI tests

```bash
./scripts/ui-tests-docker.sh                     # run like CI
./scripts/ui-tests-docker.sh --update-snapshots  # refresh reference screenshots
npm run test:ui                                  # quick run in system Chrome
npm run screenshots                              # recapture README pictures
```

Reference screenshots are taken in the `mcr.microsoft.com/playwright` image, the same one
CI uses: a local Chrome draws fonts slightly differently, and pixel comparison would fail
without a single code change.

Tests run against a build with `MOCK_B24=1` and a separate `bitrix_kanban_test` database:
the data is fixed, so screenshots compare pixel by pixel. Every screen is covered in both
viewports (desktop and phone) plus interaction states: task card, filter chip, empty
result, create dialog, dark theme, boards. Each screen is also checked for console errors.

### Interface checks

The interface is audited with axe-core (WCAG 2.1 A/AA plus best practice) in both themes:
a palette changes contrast, and dark mode is the main source of "grey on grey". The bar
is zero violations. Controls need an accessible name, dialogs need a title, and body text
must hold 4.5:1 contrast.

The checks live in `tests/ui.spec.ts` and run in the same pass as the screenshots.

## Production

```bash
./scripts/deploy.sh            # release = short HEAD hash
./scripts/deploy.sh 0.3.0      # release = version (Sentry release name)
```

Auto-deploy calls the same script on the host with the commit SHA after green `quality`,
`ui` and `secrets` jobs; manual runs work as before. The script builds the image, restarts
`app` and waits until the container is `healthy` and `/api/health` answers `ok`; a successful
release is appended to `backups/.releases`. If the app does not come up, it rolls back to
the previous image (kept as `bitrix-kanban-app:previous`) and exits with an error.
Rollback can be verified without a real failure: `DEPLOY_FORCE_FAIL=1 ./scripts/deploy.sh`.
A plain `docker compose --env-file .env.local up -d --build` also works, but without the
health check and rollback.

MongoDB publishes no port to the host; it is reachable only inside the Compose network.
Keep `.env.local` at mode `0600` on the host. The session cookie is `HttpOnly`; session
records on the server are stored in MongoDB as hashes, so signing out revokes exactly
that device's session.

### Backups

```bash
./scripts/backup-mongo.sh          # dump into ./backups, keeps 14 days
KEEP_DAYS=30 ./scripts/backup-mongo.sh
```

Run it from cron on the host. `backups/` is in `.gitignore`. Set `BACKUP_PASSPHRASE` in
`.env.local`: the dump carries portal OAuth tokens and session hashes, so the archive is
AES-256 encrypted when a passphrase is set. Restore:

```bash
openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass env:BACKUP_PASSPHRASE \
  -in backups/bitrix_kanban_<stamp>.gz.enc | \
  docker compose exec -T mongodb mongorestore --archive --gzip --drop \
  --username "$MONGO_USERNAME" --password "$MONGO_PASSWORD" --authenticationDatabase admin
```

### Errors and alerts

Errors and traces go to Sentry: server and edge via `@sentry/nextjs`,
`src/sentry.*.config.ts` and the `onRequestError` hook, the browser via the lazy
`@sentry/browser` in `src/instrumentation-client.ts` and both error boundaries. Set
`SENTRY_DSN` in `.env.local`; without it reporting is off and local test runs stay quiet.

The DSN is also baked into the client bundle at build time (build-arg
`NEXT_PUBLIC_SENTRY_DSN`, wired in `docker-compose.yml`). Source maps upload only when
`SENTRY_AUTH_TOKEN` is set at build time; without it the build still passes, stack traces
just point at minified code. `APP_RELEASE` tags events with the release; pass the commit:

```bash
APP_RELEASE=$(git rev-parse --short HEAD) docker compose --env-file .env.local up -d --build
```

External availability check for host cron (better from another machine):

```bash
*/2 * * * * cd /path/to/bitrix-kanban && ./scripts/health-watch.sh >> backups/health.log 2>&1
```

It pings `/api/health` and, on failure, sends a `HealthCheckFailed` event to the same
project; the alert then follows the normal route. If the app is alive but a background
poller stalled (portal unreachable, token expired, chat event queue taken by another app),
`/api/health` adds text to the `warnings` field and the script sends `PollerStale`: the
same text at most once an hour, without a restart, because a restart does not fix it.

### When the site returns 502

Services have fixed addresses in the `172.32.10.0/24` subnet: docker DNS periodically
stopped resolving container names, so the proxy talks to addresses, not names. If the app
itself is alive (`docker compose exec app wget -qO- localhost:3000/api/health` answers
`ok`) but the site is still unreachable:

```bash
docker compose --env-file .env.local down && docker compose --env-file .env.local up -d
```

`scripts/health-watch.sh` does this itself (at most once every 15 minutes) and only alerts
if the site still does not answer after recreation.

### Health and monitoring

`GET /api/health` answers without a session and pings MongoDB, so `docker compose ps`
only reports `healthy` while the app actually reaches the database. Compose restarts the
service after three consecutive failed checks. Poller state rides in the separate
`warnings` field and does not affect status: the thresholds are five minutes without a
successful pass for the task poller and one minute for chat event reading (while a tab is
open); the logic lives in `src/lib/health.ts`.

### Proxy hardening

Caddy adds HSTS, `nosniff`, `Referrer-Policy` and a `frame-ancestors` policy that allows
embedding only from the app's own origin and Bitrix24 portals. Edit the list in
`caddy/Caddyfile` if the app must work inside another host.

## Before publishing to GitHub

1. Run `git status --ignored` and check that `.env.local`, `.next` and `node_modules`
   are ignored.
2. Run the commands from **Commands**.
3. Add the remote and push only after `git diff --cached`.
4. Keep deployment values in GitHub or hosting secrets, never in repository variables
   or workflow files.

## License

[MIT](LICENSE), © Alexander Blinov, 2025-2026. Full terms in [LICENSE](LICENSE).
