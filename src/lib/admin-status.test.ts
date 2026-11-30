import { describe, expect, it, vi } from 'vitest';

vi.mock('./mongo', () => ({ getDb: vi.fn() }));
import { assessStatus, type RawStatus } from './admin-status';

// 30 ноября 2026, 12:00 по Москве: ночной сбор уже должен был пройти.
const NOW = Date.parse('2026-11-30T09:00:00Z');
const raw = (patch: Partial<Record<string, unknown>> = {}): RawStatus =>
  ({
    process: {
      mock: false,
      uptimeS: 3600,
      poller: { running: true, lastOkAt: NOW - 30_000, lastError: '' },
    },
    queue: { failed24h: 0, oldestPendingAt: null, lastDoneAt: NOW },
    hours: { runs: [{ date: '2026-11-30', status: 'completed', finishedAt: NOW - 3600_000 }] },
    messenger: { health: { active: false, lastOkAt: 0, lastError: '' } },
    digest: { dialogId: '', weekday: 1, hour: 9, sent: [] },
    access: { portalToken: { updatedAt: NOW - 60_000 } },
    ...patch,
  }) as unknown as RawStatus;
const tones = (r: RawStatus) =>
  Object.fromEntries(assessStatus(r, NOW).map((c) => [c.key, c.tone]));

describe('оценка фоновых процессов для админки', () => {
  it('здоровое состояние зелёное, выключенное нейтральное', () => {
    expect(tones(raw())).toEqual({
      poller: 'success',
      queue: 'success',
      hours: 'success',
      messenger: 'neutral',
      digest: 'neutral',
      token: 'success',
    });
  });

  it('сбои видны: поллер молчит, очередь застряла, сбор пропущен, токен старый', () => {
    const t = tones(
      raw({
        process: {
          mock: false,
          uptimeS: 3600,
          poller: { running: true, lastOkAt: NOW - 600_000, lastError: 'x' },
        },
        queue: { failed24h: 0, oldestPendingAt: NOW - 20 * 60_000, lastDoneAt: NOW },
        hours: {
          runs: [{ date: '2026-11-29', status: 'completed', finishedAt: NOW - 86_400_000 }],
        },
        access: { portalToken: { updatedAt: NOW - 5 * 3600_000 } },
      }),
    );
    expect(t).toMatchObject({
      poller: 'danger',
      queue: 'warning',
      hours: 'danger',
      token: 'warning',
    });
  });

  it('упавшие за сутки задания важнее застрявших, дайджест после срока без отправки жёлтый', () => {
    const t = tones(
      raw({
        queue: { failed24h: 2, oldestPendingAt: NOW - 20 * 60_000, lastDoneAt: NOW },
        digest: { dialogId: 'chat1', weekday: 1, hour: 9, sent: [] },
      }),
    );
    expect(t).toMatchObject({ queue: 'danger', digest: 'warning' });
  });
});
