import { describe, expect, it } from 'vitest';
import { NAV_GROUPS, NAV_ITEMS } from './SidebarNav';

const all = NAV_ITEMS.map((item) => item.href);

describe('fixed sidebar navigation', () => {
  it('keeps stable top-level groups in a predictable order', () => {
    expect(NAV_GROUPS.map((group) => group.key)).toEqual([
      'work',
      'planning',
      'control',
      'knowledge',
    ]);
  });

  it('places daily work first and knowledge last', () => {
    expect(NAV_ITEMS.slice(0, 5).map((item) => item.href)).toEqual([
      '/',
      '/my-tasks',
      '/all-tasks',
      '/messenger',
      '/search',
    ]);
    expect(NAV_ITEMS.slice(-2).map((item) => item.href)).toEqual(['/wiki', '/templates']);
  });

  it('keeps notifications out of the sidebar and avoids duplicate routes', () => {
    expect(all).not.toContain('/notifications');
    expect(new Set(all).size).toBe(all.length);
  });

  it('assigns every item to one of the fixed groups', () => {
    const groups = new Set<string>(NAV_GROUPS.map((group) => group.key));
    expect(NAV_ITEMS.every((item) => groups.has(item.section))).toBe(true);
  });
});
