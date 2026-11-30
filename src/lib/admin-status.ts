// Состояние фоновых процессов для /admin. Сбор читает то, что процессы и так пишут
// (память процесса и их коллекции): своих записей админка не заводит.
import { getSyncStatus } from './background-sync';
import { digestConfig, shouldSendDigest, weekKey } from './digest';
import { GRACE_S, MESSENGER_STALE_S, TASKS_STALE_S, pollerWarnings } from './health';
import { getMessengerEventsHealth, getMessengerPollerStates } from './messenger-events';
import { getDb } from './mongo';

export type Tone = 'success' | 'warning' | 'danger' | 'neutral';
export type Check = { key: string; tone: Tone; summary: string; at: number | null };

const MIN = 60_000;
const HOUR = 60 * MIN;
// Очередь разбирается по 20 задач раз в 15 секунд: задание старше десяти минут значит,
// что разбор встал, а не что событий много.
const QUEUE_STUCK_MS = 10 * MIN;
// Токен портала живёт час, поллер дёргает портал каждую минуту и обновляет его по
// дороге. Три часа без обновления значат, что портал никто не вызывает или refresh падает.
const TOKEN_STALE_MS = 3 * HOUR;
// Ночной сбор идёт в 02:00 по Москве и занимает секунды; к трём он должен закончиться.
const HOURS_DEADLINE_MSK = 3;
const HOURS_RUNNING_MS = 30 * MIN;

const ms = (value: unknown) => (value ? new Date(value as string).getTime() : null);

function moscow(now: number) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Moscow',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(now));
  const part = (type: string) => parts.find((p) => p.type === type)?.value || '';
  return { date: `${part('year')}-${part('month')}-${part('day')}`, hour: Number(part('hour')) };
}

export type RawStatus = Awaited<ReturnType<typeof collectRaw>>;

/** Оценка без ввода-вывода: сводная строка наверху админки считается здесь. */
export function assessStatus(raw: RawStatus, now: number): Check[] {
  const checks: Check[] = [];
  const { poller, uptimeS, mock } = raw.process;

  if (mock) checks.push({ key: 'poller', tone: 'neutral', summary: 'mock', at: null });
  else if (!poller.running)
    checks.push({ key: 'poller', tone: 'danger', summary: 'stopped', at: null });
  else {
    const age = poller.lastOkAt ? now - poller.lastOkAt : null;
    const tone: Tone =
      age !== null && age < TASKS_STALE_S * 1000
        ? 'success'
        : uptimeS < GRACE_S
          ? 'neutral'
          : 'danger';
    checks.push({
      key: 'poller',
      tone,
      summary:
        tone === 'danger' ? poller.lastError || 'stale' : tone === 'neutral' ? 'starting' : 'ok',
      at: poller.lastOkAt || null,
    });
  }

  const { queue } = raw;
  const stuck = queue.oldestPendingAt !== null && now - queue.oldestPendingAt > QUEUE_STUCK_MS;
  checks.push({
    key: 'queue',
    tone: queue.failed24h > 0 ? 'danger' : stuck ? 'warning' : 'success',
    summary: queue.failed24h > 0 ? 'failed' : stuck ? 'stuck' : 'ok',
    at: queue.lastDoneAt,
  });

  const msk = moscow(now);
  const today = raw.hours.runs.find((run) => run.date === msk.date);
  const last = raw.hours.runs[0];
  let hours: Check;
  if (today?.status === 'completed')
    hours = { key: 'hours', tone: 'success', summary: 'ok', at: today.finishedAt };
  else if (today?.status === 'failed')
    hours = {
      key: 'hours',
      tone: 'danger',
      summary: today.error || 'failed',
      at: today.finishedAt,
    };
  else if (today?.status === 'running')
    hours = {
      key: 'hours',
      tone: today.startedAt && now - today.startedAt > HOURS_RUNNING_MS ? 'warning' : 'neutral',
      summary: 'running',
      at: today.startedAt,
    };
  else if (msk.hour >= HOURS_DEADLINE_MSK && !mock)
    hours = { key: 'hours', tone: 'danger', summary: 'missed', at: last?.finishedAt ?? null };
  else if (!last) hours = { key: 'hours', tone: 'neutral', summary: 'never', at: null };
  else
    hours = {
      key: 'hours',
      tone: last.status === 'completed' ? 'success' : 'danger',
      summary: last.status === 'completed' ? 'ok' : last.error || last.status,
      at: last.finishedAt,
    };
  checks.push(hours);

  const chat = raw.messenger.health;
  const chatAge = chat.lastOkAt ? now - chat.lastOkAt : null;
  checks.push({
    key: 'messenger',
    tone: !chat.active
      ? 'neutral'
      : chatAge !== null && chatAge > MESSENGER_STALE_S * 1000
        ? 'warning'
        : 'success',
    summary: !chat.active ? 'idle' : chat.lastError || 'ok',
    at: chat.lastOkAt || null,
  });

  const { digest } = raw;
  const sentThisWeek = digest.sent.some((entry) => entry.key === weekKey(new Date(now)));
  checks.push({
    key: 'digest',
    tone: !digest.dialogId
      ? 'neutral'
      : sentThisWeek
        ? 'success'
        : shouldSendDigest(new Date(now), digest.weekday, digest.hour)
          ? 'warning'
          : 'success',
    summary: !digest.dialogId ? 'off' : sentThisWeek ? 'sent' : 'waiting',
    at: digest.sent[0]?.at ?? null,
  });

  const token = raw.access.portalToken;
  checks.push({
    key: 'token',
    tone: mock
      ? 'neutral'
      : !token?.updatedAt
        ? 'danger'
        : now - token.updatedAt > TOKEN_STALE_MS
          ? 'warning'
          : 'success',
    summary: !token?.updatedAt ? 'missing' : 'ok',
    at: token?.updatedAt ?? null,
  });
  return checks;
}

async function collectRaw(now: number) {
  const db = await getDb();
  const day = new Date(now - 24 * HOUR);
  const jobs = db.collection('task_sync_jobs');
  const users = await db
    .collection('app_users')
    .find({}, { projection: { display_name: 1, username: 1, bitrix_user_id: 1 } })
    .toArray();
  const nameById = new Map(users.map((u) => [String(u._id), u.display_name || u.username]));
  const nameByBitrix = new Map(
    users.filter((u) => u.bitrix_user_id).map((u) => [String(u.bitrix_user_id), u.display_name]),
  );

  const [
    byStatus,
    done24h,
    failed24h,
    oldestPending,
    lastDone,
    byEvent24h,
    failures,
    runs,
    weeks,
    digest,
    sent,
    portalToken,
    personTokens,
    sessions,
    audit,
    counts,
    summaries,
  ] = await Promise.all([
    jobs.aggregate([{ $group: { _id: '$status', n: { $sum: 1 } } }]).toArray(),
    jobs.countDocuments({ status: 'done', completed_at: { $gte: day } }),
    jobs.countDocuments({ status: 'failed', failed_at: { $gte: day } }),
    jobs.find({ status: 'pending' }).sort({ created_at: 1 }).limit(1).next(),
    jobs.find({ status: 'done' }).sort({ completed_at: -1 }).limit(1).next(),
    jobs
      .aggregate([
        { $match: { created_at: { $gte: day } } },
        { $group: { _id: '$event', n: { $sum: 1 } } },
        { $sort: { n: -1 } },
      ])
      .toArray(),
    jobs
      .find({ status: { $in: ['failed', 'pending'] }, last_error: { $exists: true } })
      .sort({ created_at: -1 })
      .limit(20)
      .toArray(),
    db
      .collection<{ _id: string; [key: string]: unknown }>('workload_time_scheduler')
      .find()
      .sort({ _id: -1 })
      .limit(14)
      .toArray(),
    db.collection('workload_time_status').find().sort({ start: -1 }).limit(10).toArray(),
    digestConfig(),
    db.collection('digest_log').find().sort({ at: -1 }).limit(8).toArray(),
    db.collection('user_tokens').find({}).sort({ updated_at: -1 }).limit(1).next(),
    db.collection('person_tokens').find({}).sort({ updated_at: -1 }).toArray(),
    db
      .collection('sessions')
      .find({ expiresAt: { $gt: new Date(now) } })
      .sort({ last_seen_at: -1 })
      .toArray(),
    db.collection('audit_log').find().sort({ at: -1 }).limit(10).toArray(),
    Promise.all(
      ['task_mirror', 'tasks', 'projects', 'events_stream', 'notifications', 'task_sync_jobs'].map(
        async (name) => [name, await db.collection(name).estimatedDocumentCount()] as const,
      ),
    ),
    db
      .collection('project_summary_snapshots')
      .find({}, { projection: { calculated_at: 1, stale: 1, stale_at: 1 } })
      .sort({ calculated_at: -1 })
      .limit(1)
      .toArray(),
  ]);

  const memory = process.memoryUsage();
  return {
    process: {
      mock: process.env.MOCK_B24 === '1',
      uptimeS: process.uptime(),
      rssMb: Math.round(memory.rss / 2 ** 20),
      heapMb: Math.round(memory.heapUsed / 2 ** 20),
      node: process.version,
      poller: getSyncStatus(),
    },
    queue: {
      byStatus: Object.fromEntries(byStatus.map((s) => [String(s._id), s.n as number])),
      done24h,
      failed24h,
      oldestPendingAt: ms(oldestPending?.created_at),
      lastDoneAt: ms(lastDone?.completed_at),
      byEvent24h: byEvent24h.map((e) => ({ event: String(e._id), n: e.n as number })),
      failures: failures.map((job) => ({
        taskId: String(job.task_id),
        event: String(job.event),
        status: String(job.status),
        attempts: Number(job.attempts || 0),
        error: String(job.last_error || '')
          .replace(/<br>/g, ' ')
          .slice(0, 300),
        at: ms(job.failed_at || job.created_at),
      })),
    },
    hours: {
      runs: runs.map((run) => ({
        date: String(run._id),
        status: String(run.status),
        startedAt: ms(run.started_at),
        finishedAt: ms(run.finished_at),
        error: String(run.error || ''),
      })),
      weeks: weeks.map((week) => ({
        start: String(week.start),
        refreshing: Boolean(week.refreshing),
        finishedAt: ms(week.finished_at),
        error: String(week.last_error || ''),
      })),
    },
    messenger: {
      health: getMessengerEventsHealth(),
      people: getMessengerPollerStates().map((p) => ({
        ...p,
        name: nameByBitrix.get(p.userId) || `#${p.userId}`,
      })),
    },
    digest: {
      dialogId: digest.dialogId,
      weekday: digest.weekday,
      hour: digest.hour,
      source: digest.source,
      sent: sent.map((entry) => ({ key: String(entry.key), at: ms(entry.at) })),
    },
    access: {
      portalToken: portalToken
        ? {
            domain: String(portalToken.domain || ''),
            owner: nameByBitrix.get(String(portalToken.owner_user_id)) || '',
            updatedAt: ms(portalToken.updated_at),
          }
        : null,
      personTokens: personTokens.map((token) => ({
        name: nameByBitrix.get(String(token.user_id)) || `#${token.user_id}`,
        updatedAt: ms(token.updated_at),
      })),
      sessions: sessions.map((session) => ({
        name: nameById.get(String(session.user_id)) || '',
        createdAt: ms(session.created_at),
        lastSeenAt: ms(session.last_seen_at),
        userAgent: String(session.user_agent || ''),
      })),
      audit: audit.map((entry) => ({
        action: String(entry.action),
        actor: nameById.get(String(entry.actor)) || String(entry.actor || ''),
        target: String(entry.target || ''),
        at: ms(entry.at),
      })),
    },
    data: {
      counts: Object.fromEntries(counts),
      summary: summaries[0]
        ? { calculatedAt: ms(summaries[0].calculated_at), stale: Boolean(summaries[0].stale) }
        : null,
    },
  };
}

export async function collectAdminStatus() {
  const now = Date.now();
  const raw = await collectRaw(now);
  const warnings = raw.process.mock
    ? []
    : pollerWarnings({
        tasks: raw.process.poller,
        chat: raw.messenger.health,
        now,
        uptimeSeconds: raw.process.uptimeS,
      });
  return { now, checks: assessStatus(raw, now), warnings, ...raw };
}

export type AdminStatus = Awaited<ReturnType<typeof collectAdminStatus>>;
