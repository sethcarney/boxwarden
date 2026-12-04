import { describe, expect, it } from 'vitest';
import { groupContainers, groupMembers, sectionGroups } from './grouping.js';
import { devContainer } from './test-fixtures.js';
import { asContainerId } from '../models/index.js';
import type { DevContainer } from '../models/index.js';

function named(name: string, project?: string): DevContainer {
  return devContainer({
    id: asContainerId(name.padEnd(64, '0')),
    name,
    labels: {
      localFolderRaw: '/home/dev/code/x',
      ...(project === undefined ? {} : { composeProject: project }),
    },
  });
}

describe('groupContainers', () => {
  it('leaves standalone containers as singles', () => {
    const groups = groupContainers([named('a'), named('b')]);
    expect(groups.map((g) => g.kind)).toEqual(['single', 'single']);
  });

  it('collects every member of a compose project into one group', () => {
    const groups = groupContainers([
      named('app', 'platform'),
      named('db', 'platform'),
      named('cache', 'platform'),
    ]);
    expect(groups).toHaveLength(1);
    const only = groups[0];
    expect(only?.kind).toBe('compose');
    expect(only === undefined ? [] : groupMembers(only).map((c) => c.name)).toEqual([
      'app',
      'db',
      'cache',
    ]);
  });

  it('keeps separate projects separate', () => {
    const groups = groupContainers([
      named('app', 'platform'),
      named('web', 'storefront'),
      named('db', 'platform'),
    ]);
    expect(groups).toHaveLength(2);
    expect(groups.map((g) => (g.kind === 'compose' ? g.project : ''))).toEqual([
      'platform',
      'storefront',
    ]);
  });

  /**
   * The caller sorts running-first. A project must take the position of its
   * FIRST member, or a project whose workspace is running would sink below
   * stopped singles because of a stopped sibling further down the list.
   */
  it('places a project where its first member appeared', () => {
    const groups = groupContainers([
      named('solo-1'),
      named('app', 'platform'),
      named('solo-2'),
      named('db', 'platform'),
    ]);
    expect(groups.map((g) => (g.kind === 'single' ? g.container.name : g.project))).toEqual([
      'solo-1',
      'platform',
      'solo-2',
    ]);
  });

  it('keeps a one-container project as a compose group, not a single', () => {
    const groups = groupContainers([named('app', 'platform')]);
    // Still compose-managed: collapsing it would hide the warning that actions
    // do not cover siblings which may appear later.
    expect(groups[0]?.kind).toBe('compose');
  });

  it('produces stable, distinct keys', () => {
    const groups = groupContainers([named('a'), named('app', 'platform'), named('db', 'platform')]);
    const keys = groups.map((g) => g.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys).toContain('compose:platform');
  });

  it('handles an empty list', () => {
    expect(groupContainers([])).toEqual([]);
  });

  describe('sectionGroups', () => {
    const up = (runtime: DevContainer['runtime']) => runtime.state === 'running';
    const exited = (name: string, project?: string): DevContainer => ({
      ...named(name, project),
      runtime: { state: 'exited', exitCode: 0, finishedAt: new Date('2026-08-01T11:00:00Z') },
    });

    it('splits the list under Running and Stopped, counting containers', () => {
      const sections = sectionGroups(groupContainers([named('a'), exited('b'), exited('c')]), up);
      expect(sections.map((s) => [s.key, s.count])).toEqual([
        ['running', 1],
        ['stopped', 2],
      ]);
    });

    it('omits a section with nothing in it', () => {
      const sections = sectionGroups(groupContainers([exited('a')]), up);
      expect(sections.map((s) => s.key)).toEqual(['stopped']);
      expect(sectionGroups([], up)).toEqual([]);
    });

    /** One frame, one heading: a half-up project is not split across two. */
    it('keeps a compose project whole, under Running while any member is up', () => {
      const sections = sectionGroups(
        groupContainers([named('app', 'shop'), exited('db', 'shop')]),
        up,
      );
      expect(sections).toHaveLength(1);
      expect(sections[0]?.key).toBe('running');
      expect(sections[0]?.count).toBe(2);
    });
  });
});
