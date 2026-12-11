// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { UpdateStatus } from '../../models/index.js';
import { fakeApi, updateAvailable } from './test-api.js';
import { useUpdate } from './useUpdate.js';

const NOW = new Date('2026-08-03T12:00:00Z').getTime();

/** An hour, so the interval never fires inside a test. */
const NEVER = 3_600_000;

describe('useUpdate', () => {
  it('asks on open, without forcing — the daily gate is the main process’s', async () => {
    const api = fakeApi();
    const { result } = renderHook(() => useUpdate(api, NOW, NEVER));

    await waitFor(() => {
      expect(result.current.summary.label).toBe('boxwarden 1.1.0 · up to date');
    });
    expect(api.updateStatus).toHaveBeenCalledWith(false);
  });

  it('shows no banner when there is nothing to say', async () => {
    const { result } = renderHook(() => useUpdate(fakeApi(), NOW, NEVER));
    await waitFor(() => {
      expect(result.current.summary.label).toContain('up to date');
    });
    expect(result.current.panel).toBeUndefined();
  });

  it('offers the banner and the footer line together when a release is newer', async () => {
    const api = fakeApi({ update: updateAvailable() });
    const { result } = renderHook(() => useUpdate(api, NOW, NEVER));

    await waitFor(() => {
      expect(result.current.panel).toBeDefined();
    });
    expect(result.current.panel?.headline).toBe('boxwarden 1.2.0 is available');
    expect(result.current.summary.label).toBe('boxwarden 1.1.0 · 1.2.0 available');
  });

  describe('dismissing', () => {
    it('takes the banner down and leaves the footer saying it exists', async () => {
      const dismissed = updateAvailable({
        outcome: { ...updateAvailable().outcome, dismissed: true } as UpdateStatus['outcome'],
      });
      const api = fakeApi({ update: updateAvailable() });
      api.dismissUpdate.mockResolvedValue(dismissed);

      const { result } = renderHook(() => useUpdate(api, NOW, NEVER));
      await waitFor(() => {
        expect(result.current.panel).toBeDefined();
      });

      await act(async () => {
        result.current.dismiss();
        await Promise.resolve();
      });

      await waitFor(() => {
        expect(result.current.panel).toBeUndefined();
      });
      // The one thing a dismissal must NOT do: make the update invisible.
      expect(result.current.summary.label).toBe('boxwarden 1.1.0 · 1.2.0 available');
    });

    it('names no version, so the renderer cannot silence one it was never shown', async () => {
      const api = fakeApi({ update: updateAvailable() });
      const { result } = renderHook(() => useUpdate(api, NOW, NEVER));
      await waitFor(() => {
        expect(result.current.panel).toBeDefined();
      });

      await act(async () => {
        result.current.dismiss();
        await Promise.resolve();
      });

      expect(api.dismissUpdate).toHaveBeenCalledWith();
    });

    it('brings a dismissed banner back when the footer line is clicked', async () => {
      const dismissed = updateAvailable({
        outcome: { ...updateAvailable().outcome, dismissed: true } as UpdateStatus['outcome'],
      });
      const api = fakeApi({ update: dismissed });
      const { result } = renderHook(() => useUpdate(api, NOW, NEVER));

      await waitFor(() => {
        expect(result.current.summary.label).toContain('1.2.0 available');
      });
      expect(result.current.panel).toBeUndefined();

      await act(async () => {
        result.current.act();
        await Promise.resolve();
      });

      // A dismissal the user cannot undo would hide the install instructions
      // until the NEXT release.
      await waitFor(() => {
        expect(result.current.panel).toBeDefined();
      });
    });
  });

  describe('the footer button', () => {
    it('forces a check when checks are on', async () => {
      const api = fakeApi();
      const { result } = renderHook(() => useUpdate(api, NOW, NEVER));
      await waitFor(() => {
        expect(api.updateStatus).toHaveBeenCalledWith(false);
      });

      await act(async () => {
        result.current.act();
        await Promise.resolve();
      });

      expect(api.updateStatus).toHaveBeenCalledWith(true);
      expect(api.setUpdateChecks).not.toHaveBeenCalled();
    });

    it('turns checks back on when they are off, rather than forcing a check that cannot happen', async () => {
      const off: UpdateStatus = { currentVersion: '1.1.0', outcome: { kind: 'disabled' } };
      const api = fakeApi({ update: off });
      const { result } = renderHook(() => useUpdate(api, NOW, NEVER));

      await waitFor(() => {
        expect(result.current.summary.label).toBe('boxwarden 1.1.0 · update checks off');
      });

      await act(async () => {
        result.current.act();
        await Promise.resolve();
      });

      expect(api.setUpdateChecks).toHaveBeenCalledWith(true);
    });
  });

  it('turns checks off through the bridge, so the choice outlives the window', async () => {
    const api = fakeApi({ update: updateAvailable() });
    const { result } = renderHook(() => useUpdate(api, NOW, NEVER));
    await waitFor(() => {
      expect(result.current.panel).toBeDefined();
    });

    await act(async () => {
      result.current.disable();
      await Promise.resolve();
    });

    expect(api.setUpdateChecks).toHaveBeenCalledWith(false);
  });

  it('reports a failed check where the answer would have been, not in the message bar', async () => {
    const api = fakeApi();
    api.updateStatus.mockRejectedValue(new Error('the bridge is gone'));
    const { result } = renderHook(() => useUpdate(api, NOW, NEVER));

    await waitFor(() => {
      expect(result.current.summary.label).toContain('update check failed');
    });
    // "Could not tell" must never render as "up to date".
    expect(result.current.summary.title).toContain('the bridge is gone');
  });

  it('does nothing at all without a bridge', () => {
    const { result } = renderHook(() => useUpdate(undefined, NOW, NEVER));
    expect(result.current.panel).toBeUndefined();
    expect(result.current.summary.label).toBe('boxwarden');
  });

  /**
   * One cadence, not two. There used to be a second, fast one for a download's
   * progress bar; with no download there is nothing that changes faster than a
   * release gets published, and a poll that ran anyway would be asking the main
   * process a question whose answer it already knows.
   */
  it('polls on one slow cadence and asks once on open', async () => {
    const api = fakeApi({ update: updateAvailable() });
    renderHook(() => useUpdate(api, NOW, NEVER));

    await waitFor(() => {
      expect(api.updateStatus).toHaveBeenCalled();
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(api.updateStatus).toHaveBeenCalledTimes(1);
    // Never a forced check on its own: the daily gate lives in the main
    // process, and `true` is the footer line's click.
    expect(api.updateStatus).toHaveBeenCalledWith(false);
  });

  describe('installing in place', () => {
    const withInstall = (install: UpdateStatus['install']): UpdateStatus => ({
      ...updateAvailable(),
      ...(install === undefined ? {} : { install }),
    });

    it('starts the download on the first click, naming nothing', async () => {
      const api = fakeApi({ update: withInstall({ kind: 'idle' }) });
      const { result } = renderHook(() => useUpdate(api, NOW, NEVER, NEVER));
      await waitFor(() => {
        expect(result.current.panel?.install?.label).toBe('Update to 1.2.0');
      });

      act(() => {
        result.current.install();
      });

      await waitFor(() => {
        expect(api.downloadUpdate).toHaveBeenCalledWith();
      });
      expect(api.installUpdate).not.toHaveBeenCalled();
    });

    it('restarts into a finished download instead of fetching it again', async () => {
      const api = fakeApi({ update: withInstall({ kind: 'ready' }) });
      const { result } = renderHook(() => useUpdate(api, NOW, NEVER, NEVER));
      await waitFor(() => {
        expect(result.current.panel?.install?.label).toBe('Restart to update');
      });

      act(() => {
        result.current.install();
      });

      await waitFor(() => {
        expect(api.installUpdate).toHaveBeenCalledWith();
      });
      expect(api.downloadUpdate).not.toHaveBeenCalled();
    });

    it('does nothing where the copy cannot replace itself', async () => {
      const api = fakeApi({ update: updateAvailable() });
      const { result } = renderHook(() => useUpdate(api, NOW, NEVER, NEVER));
      await waitFor(() => {
        expect(result.current.panel).toBeDefined();
      });

      act(() => {
        result.current.install();
      });

      expect(api.downloadUpdate).not.toHaveBeenCalled();
      expect(api.installUpdate).not.toHaveBeenCalled();
    });

    it('asks for progress while a download is in flight, and stops when it lands', async () => {
      const api = fakeApi({ update: withInstall({ kind: 'downloading', percent: 10 }) });
      const { result } = renderHook(() => useUpdate(api, NOW, NEVER, 10));
      await waitFor(() => {
        expect(result.current.panel?.install?.label).toBe('Downloading 10%');
      });

      api.updateStatus.mockResolvedValue(withInstall({ kind: 'ready' }));
      await waitFor(() => {
        expect(result.current.panel?.install?.label).toBe('Restart to update');
      });

      const asked = api.updateStatus.mock.calls.length;
      await new Promise((resolve) => setTimeout(resolve, 60));
      expect(api.updateStatus.mock.calls.length).toBe(asked);
    });
  });

  describe('the Settings switches', () => {
    it('reads prereleases as off unless the status says otherwise', async () => {
      const { result } = renderHook(() => useUpdate(fakeApi(), NOW, NEVER));
      await waitFor(() => {
        expect(result.current.summary.label).toContain('up to date');
      });
      expect(result.current.prereleases).toBe(false);
      expect(result.current.checksEnabled).toBe(true);
    });

    /** The switch shows the main process's answer, never the click. */
    it('asks the main process to opt in, and renders what it answers', async () => {
      const api = fakeApi();
      api.setUpdatePrereleases.mockResolvedValue({
        currentVersion: '1.1.0',
        outcome: { kind: 'current' },
        prereleases: true,
      });
      const { result } = renderHook(() => useUpdate(api, NOW, NEVER));

      act(() => {
        result.current.setPrereleases(true);
      });

      await waitFor(() => {
        expect(result.current.prereleases).toBe(true);
      });
      expect(api.setUpdatePrereleases).toHaveBeenCalledWith(true);
    });

    it('reports checks as off when the status is disabled', async () => {
      const api = fakeApi({ update: { currentVersion: '1.1.0', outcome: { kind: 'disabled' } } });
      const { result } = renderHook(() => useUpdate(api, NOW, NEVER));
      await waitFor(() => {
        expect(result.current.checksEnabled).toBe(false);
      });

      act(() => {
        result.current.setChecks(true);
      });
      await waitFor(() => {
        expect(api.setUpdateChecks).toHaveBeenCalledWith(true);
      });
    });
  });
});
