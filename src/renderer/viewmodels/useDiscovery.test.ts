// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { asContainerId } from '../../models/index.js';
import type { DevContainer, EngineId } from '../../models/index.js';
import type { ActionResult } from '../../shared/ipc.js';
import { devContainer } from '../test-fixtures.js';
import { stubNotices } from './test-notices.js';
import { fakeApi, snapshot, unreachableSnapshot } from './test-api.js';
import { REFRESH_INTERVAL_MS, useDiscovery } from './useDiscovery.js';

/**
 * The Docker ViewModel, driven with no DOM beyond what `renderHook` needs and
 * no Docker at all. Everything asserted here used to live inside App.tsx, where
 * reaching it meant mounting the whole application.
 */

const running = devContainer();

const stopped = devContainer({
  id: devContainer().id,
  runtime: { state: 'exited', exitCode: 0, finishedAt: new Date('2026-08-01T11:00:00Z') },
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

describe('useDiscovery', () => {
  it('takes a reading immediately, so the first paint is not an empty list', async () => {
    const api = fakeApi({ snapshot: snapshot({ containers: [running] }) });
    const notices = stubNotices();
    const { result } = renderHook(() => useDiscovery(api, notices, 'vscode', 'gnome-terminal'));

    expect(result.current.loading).toBe(true);
    await waitFor(() => {
      expect(result.current.containers).toHaveLength(1);
    });
    expect(result.current.loading).toBe(false);
    expect(api.discover).toHaveBeenCalledTimes(1);
  });

  it('reports a rejected discover instead of showing an empty list', async () => {
    const api = fakeApi();
    api.discover.mockRejectedValue(new Error('socket gone'));
    const notices = stubNotices();

    renderHook(() => useDiscovery(api, notices, 'vscode', 'gnome-terminal'));

    await waitFor(() => {
      expect(notices.showThrown).toHaveBeenCalled();
    });
  });

  /**
   * The busy set is what stops a card from looking actionable mid-stop, and the
   * re-read afterwards is what stops the row from showing the state we hoped
   * for rather than the one Docker reports.
   */
  it('marks a container busy for the duration of a start, then re-reads', async () => {
    const api = fakeApi({ snapshot: snapshot({ containers: [stopped] }) });
    const gate = deferred<ActionResult>();
    api.start.mockReturnValue(gate.promise);

    const notices = stubNotices();
    const { result } = renderHook(() => useDiscovery(api, notices, 'vscode', 'gnome-terminal'));
    await waitFor(() => {
      expect(result.current.containers).toHaveLength(1);
    });

    act(() => {
      result.current.start(stopped);
    });
    await waitFor(() => {
      expect(result.current.isBusy(stopped.id)).toBe(true);
    });
    expect(result.current.anyBusy).toBe(true);

    await act(async () => {
      gate.resolve({ ok: true });
      await gate.promise;
    });

    await waitFor(() => {
      expect(result.current.isBusy(stopped.id)).toBe(false);
    });
    expect(api.discover).toHaveBeenCalledTimes(2);
  });

  it('kills through its own verb, and the busy claim says so', async () => {
    const api = fakeApi({ snapshot: snapshot({ containers: [running] }) });
    const gate = deferred<ActionResult>();
    api.kill.mockReturnValue(gate.promise);

    const notices = stubNotices();
    const { result } = renderHook(() => useDiscovery(api, notices, 'vscode', 'gnome-terminal'));
    await waitFor(() => {
      expect(result.current.containers).toHaveLength(1);
    });

    act(() => {
      result.current.kill(running);
    });
    await waitFor(() => {
      expect(result.current.busyVerb(running.id)).toBe('kill');
    });
    expect(api.kill).toHaveBeenCalledWith(running.id);

    await act(async () => {
      gate.resolve({ ok: true });
      await gate.promise;
    });
    await waitFor(() => {
      expect(result.current.isBusy(running.id)).toBe(false);
    });
  });

  /**
   * The overlap the whole verb exists for: a stop that hangs, and a kill fired
   * at it. The kill landing must release only its OWN claim — released by id,
   * it would clear the stop's too and re-enable every button while the stop is
   * still in flight against a container that did not die.
   */
  it("a kill landing mid-stop releases its own claim and leaves the stop's", async () => {
    const api = fakeApi({ snapshot: snapshot({ containers: [running] }) });
    const hangingStop = deferred<ActionResult>();
    const killGate = deferred<ActionResult>();
    api.stop.mockReturnValue(hangingStop.promise);
    api.kill.mockReturnValue(killGate.promise);

    const notices = stubNotices();
    const { result } = renderHook(() => useDiscovery(api, notices, 'vscode', 'gnome-terminal'));
    await waitFor(() => {
      expect(result.current.containers).toHaveLength(1);
    });

    act(() => {
      result.current.stop(running);
    });
    await waitFor(() => {
      expect(result.current.busyVerb(running.id)).toBe('stop');
    });

    // The kill supersedes the stop as the claim the buttons reflect.
    act(() => {
      result.current.kill(running);
    });
    await waitFor(() => {
      expect(result.current.busyVerb(running.id)).toBe('kill');
    });

    await act(async () => {
      killGate.resolve({ ok: true });
      await killGate.promise;
    });

    // The stop has not landed, so the container is still busy — with the
    // stop's claim back in front.
    await waitFor(() => {
      expect(result.current.busyVerb(running.id)).toBe('stop');
    });
    expect(result.current.isBusy(running.id)).toBe(true);

    await act(async () => {
      hangingStop.resolve({ ok: true });
      await hangingStop.promise;
    });
    await waitFor(() => {
      expect(result.current.isBusy(running.id)).toBe(false);
    });
  });

  /**
   * A rebuild runs for minutes, and it must NOT freeze the poll the way the
   * short verbs do — a frozen poll during a rebuild freezes every other card
   * on screen, and hides the one interesting thing this action produces: the
   * container going away and coming back. Fake timers, same reasons as the
   * hidden-window suite below.
   */
  it('keeps polling while a rebuild is in flight', async () => {
    vi.useFakeTimers();
    const notices = stubNotices();
    const api = fakeApi({ snapshot: snapshot({ containers: [running] }) });
    // A promise that never lands — the executor ignores its resolvers on
    // purpose, which is the eslint exception being suppressed.
    // eslint-disable-next-line @typescript-eslint/no-empty-function
    api.rebuild.mockReturnValue(new Promise(() => {}));

    try {
      const { result } = renderHook(() => useDiscovery(api, notices, 'vscode', undefined));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(api.discover).toHaveBeenCalledTimes(1);

      act(() => {
        result.current.rebuild(running as DevContainer);
      });
      expect(result.current.busyVerb(running.id)).toBe('rebuild');
      expect(notices.showInfo.mock.calls.at(-1)?.[0]).toContain('few minutes');

      await act(async () => {
        await vi.advanceTimersByTimeAsync(REFRESH_INTERVAL_MS * 3);
      });
      // Three more readings landed while the rebuild ran. A stop in the same
      // position holds the poll — that contrast is the point.
      expect(api.discover.mock.calls.length).toBeGreaterThan(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('reports a lifecycle failure as a message rather than swallowing it', async () => {
    const api = fakeApi({ snapshot: snapshot({ containers: [stopped] }) });
    api.start.mockResolvedValue({ ok: false, message: 'no such image' });
    const notices = stubNotices();

    const { result } = renderHook(() => useDiscovery(api, notices, 'vscode', 'gnome-terminal'));
    await waitFor(() => {
      expect(result.current.containers).toHaveLength(1);
    });

    await act(async () => {
      result.current.start(stopped);
      await vi.waitFor(() => {
        expect(notices.showError).toHaveBeenCalledWith('no such image');
      });
    });
  });

  /**
   * The renderer chooses between two launches and names neither command: the
   * mode is the whole of what it says, and the main process runs its own copy.
   */
  it('opens a plain shell and the quick command as two modes of one verb', async () => {
    const api = fakeApi({ snapshot: snapshot({ containers: [running] }) });
    const notices = stubNotices();
    const { result } = renderHook(() => useDiscovery(api, notices, 'vscode', 'gnome-terminal'));
    await waitFor(() => {
      expect(result.current.containers).toHaveLength(1);
    });

    await act(async () => {
      result.current.openTerminal(running);
      await vi.waitFor(() => {
        expect(api.openTerminal).toHaveBeenCalledWith(running.id, 'gnome-terminal', 'shell');
      });
    });
    await act(async () => {
      result.current.runQuickCommand(running);
      await vi.waitFor(() => {
        expect(api.openTerminal).toHaveBeenCalledWith(
          running.id,
          'gnome-terminal',
          'quick-command',
        );
      });
    });
  });

  it('offers the exec command to copy when the quick command cannot be launched', async () => {
    const api = fakeApi({ snapshot: snapshot({ containers: [running] }) });
    api.openTerminal.mockResolvedValue({
      ok: false,
      code: 'terminal-not-found',
      message: 'Could not find GNOME Terminal on this machine.',
      command: "'docker' 'exec'",
    });
    const notices = stubNotices();
    const { result } = renderHook(() => useDiscovery(api, notices, 'vscode', 'gnome-terminal'));
    await waitFor(() => {
      expect(result.current.containers).toHaveLength(1);
    });

    await act(async () => {
      result.current.runQuickCommand(running);
      await vi.waitFor(() => {
        expect(notices.showError).toHaveBeenCalledWith(
          'Could not find GNOME Terminal on this machine.',
        );
      });
    });
    expect(notices.rememberFallback).toHaveBeenCalledWith({
      label: 'Copy command',
      value: "'docker' 'exec'",
    });
  });

  /**
   * `allSettled`, not `all`: one service failing to start must not abandon its
   * siblings half-started, and the failures are reported together.
   */
  it('starts every eligible member of a group and collects the failures', async () => {
    const a = devContainer({ name: 'db', runtime: stopped.runtime });
    const b = devContainer({ name: 'cache', runtime: stopped.runtime });
    const api = fakeApi({ snapshot: snapshot({ containers: [a, b] }) });
    api.start.mockResolvedValueOnce({ ok: true }).mockResolvedValueOnce({
      ok: false,
      message: 'port in use',
    });
    const notices = stubNotices();

    const { result } = renderHook(() => useDiscovery(api, notices, 'vscode', 'gnome-terminal'));
    await waitFor(() => {
      expect(result.current.containers).toHaveLength(2);
    });

    await act(async () => {
      result.current.startAll([a, b]);
      await vi.waitFor(() => {
        expect(notices.showError).toHaveBeenCalled();
      });
    });

    expect(api.start).toHaveBeenCalledTimes(2);
    expect(notices.showError).toHaveBeenCalledWith(expect.stringContaining('1 of 2'));
    expect(notices.showError).toHaveBeenCalledWith(expect.stringContaining('port in use'));
  });

  /** A running container has nothing to start, so the group action is a no-op. */
  it('does not call start for a group whose members are all running', async () => {
    const api = fakeApi({ snapshot: snapshot({ containers: [running] }) });
    const notices = stubNotices();
    const { result } = renderHook(() => useDiscovery(api, notices, 'vscode', 'gnome-terminal'));
    await waitFor(() => {
      expect(result.current.containers).toHaveLength(1);
    });

    act(() => {
      result.current.startAll([running]);
    });
    expect(api.start).not.toHaveBeenCalled();
  });

  /**
   * Up to five seconds of showing containers from the engine the user just
   * switched away from would read as the setting having failed.
   */
  it('paints an engine change immediately and re-reads', async () => {
    const api = fakeApi();
    const notices = stubNotices();
    const { result } = renderHook(() => useDiscovery(api, notices, 'vscode', 'gnome-terminal'));
    await waitFor(() => {
      expect(result.current.snapshot).toBeDefined();
    });

    await act(async () => {
      result.current.selectEngine({ kind: 'only', id: 'unix:/var/run/docker.sock' as EngineId });
      await vi.waitFor(() => {
        expect(api.selectEngine).toHaveBeenCalled();
      });
    });

    await waitFor(() => {
      expect(api.discover).toHaveBeenCalledTimes(2);
    });
  });

  it('groups compose members together and leaves lone containers alone', async () => {
    const workspace = devContainer({
      name: 'ws',
      labels: { localFolderRaw: '/x', composeProject: 'app' },
    });
    const db = devContainer({
      name: 'db',
      labels: { localFolderRaw: '/x', composeProject: 'app' },
    });
    const lone = devContainer({ name: 'solo' });
    const api = fakeApi({ snapshot: snapshot({ containers: [workspace, db, lone] }) });

    const notices = stubNotices();
    const { result } = renderHook(() => useDiscovery(api, notices, 'vscode', 'gnome-terminal'));
    await waitFor(() => {
      expect(result.current.groups).toHaveLength(2);
    });
    expect(result.current.groups[0]?.kind).toBe('compose');
    expect(result.current.groups[1]?.kind).toBe('single');
  });

  it('reports the engine as unreachable rather than pretending the list is complete', async () => {
    const api = fakeApi({ snapshot: unreachableSnapshot() });
    const notices = stubNotices();
    const { result } = renderHook(() => useDiscovery(api, notices, 'vscode', 'gnome-terminal'));

    await waitFor(() => {
      expect(result.current.snapshot).toBeDefined();
    });
    expect(result.current.dockerOk).toBe(false);
    expect(result.current.engine?.label).toBe('No container engine');
  });

  /**
   * The id and the editor, and nothing after them.
   *
   * There used to be a third argument choosing between focusing the open
   * window and opening a second one, and the second thing does not exist: an
   * editor handed a folder URI one of its windows already has raises that
   * window whatever flags it was given. This pins the verb back at two
   * arguments so the mode cannot creep back in from the renderer's side.
   */
  it('asks to open with the container id and the editor, and no mode', async () => {
    const api = fakeApi({ snapshot: snapshot({ containers: [running] }) });
    const notices = stubNotices();
    const { result } = renderHook(() => useDiscovery(api, notices, 'vscode', undefined));
    await waitFor(() => {
      expect(result.current.containers).toHaveLength(1);
    });

    await act(async () => {
      result.current.open(running as DevContainer);
      await vi.waitFor(() => {
        expect(api.openInEditor).toHaveBeenCalledWith(running.id, 'vscode');
      });
    });
    expect(notices.showInfo).toHaveBeenCalledWith(expect.stringContaining('Opening'));
  });

  it('keeps a failed open URI for the copy button', async () => {
    const api = fakeApi({ snapshot: snapshot({ containers: [running] }) });
    api.openInEditor = vi.fn(() =>
      Promise.resolve({
        ok: false as const,
        code: 'launch-failed' as const,
        message: 'could not spawn code',
        uri: 'vscode-remote://dev-container+abc/workspaces/webapp',
      }),
    ) as unknown as typeof api.openInEditor;
    const notices = stubNotices();

    const { result } = renderHook(() => useDiscovery(api, notices, 'vscode', 'gnome-terminal'));
    await waitFor(() => {
      expect(result.current.containers).toHaveLength(1);
    });

    await act(async () => {
      result.current.open(running as DevContainer);
      await vi.waitFor(() => {
        expect(notices.rememberFallback).toHaveBeenCalledWith({
          label: 'Copy URI',
          value: 'vscode-remote://dev-container+abc/workspaces/webapp',
        });
      });
    });
    expect(notices.showError).toHaveBeenCalledWith('could not spawn code');
  });

  /**
   * The five-second poll is the most expensive thing this app does — a probe of
   * every candidate endpoint, then a list and an inspect per container, and on
   * Windows a pass through WSL discovery underneath all of it. Running it
   * against a minimised window is pure cost.
   */
  describe('while the window is hidden', () => {
    /**
     * `document.hidden` is a getter with no setter, so it is redefined on the
     * instance rather than assigned. Deleted again by the returned function,
     * which uncovers the prototype's own getter — leaving a jsdom global
     * patched leaks into whatever test runs next in this file.
     */
    function hide(hidden: boolean) {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
      return () => {
        // Reflect rather than `delete`: `Document.hidden` is readonly in the
        // DOM lib, so the operator is a type error even though the property is
        // an own, configurable one at runtime.
        Reflect.deleteProperty(document, 'hidden');
      };
    }

    /**
     * Fake timers, because the interval is a module constant: a real-time wait
     * short enough for a test never reaches the first tick, so the assertion
     * would pass whether or not the guard existed. The visible case below is
     * the control that proves this one is measuring something.
     */
    async function pollsIn(hidden: boolean, ms: number): Promise<number> {
      vi.useFakeTimers();
      const restore = hide(hidden);
      // Built ONCE, outside the render callback. `stubNotices()` returns a new
      // object each call, and a new notices object gives `refresh` a new
      // identity, which re-runs the poll effect — the test would then see the
      // mount reading several times and blame the interval. Same trap
      // CLAUDE.md describes for this exact hook.
      const notices = stubNotices();
      const api = fakeApi();

      try {
        renderHook(() => useDiscovery(api, notices, 'vscode', undefined));
        // The reading on mount happens either way: an empty list for five
        // seconds is the thing that reading exists to prevent, hidden or not.
        await act(async () => {
          await vi.advanceTimersByTimeAsync(0);
        });
        expect(api.discover).toHaveBeenCalledTimes(1);

        await act(async () => {
          await vi.advanceTimersByTimeAsync(ms);
        });
        return api.discover.mock.calls.length - 1;
      } finally {
        restore();
        vi.useRealTimers();
      }
    }

    it('does not poll', async () => {
      expect(await pollsIn(true, REFRESH_INTERVAL_MS * 6)).toBe(0);
    });

    it('polls normally when the window is visible', async () => {
      // The control. Without it, the assertion above would still pass if the
      // interval had been deleted outright.
      expect(await pollsIn(false, REFRESH_INTERVAL_MS * 6)).toBeGreaterThan(0);
    });

    it('catches up the moment the window comes back', async () => {
      const restore = hide(false);
      const notices = stubNotices();
      const api = fakeApi();

      try {
        const { result } = renderHook(() => useDiscovery(api, notices, 'vscode', undefined));

        // Waited to COMPLETION, not just to the call: `refresh` guards on an
        // in-flight request, so dispatching while the first one is still open
        // would be dropped and the test would blame the listener.
        await waitFor(() => {
          expect(result.current.snapshot).toBeDefined();
        });

        await act(async () => {
          document.dispatchEvent(new Event('visibilitychange'));
          await Promise.resolve();
        });

        // Containers are quite often started from a terminal while boxwarden is
        // in the background; waiting out the interval to notice is the
        // difference between "it saw that" and "I had to click something".
        await waitFor(() => {
          expect(api.discover).toHaveBeenCalledTimes(2);
        });
      } finally {
        restore();
      }
    });
  });

  it('removes through its own verb, says so, and re-reads', async () => {
    const api = fakeApi({ snapshot: snapshot({ containers: [stopped] }) });
    const notices = stubNotices();
    const { result } = renderHook(() => useDiscovery(api, notices, 'vscode', 'gnome-terminal'));
    await waitFor(() => {
      expect(result.current.containers).toHaveLength(1);
    });

    act(() => {
      result.current.remove(stopped);
    });
    await waitFor(() => {
      expect(notices.showInfo).toHaveBeenCalledWith(`Removed webapp (${stopped.name}).`);
    });
    expect(api.remove).toHaveBeenCalledWith(stopped.id);
    await waitFor(() => {
      expect(result.current.isBusy(stopped.id)).toBe(false);
    });
    expect(api.discover.mock.calls.length).toBeGreaterThan(1);
  });

  it('reports a refused remove instead of announcing one', async () => {
    const api = fakeApi({ snapshot: snapshot({ containers: [running] }) });
    api.remove.mockResolvedValue({ ok: false, message: 'Stop it first.' });
    const notices = stubNotices();
    const { result } = renderHook(() => useDiscovery(api, notices, 'vscode', 'gnome-terminal'));
    await waitFor(() => {
      expect(result.current.containers).toHaveLength(1);
    });

    act(() => {
      result.current.remove(running);
    });
    await waitFor(() => {
      expect(notices.showError).toHaveBeenCalledWith('Stop it first.');
    });
    expect(notices.showInfo).not.toHaveBeenCalled();
  });

  it('asks to close the editor window by container id, and claims the verb', async () => {
    const api = fakeApi({ snapshot: snapshot({ containers: [running] }) });
    const gate = deferred<ActionResult>();
    api.closeEditorWindow.mockReturnValue(gate.promise);
    const notices = stubNotices();
    const { result } = renderHook(() => useDiscovery(api, notices, 'vscode', 'gnome-terminal'));
    await waitFor(() => {
      expect(result.current.containers).toHaveLength(1);
    });

    act(() => {
      result.current.closeWindow(running);
    });
    await waitFor(() => {
      expect(result.current.busyVerb(running.id)).toBe('close-window');
    });
    expect(api.closeEditorWindow).toHaveBeenCalledWith(running.id);

    await act(async () => {
      gate.resolve({ ok: false, message: 'No VS Code window for webapp was found.' });
      await gate.promise;
    });
    await waitFor(() => {
      expect(notices.showError).toHaveBeenCalledWith('No VS Code window for webapp was found.');
    });
  });

  it('files the list under Running and Stopped', async () => {
    const other = devContainer({
      id: asContainerId('b'.repeat(64)),
      name: 'other',
      runtime: { state: 'exited', exitCode: 0, finishedAt: new Date('2026-08-01T11:00:00Z') },
    });
    const api = fakeApi({ snapshot: snapshot({ containers: [running, other] }) });
    const notices = stubNotices();
    const { result } = renderHook(() => useDiscovery(api, notices, 'vscode', 'gnome-terminal'));
    await waitFor(() => {
      expect(result.current.sections.map((section) => section.key)).toEqual(['running', 'stopped']);
    });
  });
});
