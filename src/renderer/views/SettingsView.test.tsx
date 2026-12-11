// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ComponentProps } from 'react';
import { SettingsView } from './SettingsView.js';

/** A View test: literal props in, rendered controls and callbacks out. */
function renderSettings(overrides: Partial<ComponentProps<typeof SettingsView>> = {}) {
  const handlers = {
    onChangeGlobalCommands: vi.fn(),
    onSetRepositoriesEnabled: vi.fn(),
    onSetUpdateChecks: vi.fn(),
    onSetPrereleases: vi.fn(),
  };
  render(
    <SettingsView
      globalCommands={[]}
      repositoriesEnabled={false}
      updateChecks
      prereleases={false}
      updateBusy={false}
      {...handlers}
      {...overrides}
    />,
  );
  return handlers;
}

function pressed(group: string, name: string): string | null {
  return within(screen.getByRole('group', { name: group }))
    .getByRole('button', { name })
    .getAttribute('aria-pressed');
}

describe('SettingsView', () => {
  it('lists the global commands', () => {
    renderSettings({
      globalCommands: [{ id: 'g1', label: 'Claude Code', command: 'claude', icon: 'claude' }],
    });
    expect(screen.getByRole('button', { name: 'Edit Claude Code' })).toBeDefined();
  });

  /** A preset is one click, and what goes back is the whole next list. */
  it('adds a preset to the global list in one click', async () => {
    const { onChangeGlobalCommands } = renderSettings();
    await userEvent.click(screen.getByRole('button', { name: 'Claude Code' }));
    expect(onChangeGlobalCommands).toHaveBeenCalledWith([
      { label: 'Claude Code', command: 'claude', icon: 'claude' },
    ]);
  });

  it('shows plain repositories as off, and asks to turn them on', async () => {
    const { onSetRepositoriesEnabled } = renderSettings();
    expect(pressed('Plain git repositories', 'Off')).toBe('true');

    await userEvent.click(
      within(screen.getByRole('group', { name: 'Plain git repositories' })).getByRole('button', {
        name: 'On',
      }),
    );
    expect(onSetRepositoriesEnabled).toHaveBeenCalledWith(true);
  });

  /** Two defaults that point opposite ways: checks on, prereleases off. */
  it('shows update checks as on and prereleases as off', () => {
    renderSettings();
    expect(pressed('Check for updates', 'On')).toBe('true');
    expect(pressed('Prerelease versions', 'Off')).toBe('true');
  });

  it('asks to opt in to prereleases', async () => {
    const { onSetPrereleases } = renderSettings();
    await userEvent.click(
      within(screen.getByRole('group', { name: 'Prerelease versions' })).getByRole('button', {
        name: 'On',
      }),
    );
    expect(onSetPrereleases).toHaveBeenCalledWith(true);
  });

  it('asks to turn update checks off', async () => {
    const { onSetUpdateChecks } = renderSettings();
    await userEvent.click(
      within(screen.getByRole('group', { name: 'Check for updates' })).getByRole('button', {
        name: 'Off',
      }),
    );
    expect(onSetUpdateChecks).toHaveBeenCalledWith(false);
  });

  it('shows the state the main process answered with', () => {
    renderSettings({ prereleases: true, updateChecks: false, repositoriesEnabled: true });
    expect(pressed('Prerelease versions', 'On')).toBe('true');
    expect(pressed('Check for updates', 'Off')).toBe('true');
    expect(pressed('Plain git repositories', 'On')).toBe('true');
  });

  /** One answer at a time: a second click would race the first one's reply. */
  it('disables the update switches while one is being answered', () => {
    renderSettings({ updateBusy: true });
    const group = screen.getByRole('group', { name: 'Prerelease versions' });
    expect(within(group).getByRole('button', { name: 'On' }).hasAttribute('disabled')).toBe(true);
  });
});
