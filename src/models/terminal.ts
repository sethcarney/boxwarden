import type { HostPlatform } from './advice.js';
import type { BinaryDiscovery } from './discovery.js';

/**
 * Opening a shell inside a dev container is `docker exec -it <id> <shell>`
 * running in a terminal window. Neither half is uniform:
 *
 *   - Which CLI. `docker` and `podman` take different flags for "talk to THIS
 *     daemon", and the daemon matters because boxwarden connects to every
 *     engine that answers (see DockerEnvironment.attempts). Sending the exec to
 *     whichever daemon the CLI happens to default to would fail with "no such
 *     container" on a machine where the container is plainly running.
 *
 *   - Which terminal, and how it wants to be told what to run. There are three
 *     genuinely different answers, modelled as `TerminalInvocation` below, and
 *     the differences are not cosmetic: one of them cannot take an argv array
 *     at all, which is what forces the quoting code in
 *     `src/main/terminal/command.ts` to exist.
 */

export type KnownTerminalId =
  | 'macos-terminal'
  | 'iterm2'
  | 'gnome-terminal'
  | 'konsole'
  | 'xfce4-terminal'
  | 'kitty'
  | 'alacritty'
  | 'wezterm'
  | 'x-terminal-emulator'
  | 'xterm'
  | 'windows-terminal'
  | 'windows-console';

/** Open-ended for the same reason `EditorId` is: a fork should not need a code change. */
export type TerminalId = KnownTerminalId | (string & {});

/**
 * How a terminal emulator accepts the command it should run.
 *
 * `argv` is the safe one and the default: the command and its arguments are
 * separate argv elements all the way down, so nothing is ever parsed as shell
 * syntax. `command-string` and `applescript` are concessions to emulators that
 * only accept a single string — the quoting for those is in
 * `src/main/terminal/command.ts`, written once and tested, rather than
 * open-coded per target.
 */
export type TerminalInvocation =
  /** `gnome-terminal -- docker exec ...` — flags, then the argv verbatim. */
  | { readonly kind: 'argv'; readonly flags: readonly string[] }
  /** `x-terminal-emulator -e "docker exec ..."` — flags, then ONE POSIX-quoted string. */
  | { readonly kind: 'command-string'; readonly flags: readonly string[] }
  /**
   * Terminal.app and iTerm2, which have no command-line interface at all.
   *
   * `dialect` because the two do not share a verb: Terminal.app takes the
   * classic `do script`, while iTerm2 3.x dropped it in favour of
   * `create window with default profile command`. A single template with the
   * app name substituted in would produce a script that compiles and does
   * nothing on one of them.
   */
  | {
      readonly kind: 'applescript';
      readonly application: string;
      readonly dialect: 'terminal-app' | 'iterm2';
    };

/**
 * Quoting a terminal applies to the arguments it is handed, beyond the shell
 * quoting the invocation already implies.
 *
 * Only Windows Terminal needs one: `wt` reads `;` as a subcommand separator, so
 * a startup command containing one would be split into two `wt` subcommands
 * rather than reaching the container.
 */
export type TerminalArgumentEscaping = 'windows-terminal';

export interface TerminalTarget {
  readonly id: TerminalId;
  readonly displayName: string;
  /**
   * Probed only on these platforms — an mdfind per Linux terminal is wasted
   * work. `HostPlatform` carries an `other` arm that no target claims, so a
   * BSD build offers no terminals at all, which is the honest answer given
   * nothing in the table has been checked there.
   */
  readonly platforms: readonly HostPlatform[];
  readonly discovery: readonly BinaryDiscovery[];
  readonly invocation: TerminalInvocation;
  readonly argumentEscaping?: TerminalArgumentEscaping;
}

export type ResolvedTerminal =
  | {
      readonly ok: true;
      readonly target: TerminalTarget;
      readonly binaryPath: string;
      readonly via: BinaryDiscovery['kind'];
    }
  | { readonly ok: false; readonly target: TerminalTarget; readonly code: 'not-found' };

/**
 * Which container CLI to shell out to.
 *
 * Not the same question as `DockerEnvironment.api.runtime`: that is what the
 * DAEMON is, this is what is installed on PATH. Podman ships a `docker` shim on
 * many distributions, and Docker Desktop users running a podman machine have
 * both — so the CLI is resolved on its own rather than inferred from the engine.
 */
export type ContainerCliKind = 'docker' | 'podman';

export interface ContainerCli {
  readonly kind: ContainerCliKind;
  /** Absolute path on the host. Ignored for the WSL transport, where the CLI is inside the distro. */
  readonly binaryPath: string;
}

/**
 * ---- Startup commands ----
 *
 * A command run inside the container before the interactive shell, each time a
 * terminal opens. Persisted, so the parsing lives here beside
 * `parseEngineSelection` and `parseProjectRoots`: the file is on disk where a
 * user, an editor, or a half-finished write can reach it, and every function
 * below is total for that reason.
 */

/**
 * Upper bound on one command, so a paste accident cannot produce a preferences
 * file that is slow to read on every launch. Generous enough for a real
 * one-liner with a long path in it.
 */
export const MAX_STARTUP_COMMAND_LENGTH = 2_000;

/**
 * Normalise a startup command, or reject it.
 *
 * `undefined` means "store nothing" — that is how the command is cleared, and
 * why a blank string is not an error.
 *
 * NUL is stripped rather than rejected because it cannot survive the journey
 * anyway: it terminates the string at the exec boundary, so a command
 * containing one would be silently truncated somewhere less visible than here.
 * Carriage returns go the same way, since the script is assembled with `\n`
 * separators and a stray `\r` reaches the container's shell as part of a
 * filename.
 *
 * Nothing else is filtered. The command is shell code by design and runs
 * inside the user's own container; containment is argv, not a denylist — see
 * `src/main/terminal/command.ts`.
 */
export function normaliseStartupCommand(value: string): string | undefined {
  const cleaned = value.replaceAll('\0', '').replaceAll('\r', '').trim();
  if (cleaned === '') return undefined;
  return cleaned.slice(0, MAX_STARTUP_COMMAND_LENGTH);
}

/**
 * Read the stored map, discarding anything unrecognised.
 *
 * Per-entry rather than all-or-nothing: one malformed command should cost the
 * user that command, not every other one in the file.
 */
export function parseStartupCommands(raw: unknown): Readonly<Record<string, string>> {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return {};

  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (key === '' || typeof value !== 'string') continue;
    const command = normaliseStartupCommand(value);
    if (command !== undefined) out[key] = command;
  }
  return out;
}

/** Set or clear one entry, returning a new map rather than mutating. */
export function withStartupCommand(
  commands: Readonly<Record<string, string>>,
  key: string,
  command: string,
): Readonly<Record<string, string>> {
  const normalised = normaliseStartupCommand(command);
  if (normalised === undefined) {
    // Removed, not stored as '': an empty entry is indistinguishable from a
    // mistake, and the file would grow for every container the user ever typed
    // into and cleared again.
    const { [key]: _cleared, ...rest } = commands;
    return rest;
  }
  return { ...commands, [key]: normalised };
}

// ---- The quick command ----

/**
 * The second terminal button: one command, set once in Preferences, that every
 * card can launch straight into.
 *
 * Distinct from the startup command above in the two ways that matter. A
 * startup command is per container and runs EVERY time a terminal opens there;
 * the quick command is one global setting and runs only when its own button is
 * clicked. So "open a shell" and "open a shell already running claude" are two
 * buttons rather than one button with a setting to toggle between them.
 */
export const DEFAULT_QUICK_COMMAND = 'claude';

/**
 * The stored quick command, where `''` means the user turned the button off.
 *
 * An absent or malformed value yields the default, while an empty string is
 * kept as empty: the same distinction `parseProjectRoots` draws between "never
 * customised" and "removed on purpose". Folding the two would bring the button
 * back on every launch for somebody who cleared it.
 */
export function parseQuickCommand(raw: unknown): string {
  if (typeof raw !== 'string') return DEFAULT_QUICK_COMMAND;
  return normaliseStartupCommand(raw) ?? '';
}

/**
 * What a terminal should do once it is inside the container: hand over a shell,
 * or run the quick command first.
 *
 * A closed set, and the only thing the renderer says about it. WHICH command
 * the second arm runs is the main process's own stored copy, for the reason
 * `openTerminal` refuses a startup command: what gets spawned is a function of
 * what the main process already holds, never of what a message contained.
 */
export type TerminalLaunchMode = 'shell' | 'quick-command';

/** Anything unrecognised is the plain shell, which runs nothing extra. */
export function parseTerminalLaunchMode(raw: unknown): TerminalLaunchMode {
  return raw === 'quick-command' ? 'quick-command' : 'shell';
}

/**
 * A short name for the quick command's button: the program it runs.
 *
 * The first word that is not an environment assignment, without its directory,
 * so `FOO=1 /usr/local/bin/claude --continue` is "claude". Undefined when the
 * command is empty, which is how the button says it should not be drawn.
 *
 * It is a LABEL and nothing is launched from it, so a command it reads oddly
 * (`(cd x && make)`) costs an odd label; the full text is in the tooltip.
 */
export function quickCommandName(command: string): string | undefined {
  const words = command
    .trim()
    .split(/\s+/)
    .filter((word) => word !== '');
  const program = words.find((word) => !/^[A-Za-z_][A-Za-z0-9_]*=/.test(word)) ?? words[0];
  if (program === undefined) return undefined;
  const base =
    program
      .split('/')
      .filter((part) => part !== '')
      .at(-1) ?? program;
  return base.length > 24 ? `${base.slice(0, 23)}…` : base;
}
