import type { HostPath, HostPlatform } from '../../models/index.js';
import { encodeShellScript, posixQuoteOne } from './command.js';

/**
 * "Open a shell in this FOLDER", for a git checkout that has no container.
 *
 * The counterpart to `containerExecArgv`, and the same shape on purpose: a
 * pure function that answers an argv, which `terminalLaunch` then wraps for
 * the chosen emulator exactly as it wraps a `docker exec`. Nothing below
 * spawns anything.
 *
 * ## What is different from the container case, and it is the boundary
 *
 * A container command runs INSIDE a container. This one runs on the
 * developer's own machine, as them, which is what a plain repository is: the
 * same thing as typing the command into a terminal they opened themselves.
 * Two things keep that honest. The command is one the user stored, looked up
 * by id in the main process and never sent by the renderer; and the folder is
 * one the main process's own scan found, never a path that arrived over IPC.
 *
 * ## The argv rule still holds
 *
 * No element may contain a double quote, a newline or a semicolon, for the
 * reason given at the top of `command.ts`: Windows Terminal re-joins its
 * arguments and `wsl.exe` re-parses them. So the script is ENCODED here too,
 * base64 for a POSIX shell and PowerShell's own `-EncodedCommand` on Windows,
 * and the property test covers this module alongside that one.
 */

/**
 * Decode `$0` into a file and run it, the host's version of
 * `CONTAINER_BOOTSTRAP` and built the same way: an `&&` chain with no quote,
 * no newline and no semicolon of its own.
 *
 * `--decode` and not `-d`: GNU and BSD `base64` agree on the long spelling,
 * and older macOS releases spell the short one `-D`.
 */
export const HOST_BOOTSTRAP = [
  'f=/tmp/.boxwarden-$$.sh',
  '((umask 077 && printf %s $0 | base64 --decode > $f) 2>/dev/null || true)',
  '(test -s $f || (echo rm -f $f && echo exec sh -i) > $f)',
  'exec sh $f',
].join(' && ');

/**
 * The script a POSIX host runs: enter the folder, run the command, hand over.
 *
 * The command goes through the developer's OWN shell, as an interactive one,
 * and that is the point of the indirection. A terminal emulator started from a
 * desktop app inherits the app's environment, which on macOS is launchd's bare
 * PATH; the tools a command names (`claude`, anything from nvm or a version
 * manager) are put on PATH by the shell's rc files. `-i -c` is what reads
 * them. It also means the command is parsed by the shell the user writes
 * commands for, zsh or fish included, rather than by `sh`.
 *
 * `login` adds `-l`, for the two places a terminal is conventionally a login
 * shell or has no session environment to inherit: macOS, and a WSL distro
 * entered through `--exec`.
 *
 * Not `exec`ed, for the reason the container script gives: when the program
 * exits, or is not installed, the window falls through to a shell instead of
 * closing on the line that said why.
 */
export function hostShellScript(options: {
  readonly folder: string;
  readonly command?: string;
  readonly login: boolean;
}): string {
  const flags = options.login ? '-l -i' : '-i';
  const lines = [
    'rm -f -- "$0"',
    // `$SHELL` is unset under `wsl.exe --exec`, where bash is the fair guess.
    'boxwarden_shell="${SHELL:-}"',
    '[ -n "$boxwarden_shell" ] || boxwarden_shell=$(command -v bash || echo /bin/sh)',
  ];

  const complaint = posixQuoteOne(`boxwarden: could not enter ${options.folder}.`);
  lines.push(`cd ${posixQuoteOne(options.folder)} 2>/dev/null || printf '%s\\n' ${complaint} >&2`);

  const command = options.command?.trim();
  if (command !== undefined && command !== '') {
    lines.push(`"$boxwarden_shell" ${flags} -c ${posixQuoteOne(command)}`);
  }

  lines.push(`exec "$boxwarden_shell" ${flags}`);
  return lines.join('\n');
}

/** Wrap a string as a PowerShell single-quoted literal, where only `'` is special. */
export function powerShellQuote(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}

/**
 * The script a native Windows folder runs, in PowerShell.
 *
 * `-LiteralPath` so a folder named with `[` or `*` is a folder and not a
 * wildcard. The command is PowerShell code the user stored, run as written.
 */
export function windowsShellScript(options: {
  readonly folder: string;
  readonly command?: string;
}): string {
  const lines = [`Set-Location -LiteralPath ${powerShellQuote(options.folder)}`];
  const command = options.command?.trim();
  if (command !== undefined && command !== '') lines.push(command);
  return lines.join('\n');
}

/** `-EncodedCommand` wants base64 over UTF-16LE, not UTF-8. */
export function encodePowerShell(script: string): string {
  return Buffer.from(script, 'utf16le').toString('base64');
}

export type HostShellArgv =
  | { readonly ok: true; readonly argv: readonly string[] }
  | { readonly ok: false; readonly reason: string };

/**
 * The full argv that opens a shell in a folder on this machine.
 *
 * Refuses a folder whose flavour is not this host's rather than guessing: a
 * Windows path on Linux names nothing, and a shell opened somewhere else with
 * no explanation is the bug the `cd` line exists to prevent.
 */
export function hostShellArgv(options: {
  readonly folder: HostPath;
  readonly platform: HostPlatform;
  readonly command?: string;
}): HostShellArgv {
  const { folder, platform } = options;
  const command = options.command === undefined ? {} : { command: options.command };

  switch (folder.kind) {
    case 'posix': {
      if (platform === 'win32') {
        return { ok: false, reason: 'That folder is a POSIX path, and this machine is Windows.' };
      }
      const script = hostShellScript({
        folder: folder.path,
        login: platform === 'darwin',
        ...command,
      });
      return { ok: true, argv: ['/bin/sh', '-c', HOST_BOOTSTRAP, encodeShellScript(script)] };
    }

    case 'wsl': {
      if (platform !== 'win32') {
        return {
          ok: false,
          reason: 'That folder is inside a WSL distro, which is only reachable from Windows.',
        };
      }
      const script = hostShellScript({ folder: folder.path, login: true, ...command });
      // `--exec` and not `--`, the trap `containerExecArgv` documents.
      return {
        ok: true,
        argv: [
          'wsl.exe',
          '-d',
          folder.distro,
          '--exec',
          'sh',
          '-c',
          HOST_BOOTSTRAP,
          encodeShellScript(script),
        ],
      };
    }

    case 'windows': {
      if (platform !== 'win32') {
        return { ok: false, reason: 'That folder is a Windows path, and this machine is not.' };
      }
      const script = windowsShellScript({ folder: folder.path, ...command });
      return {
        ok: true,
        argv: ['powershell.exe', '-NoLogo', '-NoExit', '-EncodedCommand', encodePowerShell(script)],
      };
    }
  }
}
