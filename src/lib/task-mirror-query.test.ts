import { describe, expect, it, vi } from 'vitest';
import type { Db } from 'mongodb';
import {
  currentVersion,
  invalidateTaskMirrorVersion,
  normalizedDiscoveryFields,
  normalizedReleaseFields,
  normalizedSprintFields,
  normalizedTaskFields,
  normalizedWorkflowFields,
  taskMergeStages,
  timezoneOffsetString,
} from './task-mirror-query';
import { SPRINT_SERVICE_TAG } from './sprint-shared';

describe('timezoneOffsetString', () => {
  it('matches the local offset the browser uses for calendar day keys', () => {
    const date = new Date('2026-09-07T00:00:00');
    const minutes = -date.getTimezoneOffset();
    const sign = minutes < 0 ? '-' : '+';
    const abs = Math.abs(minutes);
    const expected = `${sign}${String(Math.floor(abs / 60)).padStart(2, '0')}:${String(abs % 60).padStart(2, '0')}`;
    expect(timezoneOffsetString(date)).toBe(expected);
    expect(timezoneOffsetString(date)).toMatch(/^[+-]\d{2}:\d{2}$/);
  });
});

describe('taskMergeStages', () => {
  const stages = taskMergeStages('member-1');

  const sortStage = stages.find((stage) => '$sort' in stage) as { $sort: Record<string, number> };

  it('sorts by freshness before collection priority', () => {
    // Раньше приоритет коллекции стоял первым, и свежая правка из зеркала
    // проигрывала устаревшей строке из `tasks` до следующего прохода поллера.
    const keys = Object.keys(sortStage.$sort);
    expect(keys.indexOf('freshAt')).toBeLessThan(keys.indexOf('priority'));
    expect(sortStage.$sort.freshAt).toBe(-1);
  });

  it('gives both collections a freshness marker', () => {
    // Зеркало: свежесть по synced_at, фоновый синк: по updated_at.
    const setStages = stages.filter((stage) => '$set' in stage) as Array<{
      $set: Record<string, unknown>;
    }>;
    const mirrorFreshAt = setStages.find((stage) => 'freshAt' in stage.$set)?.$set.freshAt;
    expect(mirrorFreshAt).toEqual({
      $max: [{ $ifNull: ['$synced_at', null] }, { $ifNull: ['$updated_at', null] }],
    });

    const unionStage = stages.find((stage) => '$unionWith' in stage) as {
      $unionWith: { pipeline: Array<Record<string, unknown>> };
    };
    const tasksSet = unionStage.$unionWith.pipeline.find((stage) => '$set' in stage) as {
      $set: Record<string, unknown>;
    };
    expect(tasksSet.$set.freshAt).toBe('$updated_at');
  });

  it('groups rows by task id after sorting', () => {
    const groupIndex = stages.findIndex((stage) => '$group' in stage);
    const sortIndex = stages.findIndex((stage) => '$sort' in stage);
    expect(sortIndex).toBeGreaterThanOrEqual(0);
    expect(groupIndex).toBeGreaterThan(sortIndex);
  });
});

describe('normalized sprint fields', () => {
  it('reads native tags from both object maps and arrays', () => {
    const input = (normalizedTaskFields.bitrixTags as any).$map.input;
    expect(input.$cond[0]).toEqual({ $eq: [{ $type: expect.anything() }, 'array'] });
    expect(input.$cond[1]).toEqual({ $ifNull: ['$data.tags', '$data.TAGS'] });
    expect(input.$cond[2].$cond[1]).toEqual({ $objectToArray: expect.anything() });
  });

  it('normalizes the service marker, membership and valid sizes', () => {
    expect(normalizedSprintFields.isSprintTask).toEqual({
      $in: [SPRINT_SERVICE_TAG, expect.anything()],
    });
    expect(JSON.stringify(normalizedSprintFields.sprintId)).toContain('^sprint:[0-9]{1,12}$');
    expect(JSON.stringify(normalizedSprintFields.size)).toContain('^(size:)?(xxs|xs|s|m|l|xl)$');
    expect(JSON.stringify(normalizedSprintFields.hasSprintTag)).toContain('^sprint:');
  });
});

describe('normalized discovery fields', () => {
  it('derives status and DoR confirmations from native tags only', () => {
    expect(JSON.stringify(normalizedDiscoveryFields.discoveryStatus)).toContain('discovery:ready');
    expect(JSON.stringify(normalizedDiscoveryFields.discoveryChecks)).toContain('dor:acceptance');
    expect(normalizedDiscoveryFields.isDiscoveryTask).toBeDefined();
    const setStages = taskMergeStages('member-1').filter((stage) => '$set' in stage) as Array<{
      $set: Record<string, unknown>;
    }>;
    expect(setStages.some((stage) => 'discoveryStatus' in stage.$set)).toBe(true);
  });
});

describe('normalized workflow fields', () => {
  it('derives R&D scalars, flow flags and DoD from native tags', () => {
    expect(JSON.stringify(normalizedWorkflowFields.rndState)).toContain('rnd:state:');
    expect(JSON.stringify(normalizedWorkflowFields.rndLimit)).toContain('rnd:limit:');
    expect(normalizedWorkflowFields.isDeliveryTask).toEqual({
      $in: ['flow:delivery', expect.anything()],
    });
    expect(normalizedWorkflowFields.isDraftTask).toEqual({
      $in: ['flow:draft', expect.anything()],
    });
    expect(normalizedWorkflowFields.dodChecks).toMatchObject({
      tested: { $in: ['dod:tested', expect.anything()] },
      accepted: { $in: ['dod:accepted', expect.anything()] },
    });
  });
});

describe('normalized release fields', () => {
  it('derives release membership and service marker from native tags', () => {
    expect(JSON.stringify(normalizedReleaseFields.releaseId)).toContain(
      '^release:[1-9][0-9]{0,11}$',
    );
    expect(normalizedReleaseFields.isReleaseTask).toEqual({
      $in: ['bitrixflow:release', expect.anything()],
    });
    expect(normalizedReleaseFields.hasReleaseTag).toBeDefined();
    expect(JSON.stringify(normalizedReleaseFields.isServiceTask)).toContain('bitrixflow:sprint');
    expect(JSON.stringify(normalizedReleaseFields.isServiceTask)).toContain('bitrixflow:release');
  });
});

describe('currentVersion', () => {
  // Отпечаток считается countDocuments + findOne по индексу, а не $group-сканом:
  // считаем вызовы countDocuments (два на подсчёт — зеркало и tasks).
  const fakeDb = () => {
    const countDocuments = vi.fn(async () => 1);
    const findOne = vi.fn(async () => ({ updated_at: new Date(), synced_at: new Date() }));
    const db = { collection: vi.fn(() => ({ countDocuments, findOne })) } as unknown as Db;
    return { db, countDocuments };
  };

  it('не повторяет подсчёт зеркала внутри короткого окна', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-01T10:00:00Z'));
    try {
      const { db, countDocuments } = fakeDb();

      await currentVersion(db, 'version-cache-member');
      await currentVersion(db, 'version-cache-member');
      expect(countDocuments).toHaveBeenCalledTimes(2);

      vi.advanceTimersByTime(300);
      await currentVersion(db, 'version-cache-member');
      expect(countDocuments).toHaveBeenCalledTimes(4);
    } finally {
      vi.useRealTimers();
    }
  });

  it('сбрасывает кэш версии после прямой записи в зеркало', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-01T10:00:00Z'));
    try {
      const { db, countDocuments } = fakeDb();

      await currentVersion(db, 'version-invalidate-member');
      invalidateTaskMirrorVersion('version-invalidate-member');
      await currentVersion(db, 'version-invalidate-member');
      expect(countDocuments).toHaveBeenCalledTimes(4);
    } finally {
      vi.useRealTimers();
    }
  });
});
