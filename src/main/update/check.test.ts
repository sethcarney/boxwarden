import { describe, expect, it, vi } from 'vitest';
import type { Release, UpdatePreferences } from '../../models/index.js';
import { RELEASE_URL_PREFIX } from '../../models/index.js';
import { UpdateChecker } from './check.js';

/**
 * The shell has tests because its two jobs — a clock and a cache — are exactly
 * where this feature can go quietly wrong:
 *
 *   - a cache that outranks a freshly written preference makes "Not now" look
 *     like a dead button;
 *   - a failed check written down as "checked" goes silent for a day;
 *   - a daily gate that forgets across launches turns "daily" into "every time
 *     you open the app".
 *
 * None of those show up in the pure layer, and none of them need a network:
 * the fetch is a parameter, so this file drives the whole state machine with a
 * `vi.fn` and a fixed clock.
 */

const RELEASE: Release = {
  version: '1.2.0',
  tag: 'v1.2.0',
  url: `${RELEASE_URL_PREFIX}tag/v1.2.0`,
  assets: [{ name: 'boxwarden_1.2.0_amd64.deb', url: `${RELEASE_URL_PREFIX}download/x.deb` }],
};

const NOON = new Date('2026-08-03T12:00:00Z');

function checker(
  options: {
    readonly preferences?: UpdatePreferences;
    readonly supported?: boolean;
    readonly release?: Release | undefined;
    readonly fetchRelease?: () => Promise<Release | undefined>;
    readonly now?: Date;
  } = {},
) {
  let preferences: UpdatePreferences = options.preferences ?? { enabled: true, prereleases: false };
  const persist = vi.fn((next: UpdatePreferences) => {
    preferences = next;
  });
  const fetchRelease = vi.fn(
    options.fetchRelease ??
      (() => Promise.resolve('release' in options ? options.release : RELEASE)),
  );

  const subject = new UpdateChecker({
    currentVersion: '1.1.0',
    installKind: 'deb',
    arch: 'x64',
    supported: options.supported ?? true,
    fetchRelease,
    now: () => options.now ?? NOON,
    preferences: () => preferences,
    persist,
  });

  return { subject, fetchRelease, persist, saved: () => preferences };
}

describe('UpdateChecker', () => {
  it('checks, reports what it found, and writes the release down', async () => {
    const { subject, fetchRelease, saved } = checker();

    const status = await subject.status(false);

    expect(fetchRelease).toHaveBeenCalledTimes(1);
    expect(status.outcome).toMatchObject({ kind: 'available', dismissed: false });
    expect(saved().lastCheckedAt).toEqual(NOON);
    expect(saved().lastRelease).toEqual(RELEASE);
  });

  it('never contacts GitHub in a development build', async () => {
    const { subject, fetchRelease } = checker({ supported: false });

    const status = await subject.status(true);

    expect(fetchRelease).not.toHaveBeenCalled();
    expect(status.outcome.kind).toBe('unsupported');
  });

  describe('the daily gate', () => {
    it('does not ask again inside the day', async () => {
      const { subject, fetchRelease } = checker();
      await subject.status(false);
      await subject.status(false);
      await subject.status(false);

      expect(fetchRelease).toHaveBeenCalledTimes(1);
    });

    /** The relaunch case: the answer has to survive the process that found it. */
    it('answers from the remembered release after a restart, without asking', async () => {
      const { subject, fetchRelease } = checker({
        preferences: {
          enabled: true,
          prereleases: false,
          lastCheckedAt: new Date('2026-08-03T09:00:00Z'),
          lastRelease: RELEASE,
        },
      });

      const status = await subject.status(false);

      // Without this, quitting five minutes after the banner appeared would
      // hide it until tomorrow — which looks exactly like a broken check.
      expect(fetchRelease).not.toHaveBeenCalled();
      expect(status.outcome).toMatchObject({ kind: 'available' });
      expect(status.checkedAt).toEqual(new Date('2026-08-03T09:00:00Z'));
    });

    it('asks again once a day has passed', async () => {
      const { subject, fetchRelease } = checker({
        preferences: {
          enabled: true,
          prereleases: false,
          lastCheckedAt: new Date('2026-08-02T09:00:00Z'),
        },
      });

      await subject.status(false);
      expect(fetchRelease).toHaveBeenCalledTimes(1);
    });

    it('asks now when forced', async () => {
      const { subject, fetchRelease } = checker({
        preferences: {
          enabled: true,
          prereleases: false,
          lastCheckedAt: NOON,
          lastRelease: RELEASE,
        },
      });

      await subject.status(true);
      expect(fetchRelease).toHaveBeenCalledTimes(1);
    });

    it('does not stack overlapping requests', async () => {
      let release: (value: Release) => void = () => undefined;
      const { subject, fetchRelease } = checker({
        fetchRelease: () =>
          new Promise<Release>((resolve) => {
            release = resolve;
          }),
      });

      const first = subject.status(false);
      const second = subject.status(true);
      release(RELEASE);

      expect(await first).toEqual(await second);
      expect(fetchRelease).toHaveBeenCalledTimes(1);
    });
  });

  describe('a failed check', () => {
    it('is reported as a failure, never as up to date', async () => {
      const { subject } = checker({
        fetchRelease: () => Promise.reject(new Error('GitHub answered HTTP 500.')),
      });

      const status = await subject.status(false);
      expect(status.outcome).toEqual({ kind: 'failed', message: 'GitHub answered HTTP 500.' });
    });

    it('does not consume the day, so a laptop that comes back online finds out then', async () => {
      const { subject, persist, saved } = checker({
        fetchRelease: () => Promise.reject(new Error('offline')),
      });

      await subject.status(false);

      expect(persist).not.toHaveBeenCalled();
      expect(saved().lastCheckedAt).toBeUndefined();
    });

    it('survives a later poll rather than being replaced by a stale "current"', async () => {
      const { subject } = checker({
        preferences: { enabled: true, prereleases: false, lastCheckedAt: NOON },
        fetchRelease: () => Promise.reject(new Error('offline')),
      });

      await subject.status(true);
      // The gate now says "not due", so this answers from memory — and what is
      // in memory is a check that did not complete.
      expect((await subject.status(false)).outcome.kind).toBe('failed');
    });
  });

  describe('dismissing', () => {
    it('takes effect immediately, rather than being swallowed by the cache', async () => {
      const { subject, saved } = checker();
      await subject.status(false);

      const status = await subject.dismiss();

      expect(saved().dismissedVersion).toBe('1.2.0');
      expect(status.outcome).toMatchObject({ kind: 'available', dismissed: true });
    });

    it('dismisses the version it last offered, not one it was handed', async () => {
      const { subject, saved } = checker();
      await subject.status(false);
      await subject.dismiss();

      expect(saved().dismissedVersion).toBe(RELEASE.version);
    });

    it('does nothing when there is no update to dismiss', async () => {
      const { subject, persist } = checker({ release: undefined });
      await subject.status(false);
      persist.mockClear();

      const status = await subject.dismiss();

      expect(status.outcome.kind).toBe('current');
      expect(persist).not.toHaveBeenCalled();
    });
  });

  describe('turning checks off', () => {
    it('stops asking, and says so', async () => {
      const { subject, fetchRelease, saved } = checker();
      await subject.status(false);
      fetchRelease.mockClear();

      const status = await subject.setEnabled(false);

      expect(status.outcome).toEqual({ kind: 'disabled' });
      expect(saved().enabled).toBe(false);
      // Including when the renderer forces one: `force` skips the daily gate,
      // not the user's decision.
      await subject.status(true);
      expect(fetchRelease).not.toHaveBeenCalled();
    });

    it('looks straight away when turned back on', async () => {
      const { subject, fetchRelease } = checker({
        preferences: { enabled: false, prereleases: false, lastCheckedAt: NOON },
      });

      const status = await subject.setEnabled(true);

      // Answering "is there an update?" tomorrow is not answering it.
      expect(fetchRelease).toHaveBeenCalledTimes(1);
      expect(status.outcome).toMatchObject({ kind: 'available' });
    });
  });

  describe('prerelease versions', () => {
    const CANDIDATE: Release = {
      version: '1.3.0-rc.1',
      tag: 'v1.3.0-rc.1',
      url: `${RELEASE_URL_PREFIX}tag/v1.3.0-rc.1`,
      assets: [],
      prerelease: true,
    };

    it('asks for stable releases only, unless the user opted in', async () => {
      const { subject, fetchRelease } = checker();
      const status = await subject.status(false);

      expect(fetchRelease).toHaveBeenCalledWith(false);
      expect(status.prereleases).toBeUndefined();
    });

    it('opts in, writes it down, and looks again at once', async () => {
      const { subject, fetchRelease, saved } = checker({
        preferences: { enabled: true, prereleases: false, lastCheckedAt: NOON },
        release: CANDIDATE,
      });

      const status = await subject.setPrereleases(true);

      expect(saved().prereleases).toBe(true);
      // Inside the daily window, and asked anyway: the question just changed.
      expect(fetchRelease).toHaveBeenCalledWith(true);
      expect(status.prereleases).toBe(true);
      expect(status.outcome).toMatchObject({ kind: 'available', release: CANDIDATE });
    });

    /** Opting out must not leave a candidate on offer from the remembered check. */
    it('stops offering a remembered prerelease once opted out', async () => {
      const { subject } = checker({
        preferences: {
          enabled: true,
          prereleases: true,
          lastCheckedAt: NOON,
          lastRelease: CANDIDATE,
        },
        // What `/releases/latest` says once prereleases are not asked for.
        release: undefined,
      });
      expect((await subject.status(false)).outcome.kind).toBe('available');

      const status = await subject.setPrereleases(false);

      expect(status.outcome).toEqual({ kind: 'current' });
      expect(status.prereleases).toBeUndefined();
    });

    it('does not turn checks on', async () => {
      const { subject, fetchRelease } = checker({
        preferences: { enabled: false, prereleases: false },
      });

      const status = await subject.setPrereleases(true);

      expect(status.outcome).toEqual({ kind: 'disabled' });
      expect(status.prereleases).toBe(true);
      expect(fetchRelease).not.toHaveBeenCalled();
    });
  });
});
