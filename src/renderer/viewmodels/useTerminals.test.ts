// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { containerSettingsKey } from '../../models/index.js';
import { devContainer } from '../test-fixtures.js';
import { fakeApi } from './test-api.js';
import { stubNotices } from './test-notices.js';
import { useTerminals } from './useTerminals.js';

const GNOME = { id: 'gnome-terminal', displayName: 'GNOME Terminal', available: true } as const;
const XTERM = { id: 'xterm', displayName: 'xterm', available: true } as const;
const MISSING = { id: 'konsole', displayName: 'Konsole', available: false } as const;

describe('useTerminals', () => {
  /**
   * The probe order in src/main/terminal/targets.ts IS the preference order, so
   * "first available" is the whole selection rule. Picking the first entry
   * regardless would default a GNOME user to a Konsole that is not installed.
   */
  it('defaults to the first emulator that was actually found', async () => {
    const api = fakeApi({ terminals: [MISSING, GNOME, XTERM] });
    const { result } = renderHook(() => useTerminals(api, stubNotices()));

    await waitFor(() => {
      expect(result.current.terminalId).toBe('gnome-terminal');
    });
    expect(result.current.terminalAvailable).toBe(true);
    expect(result.current.terminalName).toBe('GNOME Terminal');
  });

  /**
   * Unlike editors there is no fixed fallback: no terminal emulator ships on
   * every machine. Undefined is what disables the button with a reason instead
   * of offering a dead one.
   */
  it('selects nothing when none was found', async () => {
    const api = fakeApi({ terminals: [MISSING] });
    const { result } = renderHook(() => useTerminals(api, stubNotices()));

    await waitFor(() => {
      expect(result.current.terminals).toHaveLength(1);
    });
    expect(result.current.terminalId).toBeUndefined();
    expect(result.current.terminalName).toBeUndefined();
    expect(result.current.terminalAvailable).toBe(false);
    expect(result.current.anyAvailable).toBe(false);
  });

  it('lets the user pick another', async () => {
    const api = fakeApi({ terminals: [GNOME, XTERM] });
    const { result } = renderHook(() => useTerminals(api, stubNotices()));

    await waitFor(() => {
      expect(result.current.terminalId).toBe('gnome-terminal');
    });
    act(() => {
      result.current.chooseTerminal('xterm');
    });
    expect(result.current.terminalName).toBe('xterm');
  });

  it('survives a bridge that cannot list terminals, without a notice', async () => {
    const api = fakeApi();
    api.listTerminals.mockRejectedValue(new Error('bridge gone'));
    const notices = stubNotices();
    const { result } = renderHook(() => useTerminals(api, notices));

    await waitFor(() => {
      expect(api.listTerminals).toHaveBeenCalled();
    });
    expect(result.current.terminalId).toBeUndefined();
    // The per-card hint already explains a disabled button; a notice here would
    // fire before the user has done anything.
    expect(notices.showError).not.toHaveBeenCalled();
  });

  describe('commands', () => {
    const claude = { id: 'g1', label: 'Claude Code', command: 'claude', icon: 'claude' } as const;
    const dev = { id: 'c1', label: 'Dev server', command: 'bun run dev', icon: 'play' } as const;
    const container = devContainer({ name: 'webapp' });

    it('reads both scopes once', async () => {
      const api = fakeApi({
        commands: { global: [claude], byContainer: { [containerSettingsKey(container)]: [dev] } },
      });
      const notices = stubNotices();
      const { result } = renderHook(() => useTerminals(api, notices));

      await waitFor(() => {
        expect(result.current.globalCommands).toEqual([claude]);
      });
      expect(result.current.containerCommandsFor(container)).toEqual([dev]);
      expect(api.getCommands).toHaveBeenCalledTimes(1);
    });

    /** Nothing is on by default: a preset is an offer, not a decision. */
    it('starts with no commands at all', async () => {
      const api = fakeApi();
      const notices = stubNotices();
      const { result } = renderHook(() => useTerminals(api, notices));

      await waitFor(() => {
        expect(api.getCommands).toHaveBeenCalled();
      });
      expect(result.current.globalCommands).toEqual([]);
      expect(result.current.containerCommandsFor(container)).toEqual([]);
    });

    /**
     * Compose members share a host folder, so the key includes the container
     * name. A database's commands are not its application's.
     */
    it('distinguishes compose siblings', async () => {
      const app = devContainer({
        name: 'platform-app-1',
        labels: { localFolderRaw: '/home/dev/platform', composeProject: 'platform' },
      });
      const db = devContainer({
        name: 'platform-db-1',
        labels: { localFolderRaw: '/home/dev/platform', composeProject: 'platform' },
      });
      const api = fakeApi({
        commands: { global: [], byContainer: { [containerSettingsKey(app)]: [dev] } },
      });
      const notices = stubNotices();
      const { result } = renderHook(() => useTerminals(api, notices));

      await waitFor(() => {
        expect(result.current.containerCommandsFor(app)).toEqual([dev]);
      });
      expect(result.current.containerCommandsFor(db)).toEqual([]);
    });

    /**
     * A new command has no id until the main process assigns one, and a button
     * with no id cannot run. So state is the main process's answer, never the
     * list that was sent.
     */
    it('shows the lists as the main process stored them, not as they were sent', async () => {
      const api = fakeApi();
      api.setGlobalCommands.mockResolvedValue({
        ok: true,
        commands: { global: [claude], byContainer: {} },
      });
      const notices = stubNotices();
      const { result } = renderHook(() => useTerminals(api, notices));
      await waitFor(() => {
        expect(api.getCommands).toHaveBeenCalled();
      });

      const draft = { label: '', command: ' claude ', icon: 'claude' } as const;
      act(() => {
        result.current.setGlobalCommands([draft]);
      });

      await waitFor(() => {
        expect(result.current.globalCommands).toEqual([claude]);
      });
      expect(api.setGlobalCommands).toHaveBeenCalledWith([draft]);
    });

    it('sends the container id, never the key it derived', async () => {
      const api = fakeApi();
      api.setContainerCommands.mockResolvedValue({
        ok: true,
        commands: { global: [], byContainer: { [containerSettingsKey(container)]: [dev] } },
      });
      const notices = stubNotices();
      const { result } = renderHook(() => useTerminals(api, notices));
      await waitFor(() => {
        expect(api.getCommands).toHaveBeenCalled();
      });

      act(() => {
        result.current.setContainerCommands(container, [dev]);
      });

      await waitFor(() => {
        expect(result.current.containerCommandsFor(container)).toEqual([dev]);
      });
      expect(api.setContainerCommands).toHaveBeenCalledWith(container.id, [dev]);
    });

    it('reports a refused change and keeps what it had', async () => {
      const api = fakeApi({ commands: { global: [claude], byContainer: {} } });
      api.setGlobalCommands.mockResolvedValue({ ok: false, message: 'Could not save.' });
      const notices = stubNotices();
      const { result } = renderHook(() => useTerminals(api, notices));
      await waitFor(() => {
        expect(result.current.globalCommands).toEqual([claude]);
      });

      act(() => {
        result.current.setGlobalCommands([]);
      });

      await waitFor(() => {
        expect(notices.showError).toHaveBeenCalledWith('Could not save.');
      });
      expect(result.current.globalCommands).toEqual([claude]);
    });

    it('reports a bridge that threw', async () => {
      const api = fakeApi();
      const gone = new Error('bridge gone');
      api.setContainerCommands.mockRejectedValue(gone);
      const notices = stubNotices();
      const { result } = renderHook(() => useTerminals(api, notices));
      await waitFor(() => {
        expect(api.getCommands).toHaveBeenCalled();
      });

      act(() => {
        result.current.setContainerCommands(container, [dev]);
      });

      await waitFor(() => {
        expect(notices.showThrown).toHaveBeenCalledWith(gone);
      });
    });

    it('has no commands, and so no buttons, when the bridge cannot be asked', async () => {
      const api = fakeApi();
      api.getCommands.mockRejectedValue(new Error('bridge gone'));
      const notices = stubNotices();
      const { result } = renderHook(() => useTerminals(api, notices));

      await waitFor(() => {
        expect(api.getCommands).toHaveBeenCalled();
      });
      expect(result.current.globalCommands).toEqual([]);
      expect(notices.showError).not.toHaveBeenCalled();
    });
  });
});
