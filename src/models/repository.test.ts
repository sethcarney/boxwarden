import { describe, expect, it } from 'vitest';
import type { GitRepository } from './repository.js';
import { asRepositoryId, parsePlainRepositories, sortRepositories } from './repository.js';

function repository(name: string, path: string): GitRepository {
  return { id: asRepositoryId(path), name, folder: { kind: 'posix', path }, root: '/home/dev' };
}

describe('parsePlainRepositories', () => {
  /** Off by default, and a damaged file can only ever turn it off. */
  it('is on only for a literal true', () => {
    expect(parsePlainRepositories(true)).toBe(true);
    for (const value of [undefined, null, false, 'true', 1, {}, []]) {
      expect(parsePlainRepositories(value)).toBe(false);
    }
  });
});

describe('sortRepositories', () => {
  it('orders by name without regard to case, then by folder', () => {
    const sorted = sortRepositories([
      repository('web', '/home/dev/web'),
      repository('api', '/home/dev/work/api'),
      repository('API', '/home/dev/api'),
    ]);
    expect(sorted.map((entry) => entry.id as string)).toEqual([
      '/home/dev/api',
      '/home/dev/work/api',
      '/home/dev/web',
    ]);
  });
});
