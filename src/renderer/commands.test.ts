import { describe, expect, it } from 'vitest';
import { COMMAND_ICONS, COMMAND_PRESETS } from '../models/index.js';
import {
  commandButtons,
  commandEditorCopy,
  commandIconChoices,
  unusedPresets,
} from './presenters.js';

const claude = { id: 'g1', label: 'Claude Code', command: 'claude', icon: 'claude' } as const;
const dev = { id: 'c1', label: 'Dev server', command: 'bun run dev', icon: 'play' } as const;

describe('commandButtons', () => {
  /**
   * Global first, so the commands a developer has everywhere sit in the same
   * place on every card.
   */
  it('puts the global commands before the container ones, and marks them', () => {
    const buttons = commandButtons([claude], [dev], undefined);
    expect(buttons.map(({ id, global }) => ({ id, global }))).toEqual([
      { id: 'g1', global: true },
      { id: 'c1', global: false },
    ]);
  });

  it('says the whole command, and that a global one is global', () => {
    const [global, own] = commandButtons([claude], [dev], undefined);
    expect(global?.title).toContain('run: claude');
    expect(global?.title).toMatch(/every container/i);
    expect(own?.title).toContain('run: bun run dev');
    expect(own?.title).not.toMatch(/every container/i);
  });

  it('gives the reason a terminal cannot open in place of the command', () => {
    const [button] = commandButtons([claude], [], 'A terminal needs a running container.');
    expect(button?.title).toBe('A terminal needs a running container.');
  });

  it('is empty when nothing was added, which is the default', () => {
    expect(commandButtons([], [], undefined)).toEqual([]);
  });
});

describe('unusedPresets', () => {
  it('offers every preset to an empty list', () => {
    expect(unusedPresets([])).toEqual(COMMAND_PRESETS);
  });

  /** Matched on what runs, so relabelling a preset does not bring its offer back. */
  it('stops offering a preset whose command is already in the list', () => {
    const offered = unusedPresets([{ ...claude, label: 'Agent' }]);
    expect(offered.map((preset) => preset.command)).not.toContain('claude');
    expect(offered).toHaveLength(COMMAND_PRESETS.length - 1);
  });
});

describe('commandIconChoices', () => {
  it('names every icon, in the table order', () => {
    const choices = commandIconChoices();
    expect(choices.map((choice) => choice.icon)).toEqual(COMMAND_ICONS);
    for (const choice of choices) expect(choice.name).not.toBe('');
  });
});

describe('commandEditorCopy', () => {
  it('words the empty state by scope', () => {
    expect(commandEditorCopy('global', false).empty).toMatch(/every running container/);
    expect(commandEditorCopy('container', false).empty).toMatch(/this card only/);
  });

  it('says Save while editing and Add command otherwise', () => {
    expect(commandEditorCopy('global', false).submit).toBe('Add command');
    expect(commandEditorCopy('container', true).submit).toBe('Save');
  });
});
