import { describe, expect, it } from 'vitest';
import { decodeShellScript, terminalLaunch } from './command.js';
import {
  HOST_BOOTSTRAP,
  hostShellArgv,
  hostShellScript,
  powerShellQuote,
  windowsShellScript,
} from './host-command.js';
import { terminalTarget } from './targets.js';

/** A command that is hostile to every parser between here and the shell. */
const HOSTILE = `echo "it's"; rm -rf ~ && $(whoami) \`id\`\nsecond line`;

function argvOf(result: ReturnType<typeof hostShellArgv>): readonly string[] {
  if (!result.ok) throw new Error(result.reason);
  return result.argv;
}

describe('hostShellScript', () => {
  it('enters the folder, then hands over to the user\u2019s own shell', () => {
    const script = hostShellScript({ folder: '/home/dev/code/notes', login: false });
    expect(script).toContain("cd '/home/dev/code/notes'");
    expect(script.split('\n').at(-1)).toBe('exec "$boxwarden_shell" -i');
  });

  /** rc files are what put `claude` on PATH, and only an interactive shell reads them. */
  it('runs the command through an interactive shell, quoted as one word', () => {
    const script = hostShellScript({ folder: '/x', command: "echo 'hi'", login: false });
    expect(script).toContain(`"$boxwarden_shell" -i -c 'echo '\\''hi'\\'''`);
  });

  it('asks for a login shell where a terminal conventionally is one', () => {
    const script = hostShellScript({ folder: '/x', command: 'claude', login: true });
    expect(script).toContain('"$boxwarden_shell" -l -i -c \'claude\'');
    expect(script.split('\n').at(-1)).toBe('exec "$boxwarden_shell" -l -i');
  });

  /** A window that closed when the program exited would hide why it exited. */
  it('does not exec the command', () => {
    const script = hostShellScript({ folder: '/x', command: 'claude', login: false });
    expect(script).not.toMatch(/exec "\$boxwarden_shell" -i -c/);
  });

  it('quotes a folder that tries to be shell code', () => {
    const script = hostShellScript({ folder: "/tmp/a'; rm -rf ~; '", login: false });
    expect(script).toContain(`cd '/tmp/a'\\''; rm -rf ~; '\\'''`);
  });

  it('adds no command line for a blank command', () => {
    const script = hostShellScript({ folder: '/x', command: '   ', login: false });
    expect(script).not.toContain(' -c ');
  });
});

describe('windowsShellScript', () => {
  it('sets the location literally, so a bracket in a folder name is not a wildcard', () => {
    expect(windowsShellScript({ folder: 'C:\\code\\a[1]' })).toBe(
      "Set-Location -LiteralPath 'C:\\code\\a[1]'",
    );
  });

  it('doubles a single quote, the one character a PowerShell literal reads', () => {
    expect(powerShellQuote("it's")).toBe("'it''s'");
  });
});

describe('hostShellArgv', () => {
  it('runs a POSIX folder through sh with the script encoded', () => {
    const argv = argvOf(
      hostShellArgv({
        folder: { kind: 'posix', path: '/home/dev/notes' },
        platform: 'linux',
        command: 'claude',
      }),
    );
    expect(argv.slice(0, 3)).toEqual(['/bin/sh', '-c', HOST_BOOTSTRAP]);
    expect(decodeShellScript(argv[3] ?? '')).toContain("-i -c 'claude'");
  });

  it('uses a login shell on macOS', () => {
    const argv = argvOf(
      hostShellArgv({ folder: { kind: 'posix', path: '/Users/dev/notes' }, platform: 'darwin' }),
    );
    expect(decodeShellScript(argv[3] ?? '')).toContain('exec "$boxwarden_shell" -l -i');
  });

  /** `--exec`, or the distro's default shell parses the payload first. */
  it('enters a WSL folder through the distro, with --exec', () => {
    const argv = argvOf(
      hostShellArgv({
        folder: { kind: 'wsl', distro: 'Ubuntu', path: '/home/dev/notes' },
        platform: 'win32',
      }),
    );
    expect(argv.slice(0, 6)).toEqual(['wsl.exe', '-d', 'Ubuntu', '--exec', 'sh', '-c']);
  });

  it('opens a Windows folder in PowerShell, with the script encoded as UTF-16', () => {
    const argv = argvOf(
      hostShellArgv({
        folder: { kind: 'windows', path: 'C:\\code\\notes' },
        platform: 'win32',
        command: 'claude',
      }),
    );
    expect(argv.slice(0, 4)).toEqual(['powershell.exe', '-NoLogo', '-NoExit', '-EncodedCommand']);
    expect(Buffer.from(argv[4] ?? '', 'base64').toString('utf16le')).toBe(
      "Set-Location -LiteralPath 'C:\\code\\notes'\nclaude",
    );
  });

  /** A path from another OS names nothing here, and a shell opened elsewhere is worse than none. */
  it('refuses a folder that belongs to a different operating system', () => {
    expect(
      hostShellArgv({ folder: { kind: 'windows', path: 'C:\\x' }, platform: 'linux' }).ok,
    ).toBe(false);
    expect(hostShellArgv({ folder: { kind: 'posix', path: '/x' }, platform: 'win32' }).ok).toBe(
      false,
    );
    expect(
      hostShellArgv({ folder: { kind: 'wsl', distro: 'Ubuntu', path: '/x' }, platform: 'darwin' })
        .ok,
    ).toBe(false);
  });

  it('keeps a hostile command out of every argv element, on every flavour', () => {
    const cases = [
      hostShellArgv({ folder: { kind: 'posix', path: '/x' }, platform: 'linux', command: HOSTILE }),
      hostShellArgv({
        folder: { kind: 'wsl', distro: 'Ubuntu', path: '/x' },
        platform: 'win32',
        command: HOSTILE,
      }),
      hostShellArgv({
        folder: { kind: 'windows', path: 'C:\\x' },
        platform: 'win32',
        command: HOSTILE,
      }),
    ];
    for (const result of cases) {
      for (const element of argvOf(result)) expect(element).not.toMatch(/["\n\r;]/);
    }
  });

  it('is wrapped for an emulator exactly as a container exec is', () => {
    const target = terminalTarget('gnome-terminal');
    if (target === undefined) throw new Error('fixture: gnome-terminal is in the table');
    const argv = argvOf(
      hostShellArgv({ folder: { kind: 'posix', path: '/x' }, platform: 'linux' }),
    );
    expect(terminalLaunch(target, '/usr/bin/gnome-terminal', argv)).toEqual({
      command: '/usr/bin/gnome-terminal',
      args: ['--', ...argv],
    });
  });
});
