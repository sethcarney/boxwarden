/**
 * Covers scripts/release-tag.mjs, which decides whether a push to main gets
 * tagged. Tested for the reason check-release-version is: it runs when nobody
 * is watching, and what it creates cannot be taken back.
 */
import { describe, expect, it } from 'vitest';
import { planReleaseTag, tagExistsIn } from './release-tag.mjs';

describe('planReleaseTag', () => {
  it('releases a version that has no tag yet', () => {
    expect(planReleaseTag({ version: '0.6.0', tagExists: false })).toEqual({
      action: 'release',
      tag: 'v0.6.0',
    });
  });

  it('releases a prerelease under its full version', () => {
    expect(planReleaseTag({ version: '1.0.0-rc.1', tagExists: false })).toEqual({
      action: 'release',
      tag: 'v1.0.0-rc.1',
    });
  });

  /**
   * The ordinary case, and the reason the trigger can be "package.json
   * changed" rather than a diff of one field: a dependency bump.
   */
  it('does nothing when the version already has its tag', () => {
    const plan = planReleaseTag({ version: '0.5.1', tagExists: true });
    expect(plan.action).toBe('skip');
    expect(plan.reason).toContain('v0.5.1 already exists');
  });

  it('refuses the 0.0.0 placeholder rather than tagging it', () => {
    const plan = planReleaseTag({ version: '0.0.0', tagExists: false });
    expect(plan.action).toBe('refuse');
    expect(plan.reason).toContain('placeholder');
  });

  it.each(['1.0', 'v1.0.0', '', undefined, 7])('refuses %j, which is not a version', (version) => {
    expect(planReleaseTag({ version, tagExists: false }).action).toBe('refuse');
  });

  it('refuses a bad version even when told a tag exists, so nothing downstream sees it', () => {
    expect(planReleaseTag({ version: '1.0', tagExists: true }).action).toBe('refuse');
  });
});

describe('tagExistsIn', () => {
  const listing = 'refs/tags/v0.5.0\nrefs/tags/v0.6.0-rc.1\nrefs/tags/v1.0.0\n';

  it('finds a tag that is listed', () => {
    expect(tagExistsIn(listing, 'v0.5.0')).toBe(true);
    expect(tagExistsIn(listing, 'v1.0.0')).toBe(true);
  });

  /** A candidate must not stand in for the release it leads to, nor 1.0.0 for 1.0.0-rc.1. */
  it('matches the whole name, not a prefix of one', () => {
    expect(tagExistsIn(listing, 'v0.6.0')).toBe(false);
    expect(tagExistsIn(listing, 'v1.0')).toBe(false);
  });

  it('finds nothing in a repository with no tags', () => {
    expect(tagExistsIn('', 'v0.6.0')).toBe(false);
  });

  it('tolerates Windows line endings', () => {
    expect(tagExistsIn('refs/tags/v0.6.0\r\n', 'v0.6.0')).toBe(true);
  });
});
