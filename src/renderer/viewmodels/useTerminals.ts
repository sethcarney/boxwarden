import { useCallback, useEffect, useState } from 'react';
import type {
  DevContainer,
  TerminalCommand,
  TerminalCommandDraft,
  TerminalCommands,
  TerminalId,
} from '../../models/index.js';
import { NO_COMMANDS, containerSettingsKey } from '../../models/index.js';
import type { BoxwardenApi, CommandsResult, TerminalOption } from '../../shared/ipc.js';
import { useMounted } from './useMounted.js';
import type { NoticesViewModel } from './useNotices.js';

export interface TerminalsViewModel {
  readonly terminals: readonly TerminalOption[];
  /** Undefined when no emulator this app recognises was found. */
  readonly terminalId: TerminalId | undefined;
  readonly selectedTerminal: TerminalOption | undefined;
  /**
   * The emulator's name for a label, or undefined when there is none to name.
   *
   * Undefined is a different sentence from "Konsole was not found": there is no
   * name to blame, and telling the user to install something they never chose
   * would be nonsense.
   */
  readonly terminalName: string | undefined;
  readonly terminalAvailable: boolean;
  /** Whether the footer picker is worth showing at all. */
  readonly anyAvailable: boolean;
  readonly chooseTerminal: (id: TerminalId) => void;
  /** The commands on every container. */
  readonly globalCommands: readonly TerminalCommand[];
  /** One container's own commands; empty when it has none. */
  readonly containerCommandsFor: (container: DevContainer) => readonly TerminalCommand[];
  readonly setGlobalCommands: (commands: readonly TerminalCommandDraft[]) => void;
  readonly setContainerCommands: (
    container: DevContainer,
    commands: readonly TerminalCommandDraft[],
  ) => void;
}

/** Stable, so a container with no commands does not get a new array every render. */
const NONE: readonly TerminalCommand[] = [];

/**
 * Which terminal emulators are installed, which one to use, and the commands a
 * card can launch one into.
 *
 * The two halves share a ViewModel because they are one feature: a command
 * exists to be run in a terminal, and nothing else reads it.
 *
 * Both are read once. The set of emulators on a machine does not change while
 * the app is open, and the main process holds the authoritative commands —
 * this hook is what tells it to change them, and each change is answered with
 * the lists as stored, so re-reading on the five-second poll would cost a
 * round trip to learn what it just said.
 *
 * OPENING a terminal is deliberately not here: it marks a container busy and
 * shares that state with Start, Stop and Open, so it lives in `useDiscovery`
 * with them. Two independent busy sets would let one re-enable a button the
 * other still considers busy.
 */
export function useTerminals(
  api: BoxwardenApi | undefined,
  notices: NoticesViewModel,
): TerminalsViewModel {
  const [terminals, setTerminals] = useState<readonly TerminalOption[]>([]);
  const [terminalId, setTerminalId] = useState<TerminalId | undefined>(undefined);
  const [commands, setCommands] = useState<TerminalCommands>(NO_COMMANDS);
  const mounted = useMounted();

  const { showError, showThrown } = notices;

  useEffect(() => {
    if (api === undefined) return;
    void api.listTerminals().then(
      (found) => {
        if (!mounted.current) return;
        setTerminals(found);
        // First AVAILABLE, in the table's order, which is the preference order.
        setTerminalId(found.find((terminal) => terminal.available)?.id);
      },
      () => {
        // No notice: the Terminal button disabling itself, with a reason in
        // its tooltip, is the report. A message bar on launch about a feature
        // the user has not touched yet is noise.
      },
    );
  }, [api, mounted]);

  useEffect(() => {
    if (api === undefined) return;
    void api.getCommands().then(
      (found) => {
        if (mounted.current) setCommands(found);
      },
      () => {
        // Same as above: no buttons is the honest rendering of "could not
        // ask", and adding a command will report its own failure.
      },
    );
  }, [api, mounted]);

  const chooseTerminal = useCallback((id: TerminalId) => {
    setTerminalId(id);
  }, []);

  /**
   * Both setters end the same way: the main process answers with the lists AS
   * STORED, ids assigned and labels defaulted, and that answer replaces local
   * state. Nothing is applied optimistically, because a new command has no id
   * until the main process gives it one, and a button with no id cannot run.
   */
  const settle = useCallback(
    (request: Promise<CommandsResult>) => {
      void request.then(
        (result) => {
          if (!mounted.current) return;
          if (result.ok) setCommands(result.commands);
          else showError(result.message);
        },
        (error: unknown) => {
          showThrown(error);
        },
      );
    },
    [mounted, showError, showThrown],
  );

  const setGlobalCommands = useCallback(
    (next: readonly TerminalCommandDraft[]) => {
      if (api === undefined) return;
      settle(api.setGlobalCommands(next));
    },
    [api, settle],
  );

  const setContainerCommands = useCallback(
    (container: DevContainer, next: readonly TerminalCommandDraft[]) => {
      if (api === undefined) return;
      settle(api.setContainerCommands(container.id, next));
    },
    [api, settle],
  );

  /**
   * Keyed by host folder rather than container id, so a rebuild — which
   * recreates the container under a new id — does not lose its commands.
   */
  const containerCommandsFor = useCallback(
    (container: DevContainer) => commands.byContainer[containerSettingsKey(container)] ?? NONE,
    [commands],
  );

  const selectedTerminal = terminals.find((terminal) => terminal.id === terminalId);

  return {
    terminals,
    terminalId,
    selectedTerminal,
    terminalName: selectedTerminal?.displayName,
    terminalAvailable: selectedTerminal?.available ?? false,
    anyAvailable: terminals.some((terminal) => terminal.available),
    chooseTerminal,
    globalCommands: commands.global,
    containerCommandsFor,
    setGlobalCommands,
    setContainerCommands,
  };
}
