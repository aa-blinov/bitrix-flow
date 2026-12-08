import { describe, expect, it } from 'vitest';
import {
  RELEASE_GROUP_KEYWORD,
  RELEASE_SERVICE_TAG,
  isReleaseService,
  isReleaseServiceGroup,
  isReleaseSystemTag,
  releaseIdFromTags,
  releaseStats,
  releaseStatus,
  withReleaseTag,
  type ReleaseTask,
} from './release-shared';

const task = (patch: Partial<ReleaseTask> = {}): ReleaseTask => ({
  id: '1',
  title: 'Задача',
  done: false,
  sizeHours: 6,
  responsibleId: '1',
  responsibleName: 'Анна',
  projectId: '10',
  client: 'Клиент А',
  ...patch,
});

describe('release tags', () => {
  it('reads native release membership and ignores text hashtags', () => {
    expect(releaseIdFromTags(['Release:42'])).toBe('42');
    expect(releaseIdFromTags(['#release:42'])).toBeNull();
    expect(releaseIdFromTags(['release:42', 'release:43'])).toBeNull();
  });

  it('replaces release membership and preserves other tags', () => {
    expect(withReleaseTag(['project', 'release:1', 'RELEASE:2'], '3')).toEqual([
      'project',
      'release:3',
    ]);
    expect(withReleaseTag(['project', 'release:1'], null)).toEqual(['project']);
  });

  it('maps portal status and rejects malformed ids', () => {
    expect(releaseStatus('3')).toBe('active');
    expect(releaseStatus('5')).toBe('completed');
    expect(releaseStatus('2')).toBe('planned');
    expect(releaseIdFromTags(['release:abc'])).toBeNull();
    expect(releaseIdFromTags(['release:0'])).toBeNull();
  });

  it('recognizes service tags and the hidden group', () => {
    expect(isReleaseSystemTag('BitrixFlow:Release')).toBe(true);
    expect(isReleaseSystemTag('Release:42')).toBe(true);
    expect(isReleaseSystemTag('#release:42')).toBe(false);
    expect(isReleaseService(['bitrixflow:release'])).toBe(true);
    expect(isReleaseServiceGroup({ NAME: 'BitrixFlow: Релизы' })).toBe(true);
    expect(isReleaseServiceGroup({ KEYWORDS: `hours:8, ${RELEASE_GROUP_KEYWORD}` })).toBe(true);
    expect(isReleaseServiceGroup({ NAME: 'Релизы команды' })).toBe(false);
    expect(RELEASE_SERVICE_TAG).toBe('bitrixflow:release');
  });
});

describe('release stats', () => {
  it('returns an empty readiness snapshot', () => {
    expect(releaseStats([])).toEqual({
      tasks: 0,
      done: 0,
      open: 0,
      plannedHours: 0,
      doneHours: 0,
      unsized: 0,
      readiness: 0,
      clients: [],
    });
  });

  it('counts readiness, hours and clients without counting service tasks', () => {
    const stats = releaseStats([
      task({ id: '1', done: true, sizeHours: 6, client: 'Клиент А' }),
      task({ id: '2', sizeHours: 18, client: 'Клиент А' }),
      task({ id: '3', sizeHours: 3, client: 'Клиент Б' }),
    ]);

    expect(stats).toMatchObject({
      tasks: 3,
      done: 1,
      open: 2,
      plannedHours: 27,
      doneHours: 6,
      readiness: 33,
      clients: ['Клиент А', 'Клиент Б'],
    });
  });
});
