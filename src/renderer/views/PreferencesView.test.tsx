// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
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
    onChangeQuickCommand: vi.fn(),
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
      quickCommand="claude"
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

  it('shows the quick command and commits an edit when the field is left', async () => {
    const { onChangeQuickCommand } = renderPreferences();
    const field = screen.getByRole('textbox', { name: 'Quick command' });
    expect((field as HTMLInputElement).value).toBe('claude');

    await userEvent.clear(field);
    await userEvent.type(field, 'codex{Enter}');
    expect(onChangeQuickCommand).toHaveBeenCalledWith('codex');
  });

  it('does not commit an edit that was abandoned with Escape', async () => {
    const { onChangeQuickCommand } = renderPreferences();
    const field = screen.getByRole('textbox', { name: 'Quick command' });
    await userEvent.type(field, ' --continue{Escape}');
    expect(onChangeQuickCommand).not.toHaveBeenCalled();
    expect((field as HTMLInputElement).value).toBe('claude');
  });
});
