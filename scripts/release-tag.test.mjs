/**
 * Covers scripts/release-tag.mjs, which decides whether a push to main gets
 * tagged. Tested for the reason check-release-version is: it runs when nobody
 * is watching, and what it creates cannot be taken back.
 */
import { describe, expect, it } from 'vitest';
import { planReleaseTag, tagExistsFromStatus } from './release-tag.mjs';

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

describe('tagExistsFromStatus', () => {
  it('reads 200 as a tag that exists and 404 as one that does not', () => {
    expect(tagExistsFromStatus(200)).toBe(true);
    expect(tagExistsFromStatus(404)).toBe(false);
  });

  /**
   * "Could not look" must not read as "not there": the next step creates a
   * tag, and it would be creating one on a guess.
   */
  it.each([401, 403, 429, 500, 503])('throws on %i instead of guessing', (status) => {
    expect(() => tagExistsFromStatus(status)).toThrow(/Could not tell/);
  });
});
