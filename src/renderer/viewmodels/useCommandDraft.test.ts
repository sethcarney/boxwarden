// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import type { TerminalCommand, TerminalCommandDraft } from '../../models/index.js';
import { useCommandDraft } from './useCommandDraft.js';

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

function setup(commands: readonly TerminalCommand[] = []) {
  const onChange = vi.fn<(next: readonly TerminalCommandDraft[]) => void>();
  const hook = renderHook(() => useCommandDraft(commands, onChange));
  return { ...hook, onChange };
}

describe('useCommandDraft', () => {
  it('starts blank, adding, and unable to submit', () => {
    const { result } = setup();
    expect(result.current).toMatchObject({
      icon: 'terminal',
      label: '',
      command: '',
      editingId: undefined,
      canSubmit: false,
    });
  });

  it('does not submit a command with nothing to run', () => {
    const { result, onChange } = setup();
    act(() => {
      result.current.setLabel('Empty');
      result.current.setCommand('   ');
    });
    expect(result.current.canSubmit).toBe(false);
    act(() => {
      result.current.submit();
    });
    expect(onChange).not.toHaveBeenCalled();
  });

  /**
   * No id KEY on a new command: the main process assigns one, and the whole
   * next list is what goes back, not the one entry.
   */
  it('appends the form to the list, without an id, and clears itself', () => {
    const { result, onChange } = setup([claude]);
    act(() => {
      result.current.setIcon('beaker');
      result.current.setLabel('Tests');
      result.current.setCommand('bun test');
    });
    act(() => {
      result.current.submit();
    });

    expect(onChange).toHaveBeenCalledWith([
      claude,
      { icon: 'beaker', label: 'Tests', command: 'bun test' },
    ]);
    expect(result.current).toMatchObject({ icon: 'terminal', label: '', command: '' });
  });

  it('loads a command into the form and saves over it, in place', () => {
    const { result, onChange } = setup([claude, dev]);
    act(() => {
      result.current.edit(claude);
    });
    expect(result.current).toMatchObject({
      icon: 'claude',
      label: 'Claude Code',
      command: 'claude',
      editingId: 'g1',
    });

    act(() => {
      result.current.setCommand('claude --continue');
    });
    act(() => {
      result.current.submit();
    });

    expect(onChange).toHaveBeenCalledWith([{ ...claude, command: 'claude --continue' }, dev]);
    expect(result.current.editingId).toBeUndefined();
  });

  it('cancels an edit without changing the list', () => {
    const { result, onChange } = setup([claude]);
    act(() => {
      result.current.edit(claude);
    });
    act(() => {
      result.current.cancel();
    });
    expect(result.current).toMatchObject({ label: '', command: '', editingId: undefined });
    expect(onChange).not.toHaveBeenCalled();
  });

  it('removes by id', () => {
    const { result, onChange } = setup([claude, dev]);
    act(() => {
      result.current.remove('g1');
    });
    expect(onChange).toHaveBeenCalledWith([dev]);
  });

  /** Otherwise Save would quietly add the removed command back. */
  it('stops editing a command that was just removed', () => {
    const { result } = setup([claude, dev]);
    act(() => {
      result.current.edit(claude);
    });
    act(() => {
      result.current.remove('g1');
    });
    expect(result.current.editingId).toBeUndefined();
    expect(result.current.command).toBe('');
  });

  it('keeps an edit in progress when a different command is removed', () => {
    const { result } = setup([claude, dev]);
    act(() => {
      result.current.edit(claude);
    });
    act(() => {
      result.current.remove('c1');
    });
    expect(result.current.editingId).toBe('g1');
  });

  it('adds a preset in one step, leaving the form alone', () => {
    const { result, onChange } = setup([dev]);
    act(() => {
      result.current.setCommand('half typed');
    });
    const preset = { label: 'Claude Code', command: 'claude', icon: 'claude' } as const;
    act(() => {
      result.current.addPreset(preset);
    });
    expect(onChange).toHaveBeenCalledWith([dev, preset]);
    expect(result.current.command).toBe('half typed');
  });
});
