import { describe, expect, it } from 'vitest';
import {
  MAX_STARTUP_COMMAND_LENGTH,
  normaliseStartupCommand,
  parseQuickCommand,
  parseStartupCommands,
  parseTerminalLaunchMode,
  quickCommandName,
  withStartupCommand,
} from './terminal.js';

/**
 * The preferences file lives on disk where a user, an editor, or a
 * half-finished write can reach it, so every case below is really "what happens
 * when the file is not what we wrote". The answer has to be a map, never a
 * throw: losing a startup command is an annoyance, an app that will not start
 * is not.
 */
describe('parseStartupCommands', () => {
  it('reads a well-formed map', () => {
    expect(parseStartupCommands({ '/home/dev/webapp': 'bun run dev' })).toEqual({
      '/home/dev/webapp': 'bun run dev',
    });
  });

  it('treats anything that is not an object as no commands', () => {
    for (const raw of [undefined, null, 42, 'commands', [], true]) {
      expect(parseStartupCommands(raw)).toEqual({});
    }
  });

  it('drops individual bad entries and keeps the rest', () => {
    // One malformed command should cost the user that command, not the file.
    expect(
      parseStartupCommands({ good: 'make watch', numeric: 7, nested: { a: 1 }, '': 'no key' }),
    ).toEqual({ good: 'make watch' });
  });

  it('normalises on the way in, so a hand-edited file cannot smuggle a stray CR through', () => {
    expect(parseStartupCommands({ a: '  make \r\n' })).toEqual({ a: 'make' });
  });
});

describe('normaliseStartupCommand', () => {
  it('clears on blank input', () => {
    expect(normaliseStartupCommand('')).toBeUndefined();
    expect(normaliseStartupCommand('   \n ')).toBeUndefined();
  });

  /**
   * NUL is stripped rather than rejected because it cannot survive the journey
   * regardless: it terminates the string at the exec boundary, so a command
   * containing one would be truncated somewhere far less visible than here.
   */
  it('strips the characters that would be silently mangled later', () => {
    expect(normaliseStartupCommand('echo\0 hi')).toBe('echo hi');
    expect(normaliseStartupCommand('echo\r\nhi')).toBe('echo\nhi');
  });

  it('keeps the shell syntax that is the whole point of the field', () => {
    // The command runs inside the container. Quoting it out of existence here
    // would break the feature, not secure it — containment is argv, not a filter.
    expect(normaliseStartupCommand('cd $HOME && bun run dev | tee log')).toBe(
      'cd $HOME && bun run dev | tee log',
    );
  });

  it('bounds the length', () => {
    expect(normaliseStartupCommand('x'.repeat(5_000))).toHaveLength(MAX_STARTUP_COMMAND_LENGTH);
  });
});

describe('withStartupCommand', () => {
  const base = parseStartupCommands({ a: 'one', b: 'two' });

  it('sets without disturbing the others', () => {
    expect(withStartupCommand(base, 'c', 'three')).toEqual({ a: 'one', b: 'two', c: 'three' });
  });

  it('deletes rather than storing an empty value', () => {
    // An empty entry is indistinguishable from a mistake, and the file would
    // grow for every container the user typed into and cleared again.
    expect(Object.keys(withStartupCommand(base, 'a', '   '))).toEqual(['b']);
  });

  it('does not mutate the map it was given', () => {
    withStartupCommand(base, 'a', 'changed');
    expect(base['a']).toBe('one');
  });
});

describe('parseQuickCommand', () => {
  it('is claude until the user says otherwise', () => {
    expect(parseQuickCommand(undefined)).toBe('claude');
  });

  it.each([null, 7, ['claude'], { command: 'claude' }])(
    'falls back to the default for %j rather than throwing',
    (raw) => {
      expect(parseQuickCommand(raw)).toBe('claude');
    },
  );

  /**
   * The distinction `parseProjectRoots` draws: never set, versus cleared on
   * purpose. Folding them brings the button back on every launch.
   */
  it('keeps an empty command empty, because that is the user turning it off', () => {
    expect(parseQuickCommand('')).toBe('');
    expect(parseQuickCommand('   ')).toBe('');
  });

  it('trims and caps like a startup command', () => {
    expect(parseQuickCommand('  claude --continue \n')).toBe('claude --continue');
    expect(parseQuickCommand('x'.repeat(MAX_STARTUP_COMMAND_LENGTH + 50))).toHaveLength(
      MAX_STARTUP_COMMAND_LENGTH,
    );
  });
});

describe('parseTerminalLaunchMode', () => {
  it('recognises the quick command', () => {
    expect(parseTerminalLaunchMode('quick-command')).toBe('quick-command');
  });

  it.each([undefined, null, 'shell', 'QUICK-COMMAND', 'claude; rm -rf /', 1, {}])(
    'treats %j as a plain shell, which runs nothing extra',
    (raw) => {
      expect(parseTerminalLaunchMode(raw)).toBe('shell');
    },
  );
});

describe('quickCommandName', () => {
  it.each([
    ['claude', 'claude'],
    ['claude --dangerously-skip-permissions', 'claude'],
    ['  /usr/local/bin/claude --continue', 'claude'],
    ['FOO=1 BAR=2 codex exec', 'codex'],
    ['bun run dev', 'bun'],
  ])('names %j as %j', (command, name) => {
    expect(quickCommandName(command)).toBe(name);
  });

  it('has no name for no command, which is how the button knows not to exist', () => {
    expect(quickCommandName('')).toBeUndefined();
    expect(quickCommandName('   ')).toBeUndefined();
  });

  it('falls back to the first word when the command is only an assignment', () => {
    expect(quickCommandName('FOO=1')).toBe('FOO=1');
  });

  it('shortens a name that would widen the action bar', () => {
    const name = quickCommandName('a'.repeat(60));
    expect(name).toHaveLength(24);
    expect(name?.endsWith('…')).toBe(true);
  });
});
