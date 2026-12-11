// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ComponentProps } from 'react';
import { DEFAULT_VIEW } from '../view.js';
import { PreferencesView } from './PreferencesView.js';

/** A View test: literal props in, rendered controls and callbacks out. */
function renderPreferences(overrides: Partial<ComponentProps<typeof PreferencesView>> = {}) {
  const handlers = {
    onChangeView: vi.fn(),
    onChooseEditor: vi.fn(),
    onChooseTerminal: vi.fn(),
    onChangeGlobalCommands: vi.fn(),
  };
  render(
    <PreferencesView
      view={DEFAULT_VIEW}
      editors={[
        { id: 'vscode', displayName: 'VS Code', available: true },
        { id: 'vscode-insiders', displayName: 'VS Code Insiders', available: false },
      ]}
      editorId="vscode"
      terminals={[{ id: 'gnome-terminal', displayName: 'GNOME Terminal', available: true }]}
      terminalId="gnome-terminal"
      showTerminalPicker
      globalCommands={[]}
      {...handlers}
      {...overrides}
    />,
  );
  return handlers;
}

describe('PreferencesView', () => {
  it('marks the button style in use', () => {
    renderPreferences();
    expect(screen.getByRole('button', { name: 'Words' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: 'Icons' }).getAttribute('aria-pressed')).toBe(
      'false',
    );
  });

  /** The whole preference object goes back, so a change here cannot reset the theme. */
  it('changes the button style and leaves the rest of the view alone', async () => {
    const { onChangeView } = renderPreferences({
      view: { layout: 'rows', theme: 'dark', buttons: 'words' },
    });
    await userEvent.click(screen.getByRole('button', { name: 'Icons' }));
    expect(onChangeView).toHaveBeenCalledWith({ layout: 'rows', theme: 'dark', buttons: 'icons' });
  });

  it('says which editors were not found', () => {
    renderPreferences();
    expect(screen.getByRole('option', { name: 'VS Code Insiders (not found)' })).toBeDefined();
  });

  it('chooses an editor by id', async () => {
    const { onChooseEditor } = renderPreferences();
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Open in' }), [
      'vscode-insiders',
    ]);
    expect(onChooseEditor).toHaveBeenCalledWith('vscode-insiders');
  });

  it('chooses a terminal by id', async () => {
    const { onChooseTerminal } = renderPreferences({
      terminals: [
        { id: 'gnome-terminal', displayName: 'GNOME Terminal', available: true },
        { id: 'kitty', displayName: 'kitty', available: true },
      ],
    });
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Terminal' }), ['kitty']);
    expect(onChooseTerminal).toHaveBeenCalledWith('kitty');
  });

  it('leaves the terminal picker out when there is nothing to choose between', () => {
    renderPreferences({ showTerminalPicker: false });
    expect(screen.queryByRole('combobox', { name: 'Terminal' })).toBeNull();
  });

  it('lists the global commands', () => {
    renderPreferences({
      globalCommands: [{ id: 'g1', label: 'Claude Code', command: 'claude', icon: 'claude' }],
    });
    expect(screen.getByRole('button', { name: 'Edit Claude Code' })).toBeDefined();
  });

  /** A preset is one click, and what goes back is the whole next list. */
  it('adds a preset to the global list in one click', async () => {
    const { onChangeGlobalCommands } = renderPreferences();
    await userEvent.click(screen.getByRole('button', { name: 'Claude Code' }));
    expect(onChangeGlobalCommands).toHaveBeenCalledWith([
      { label: 'Claude Code', command: 'claude', icon: 'claude' },
    ]);
  });

  it('shows plain repositories as off by default, and asks to turn them on', async () => {
    const onSetRepositoriesEnabled = vi.fn();
    renderPreferences({ onSetRepositoriesEnabled });
    const group = screen.getByRole('group', { name: 'Plain git repositories' });
    expect(within(group).getByRole('button', { name: 'Off' }).getAttribute('aria-pressed')).toBe(
      'true',
    );

    await userEvent.click(within(group).getByRole('button', { name: 'On' }));
    expect(onSetRepositoriesEnabled).toHaveBeenCalledWith(true);
  });
});
