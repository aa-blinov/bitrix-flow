import { describe, expect, it } from 'vitest';
import {
  DISCOVERY_CHECKS,
  DISCOVERY_STAGES,
  discoveryChecksFromTags,
  discoveryDoR,
  discoveryStatusFromTags,
  isDiscoveryReservedTag,
  withDiscoveryCheck,
  withDiscoveryStatus,
  withoutDiscoveryTags,
} from './discovery-shared';

describe('discovery tags', () => {
  it('reads one native status and ignores text hashtags', () => {
    expect(discoveryStatusFromTags(['Discovery:Ready'])).toBe('ready');
    expect(discoveryStatusFromTags(['#discovery:ready'])).toBeNull();
    expect(discoveryStatusFromTags(['discovery:ready', 'discovery:rnd'])).toBeNull();
    expect(discoveryStatusFromTags(['project'])).toBeNull();
  });

  it('replaces every status variant and preserves other tags', () => {
    expect(
      withDiscoveryStatus(
        ['project', 'DISCOVERY:RND', 'discovery:ready', '#discovery:uiux'],
        'requirements',
      ),
    ).toEqual(['project', '#discovery:uiux', 'discovery:requirements']);
    expect(withDiscoveryStatus(['project', 'discovery:ready'], null)).toEqual(['project']);
  });

  it('removes only discovery and DoR tags on delivery transition', () => {
    expect(
      withoutDiscoveryTags([
        'project',
        'P1',
        'Фича',
        'M',
        'sprint:42',
        'DISCOVERY:READY',
        'dor:acceptance',
        '#discovery:ready',
      ]),
    ).toEqual(['project', 'P1', 'Фича', 'M', 'sprint:42', '#discovery:ready']);
  });

  it('recognizes reserved tags but not user hashtags', () => {
    expect(isDiscoveryReservedTag('Discovery:Initiative')).toBe(true);
    expect(isDiscoveryReservedTag('DOR:Blockers')).toBe(true);
    expect(isDiscoveryReservedTag('#discovery:ready')).toBe(false);
    expect(isDiscoveryReservedTag('project')).toBe(false);
  });
});

describe('discovery DoR', () => {
  it('stores confirmations as reserved native tags', () => {
    const tags = withDiscoveryCheck(['project'], 'acceptance', true);
    expect(tags).toEqual(['project', 'dor:acceptance']);
    expect(discoveryChecksFromTags(tags)).toEqual({
      acceptance: true,
      dependencies: false,
      blockers: false,
    });
    expect(withDiscoveryCheck(tags, 'acceptance', false)).toEqual(['project']);
  });

  it('requires project, type, priority, requirements, confirmations and a plannable size', () => {
    const complete = discoveryDoR({
      projectId: '10',
      description: 'Требования описаны',
      tags: [
        'discovery:ready',
        'P1',
        'Фича',
        'M',
        'dor:acceptance',
        'dor:dependencies',
        'dor:blockers',
      ],
    });
    expect(complete).toEqual({ ready: true, missing: [] });

    expect(
      discoveryDoR({
        projectId: '0',
        description: ' ',
        tags: ['discovery:ready', 'XL', '#P1', '#Фича'],
      }),
    ).toEqual({
      ready: false,
      missing: [
        'project',
        'kind',
        'prio',
        'requirements',
        'acceptance',
        'dependencies',
        'blockers',
        'size',
      ],
    });
  });

  it('exposes the fixed pipeline order', () => {
    expect(DISCOVERY_STAGES.map((stage) => stage.id)).toEqual([
      'initiative',
      'rnd',
      'requirements',
      'uiux',
      'ready',
    ]);
    expect(DISCOVERY_CHECKS.map((check) => check.id)).toEqual([
      'acceptance',
      'dependencies',
      'blockers',
    ]);
  });
});
