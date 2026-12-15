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
 * a command containing one would be split into two `wt` subcommands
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
 * ---- Command text ----
 *
 * The shell code a terminal runs inside a container. Persisted, so the parsing
 * lives here beside `parseEngineSelection` and `parseProjectRoots`: the file
 * is on disk where a user, an editor, or a half-finished write can reach it,
 * and every function below is total for that reason.
 */

/**
 * Upper bound on one command, so a paste accident cannot produce a preferences
 * file that is slow to read on every launch. Generous enough for a real
 * one-liner with a long path in it.
 */
export const MAX_COMMAND_LENGTH = 2_000;

/**
 * Normalise a command's text, or reject it.
 *
 * `undefined` means "there is no command here", which is why a blank string is
 * not an error.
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
export function normaliseCommandText(value: string): string | undefined {
  const cleaned = value.replaceAll('\0', '').replaceAll('\r', '').trim();
  if (cleaned === '') return undefined;
  return cleaned.slice(0, MAX_COMMAND_LENGTH);
}

// ---- Commands ----

/**
 * A command a card can launch a terminal straight into: open the terminal, run
 * this, then hand over the shell.
 *
 * They come in two scopes. A GLOBAL command is on every container (an agent
 * CLI the developer uses everywhere); a CONTAINER command is on one (that
 * project's dev server, its test watcher). Nothing is on by default: the
 * presets below are an offer, one click each, and not a decision made for
 * anybody.
 */
export interface TerminalCommand {
  /** Assigned by the main process. The only thing the renderer sends to run one. */
  readonly id: string;
  /** What the button says. */
  readonly label: string;
  /** User-authored shell code, run inside the container. */
  readonly command: string;
  readonly icon: CommandIconId;
}

/**
 * What the renderer sends when the list changes: the same fields, with the id
 * optional because a new command does not have one until the main process
 * assigns it.
 */
export interface TerminalCommandDraft {
  readonly id?: string;
  readonly label: string;
  readonly command: string;
  readonly icon: CommandIconId;
}

/**
 * The marks a command can carry. A closed set, so the preferences file names
 * an icon rather than holding one, and so a hand-edited file cannot ask the
 * renderer to draw something it does not have.
 *
 * `terminal` is first because it is the fallback for anything unrecognised.
 */
export const COMMAND_ICONS = [
  'terminal',
  'claude',
  'copilot',
  'gemini',
  'play',
  'rocket',
  'beaker',
  'bug',
  'database',
  'server',
  'globe',
  'package',
  'tools',
  'flame',
  'book',
  'gear',
] as const;

export type CommandIconId = (typeof COMMAND_ICONS)[number];

export function parseCommandIcon(raw: unknown): CommandIconId {
  return COMMAND_ICONS.find((icon) => icon === raw) ?? 'terminal';
}

/**
 * Ready-made commands, offered as one-click additions and never added for the
 * user. The agent CLIs are here because launching one is what the feature was
 * asked for; each is that CLI's published executable name.
 */
export const COMMAND_PRESETS: readonly TerminalCommandDraft[] = [
  { label: 'Claude Code', command: 'claude', icon: 'claude' },
  { label: 'Codex', command: 'codex', icon: 'terminal' },
  { label: 'Gemini CLI', command: 'gemini', icon: 'gemini' },
  { label: 'Copilot CLI', command: 'copilot', icon: 'copilot' },
];

/** Per scope. A card has to draw them all, and a file has to stay a file. */
export const MAX_COMMANDS_PER_SCOPE = 12;
export const MAX_COMMAND_LABEL_LENGTH = 40;

/** Global commands, and each container's own, keyed by `containerSettingsKey`. */
export interface TerminalCommands {
  readonly global: readonly TerminalCommand[];
  readonly byContainer: Readonly<Record<string, readonly TerminalCommand[]>>;
}

export const NO_COMMANDS: TerminalCommands = { global: [], byContainer: {} };

/** Ids are opaque keys; this is only what keeps one out of trouble in a file or a DOM id. */
const COMMAND_ID = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * A short name for a command: the program it runs.
 *
 * The first word that is not an environment assignment, without its directory,
 * so `FOO=1 /usr/local/bin/claude --continue` is "claude". It is the label a
 * command gets when the user did not type one. Nothing is launched from it.
 */
export function commandName(command: string): string | undefined {
  const words = command
    .trim()
    .split(/\s+/)
    .filter((word) => word !== '');
  const program = words.find((word) => !/^[A-Za-z_][A-Za-z0-9_]*=/.test(word)) ?? words[0];
  if (program === undefined) return undefined;
  return (
    program
      .split('/')
      .filter((part) => part !== '')
      .at(-1) ?? program
  );
}

/**
 * One list of commands from anything: the preferences file, or what the
 * renderer sent across the bridge. Both are untrusted in the same way.
 *
 * An entry with no command is dropped, since there is nothing for its button
 * to do. A missing label becomes the program's name. A missing, malformed or
 * repeated id is replaced with a fresh one from `makeId`, which is a parameter
 * so this stays pure: the main process passes `randomUUID`, a test passes a
 * counter.
 */
export function parseCommandList(raw: unknown, makeId: () => string): readonly TerminalCommand[] {
  if (!Array.isArray(raw)) return [];

  const out: TerminalCommand[] = [];
  const seen = new Set<string>();
  for (const entry of raw as unknown[]) {
    if (out.length >= MAX_COMMANDS_PER_SCOPE) break;
    if (typeof entry !== 'object' || entry === null) continue;
    const record = entry as Record<string, unknown>;

    const command =
      typeof record['command'] === 'string' ? normaliseCommandText(record['command']) : undefined;
    if (command === undefined) continue;

    const typed =
      typeof record['label'] === 'string' ? record['label'].replace(/\s+/g, ' ').trim() : '';
    const label = (typed === '' ? (commandName(command) ?? command) : typed).slice(
      0,
      MAX_COMMAND_LABEL_LENGTH,
    );

    const given = record['id'];
    const id =
      typeof given === 'string' && COMMAND_ID.test(given) && !seen.has(given) ? given : makeId();
    seen.add(id);

    out.push({ id, label, command, icon: parseCommandIcon(record['icon']) });
  }
  return out;
}

/** The whole stored shape. Anything malformed yields no commands, never a throw. */
export function parseTerminalCommands(raw: unknown, makeId: () => string): TerminalCommands {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return NO_COMMANDS;
  const record = raw as Record<string, unknown>;

  const byContainer: Record<string, readonly TerminalCommand[]> = {};
  const rawByContainer = record['byContainer'];
  if (typeof rawByContainer === 'object' && rawByContainer !== null) {
    for (const [key, value] of Object.entries(rawByContainer as Record<string, unknown>)) {
      if (key === '') continue;
      const list = parseCommandList(value, makeId);
      if (list.length > 0) byContainer[key] = list;
    }
  }
  return { global: parseCommandList(record['global'], makeId), byContainer };
}

/**
 * Replace one container's commands. An empty list removes the key rather than
 * storing it: the file should not grow for every container somebody once
 * opened an editor on.
 */
export function withContainerCommands(
  commands: TerminalCommands,
  key: string,
  list: readonly TerminalCommand[],
): TerminalCommands {
  const { [key]: _replaced, ...rest } = commands.byContainer;
  return {
    global: commands.global,
    byContainer: list.length === 0 ? rest : { ...rest, [key]: list },
  };
}

/**
 * The command an id names for one container: its own, then the global ones.
 *
 * This is the lookup the main process runs before it spawns anything, so an id
 * that belongs to ANOTHER container's list finds nothing here.
 */
export function findCommand(
  commands: TerminalCommands,
  key: string,
  id: unknown,
): TerminalCommand | undefined {
  if (typeof id !== 'string') return undefined;
  return (
    (commands.byContainer[key] ?? []).find((command) => command.id === id) ??
    commands.global.find((command) => command.id === id)
  );
}

/**
 * Add a draft to a list, or replace the entry it shares an id with. The
 * renderer builds the next list with this and sends the whole of it; the main
 * process parses what arrives regardless.
 */
export function upsertCommand(
  list: readonly TerminalCommandDraft[],
  draft: TerminalCommandDraft,
): readonly TerminalCommandDraft[] {
  if (draft.id === undefined || !list.some((entry) => entry.id === draft.id)) {
    return [...list, draft];
  }
  return list.map((entry) => (entry.id === draft.id ? draft : entry));
}

export function removeCommand(
  list: readonly TerminalCommandDraft[],
  id: string,
): readonly TerminalCommandDraft[] {
  return list.filter((entry) => entry.id !== id);
}
