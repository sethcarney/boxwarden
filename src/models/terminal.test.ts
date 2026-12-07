import { describe, expect, it } from 'vitest';
import {
  COMMAND_ICONS,
  COMMAND_PRESETS,
  MAX_COMMAND_LABEL_LENGTH,
  MAX_COMMAND_LENGTH,
  MAX_COMMANDS_PER_SCOPE,
  NO_COMMANDS,
  commandName,
  findCommand,
  normaliseCommandText,
  parseCommandIcon,
  parseCommandList,
  parseTerminalCommands,
  removeCommand,
  upsertCommand,
  withContainerCommands,
  type TerminalCommand,
} from './terminal.js';

/** A counter in place of `randomUUID`, so an assigned id is a fixed value. */
function counter(): () => string {
  let next = 0;
  return () => `new-${String(++next)}`;
}

const claude: TerminalCommand = {
  id: 'g1',
  label: 'Claude Code',
  command: 'claude',
  icon: 'claude',
};
const dev: TerminalCommand = {
  id: 'c1',
  label: 'Dev server',
  command: 'bun run dev',
  icon: 'play',
};

describe('normaliseCommandText', () => {
  it('answers undefined for blank input', () => {
    expect(normaliseCommandText('')).toBeUndefined();
    expect(normaliseCommandText('   \n ')).toBeUndefined();
  });

  /**
   * NUL is stripped rather than rejected because it cannot survive the journey
   * regardless: it terminates the string at the exec boundary, so a command
   * containing one would be truncated somewhere far less visible than here.
   */
  it('strips the characters that would be silently mangled later', () => {
    expect(normaliseCommandText('echo\0 hi')).toBe('echo hi');
    expect(normaliseCommandText('echo\r\nhi')).toBe('echo\nhi');
  });

  it('keeps the shell syntax that is the whole point of a command', () => {
    // The command runs inside the container. Quoting it out of existence here
    // would break the feature, not secure it: containment is argv, not a filter.
    expect(normaliseCommandText('cd $HOME && bun run dev | tee log')).toBe(
      'cd $HOME && bun run dev | tee log',
    );
  });

  it('bounds the length', () => {
    expect(normaliseCommandText('x'.repeat(5_000))).toHaveLength(MAX_COMMAND_LENGTH);
  });
});

describe('commandName', () => {
  it.each([
    ['claude', 'claude'],
    ['claude --dangerously-skip-permissions', 'claude'],
    ['  /usr/local/bin/claude --continue', 'claude'],
    ['FOO=1 BAR=2 codex exec', 'codex'],
    ['bun run dev', 'bun'],
  ])('names %j as %j', (command, name) => {
    expect(commandName(command)).toBe(name);
  });

  it('has no name for no command', () => {
    expect(commandName('')).toBeUndefined();
    expect(commandName('   ')).toBeUndefined();
  });

  it('falls back to the first word when the command is only an assignment', () => {
    expect(commandName('FOO=1')).toBe('FOO=1');
  });
});

describe('parseCommandIcon', () => {
  it('accepts every icon in the table', () => {
    for (const icon of COMMAND_ICONS) expect(parseCommandIcon(icon)).toBe(icon);
  });

  it.each([undefined, null, 7, '', 'skull', '<svg>', {}])(
    'falls back to terminal for %j',
    (raw) => {
      expect(parseCommandIcon(raw)).toBe('terminal');
    },
  );
});

describe('COMMAND_PRESETS', () => {
  /** A preset is an offer. One that arrived with an id would look already saved. */
  it('carries no ids, and only icons the table has', () => {
    for (const preset of COMMAND_PRESETS) {
      expect(preset.id).toBeUndefined();
      expect(COMMAND_ICONS).toContain(preset.icon);
    }
  });

  it('survives its own parser unchanged', () => {
    const parsed = parseCommandList(COMMAND_PRESETS, counter());
    expect(parsed.map(({ label, command, icon }) => ({ label, command, icon }))).toEqual(
      COMMAND_PRESETS,
    );
  });
});

describe('parseCommandList', () => {
  it.each([undefined, null, 'claude', 7, {}, { 0: claude }])('reads %j as no commands', (raw) => {
    expect(parseCommandList(raw, counter())).toEqual([]);
  });

  it('keeps a well-formed entry as it is', () => {
    expect(parseCommandList([claude, dev], counter())).toEqual([claude, dev]);
  });

  it('drops entries with nothing to run', () => {
    const raw = [null, 'claude', 7, [], {}, { label: 'x' }, { command: '   ' }, { command: 7 }];
    expect(parseCommandList(raw, counter())).toEqual([]);
  });

  it('normalises the command text', () => {
    expect(parseCommandList([{ id: 'a', command: '  make \r\n' }], counter())[0]?.command).toBe(
      'make',
    );
  });

  it("labels an unlabelled command with its program's name", () => {
    const [first, second] = parseCommandList(
      [{ command: 'FOO=1 /usr/bin/codex exec' }, { command: 'make', label: '   ' }],
      counter(),
    );
    expect(first?.label).toBe('codex');
    expect(second?.label).toBe('make');
  });

  it('collapses whitespace in a label and bounds its length', () => {
    const [first, second] = parseCommandList(
      [
        { command: 'a', label: '  Dev \n  server ' },
        { command: 'b', label: 'x'.repeat(200) },
      ],
      counter(),
    );
    expect(first?.label).toBe('Dev server');
    expect(second?.label).toHaveLength(MAX_COMMAND_LABEL_LENGTH);
  });

  it('falls back to the terminal icon for one it does not have', () => {
    expect(parseCommandList([{ command: 'a', icon: 'skull' }], counter())[0]?.icon).toBe(
      'terminal',
    );
  });

  /**
   * The id is what the renderer sends back to run a command, and it ends up in
   * a DOM id too. One that is missing, malformed or repeated is replaced.
   */
  it.each([undefined, 7, '', 'has space', '../x', 'a"b', 'x'.repeat(65)])(
    'assigns a fresh id in place of %j',
    (id) => {
      expect(parseCommandList([{ id, command: 'a' }], counter())[0]?.id).toBe('new-1');
    },
  );

  it('never lets two entries share an id', () => {
    const parsed = parseCommandList(
      [
        { id: 'same', command: 'a' },
        { id: 'same', command: 'b' },
      ],
      counter(),
    );
    expect(parsed.map((entry) => entry.id)).toEqual(['same', 'new-1']);
  });

  it('bounds the list', () => {
    const raw = Array.from({ length: 50 }, (_, index) => ({ command: `echo ${String(index)}` }));
    expect(parseCommandList(raw, counter())).toHaveLength(MAX_COMMANDS_PER_SCOPE);
  });

  it('carries nothing but the four fields', () => {
    const parsed = parseCommandList([{ ...claude, extra: 'x', __proto__: { y: 1 } }], counter());
    expect(Object.keys(parsed[0] ?? {}).sort()).toEqual(['command', 'icon', 'id', 'label']);
  });
});

describe('parseTerminalCommands', () => {
  it.each([undefined, null, 'x', 7, []])('reads %j as no commands', (raw) => {
    expect(parseTerminalCommands(raw, counter())).toEqual(NO_COMMANDS);
  });

  it('reads both scopes', () => {
    const raw = { global: [claude], byContainer: { '/work/app': [dev] } };
    expect(parseTerminalCommands(raw, counter())).toEqual(raw);
  });

  it('drops a container key with nothing under it', () => {
    const raw = { byContainer: { '/a': [], '/b': 'x', '': [dev], '/c': [{ command: ' ' }] } };
    expect(parseTerminalCommands(raw, counter())).toEqual(NO_COMMANDS);
  });

  it('survives a malformed byContainer', () => {
    expect(parseTerminalCommands({ global: [claude], byContainer: 7 }, counter())).toEqual({
      global: [claude],
      byContainer: {},
    });
  });
});

describe('withContainerCommands', () => {
  const stored = { global: [claude], byContainer: { '/a': [dev] } };

  it('replaces one container and leaves the rest alone', () => {
    const next = withContainerCommands(stored, '/b', [claude]);
    expect(next).toEqual({ global: [claude], byContainer: { '/a': [dev], '/b': [claude] } });
    expect(stored.byContainer).toEqual({ '/a': [dev] });
  });

  /** The file should not grow for every container somebody once opened the editor on. */
  it('removes the key for an empty list', () => {
    expect(withContainerCommands(stored, '/a', []).byContainer).toEqual({});
  });
});

describe('findCommand', () => {
  const stored = { global: [claude], byContainer: { '/a': [dev] } };

  it('finds a container command and a global one', () => {
    expect(findCommand(stored, '/a', 'c1')).toBe(dev);
    expect(findCommand(stored, '/a', 'g1')).toBe(claude);
    expect(findCommand(stored, '/elsewhere', 'g1')).toBe(claude);
  });

  /**
   * This is the lookup that runs before anything is spawned. An id is only
   * good on the container whose list it is in.
   */
  it("does not find another container's command", () => {
    expect(findCommand(stored, '/b', 'c1')).toBeUndefined();
  });

  it.each([undefined, null, 7, '', 'nope', { id: 'g1' }])('finds nothing for %j', (id) => {
    expect(findCommand(stored, '/a', id)).toBeUndefined();
  });
});

describe('upsertCommand and removeCommand', () => {
  it('appends a draft with no id', () => {
    const draft = { label: 'Tests', command: 'bun test', icon: 'beaker' } as const;
    expect(upsertCommand([claude], draft)).toEqual([claude, draft]);
  });

  it('replaces the entry a draft shares an id with, in place', () => {
    const edited = { ...claude, command: 'claude --continue' };
    expect(upsertCommand([claude, dev], edited)).toEqual([edited, dev]);
  });

  it('appends a draft whose id is not in the list', () => {
    expect(upsertCommand([claude], dev)).toEqual([claude, dev]);
  });

  it('removes by id', () => {
    expect(removeCommand([claude, dev], 'g1')).toEqual([dev]);
    expect(removeCommand([claude], 'nope')).toEqual([claude]);
  });
});
