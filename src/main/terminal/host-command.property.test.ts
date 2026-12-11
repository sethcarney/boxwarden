import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { decodeShellScript } from './command.js';
import { hostShellArgv, powerShellQuote } from './host-command.js';

/**
 * The argv rule, over inputs nobody named. The example test in
 * `host-command.test.ts` names one hostile command; this generates the rest,
 * for the folder as well, which the user did not write and a directory name
 * on disk did.
 */

const FORBIDDEN = /["\n\r;]/;

function argvOf(result: ReturnType<typeof hostShellArgv>): readonly string[] {
  if (!result.ok) throw new Error(result.reason);
  return result.argv;
}

describe('hostShellArgv (properties)', () => {
  it('never lets a quote, a newline or a semicolon into the argv on a POSIX host', () => {
    fc.assert(
      fc.property(fc.string(), fc.string(), (path, command) => {
        const argv = argvOf(
          hostShellArgv({ folder: { kind: 'posix', path }, platform: 'linux', command }),
        );
        // The bootstrap is a constant and the script is base64; nothing the
        // inputs hold can reach an element in the clear.
        for (const element of argv) expect(element).not.toMatch(FORBIDDEN);
      }),
    );
  });

  it('never lets one in for a WSL or a Windows folder either', () => {
    fc.assert(
      fc.property(fc.string(), fc.string(), (path, command) => {
        const wsl = argvOf(
          hostShellArgv({
            folder: { kind: 'wsl', distro: 'Ubuntu', path },
            platform: 'win32',
            command,
          }),
        );
        const windows = argvOf(
          hostShellArgv({ folder: { kind: 'windows', path }, platform: 'win32', command }),
        );
        for (const element of [...wsl, ...windows]) expect(element).not.toMatch(FORBIDDEN);
      }),
    );
  });

  it('carries the command into the script byte for byte', () => {
    fc.assert(
      fc.property(fc.string(), (command) => {
        fc.pre(command.trim() !== '');
        const argv = argvOf(
          hostShellArgv({ folder: { kind: 'posix', path: '/x' }, platform: 'linux', command }),
        );
        const quoted = `'${command.trim().replaceAll("'", `'\\''`)}'`;
        expect(decodeShellScript(argv[3] ?? '')).toContain(`-i -c ${quoted}`);
      }),
    );
  });

  it('quotes for PowerShell so that undoubling the quotes gives the string back', () => {
    fc.assert(
      fc.property(fc.string(), (value) => {
        const quoted = powerShellQuote(value);
        expect(quoted.startsWith("'") && quoted.endsWith("'")).toBe(true);
        expect(quoted.slice(1, -1).replaceAll("''", "'")).toBe(value);
        // No lone quote inside: every one is doubled, so the literal cannot end early.
        expect(quoted.slice(1, -1).replaceAll("''", '')).not.toContain("'");
      }),
    );
  });
});
