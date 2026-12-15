// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ComponentProps } from 'react';
import type { GitRepository } from '../../models/index.js';
import { asRepositoryId } from '../../models/index.js';
import { Repositories } from './Repositories.js';

const notes: GitRepository = {
  id: asRepositoryId('/home/dev/code/notes'),
  name: 'notes',
  folder: { kind: 'posix', path: '/home/dev/code/notes' },
  root: '/home/dev',
};

/** A View test: literal props, asserting only on what is rendered. */
function renderList(overrides: Partial<ComponentProps<typeof Repositories>> = {}) {
  const onOpen = vi.fn();
  const onOpenTerminal = vi.fn();
  render(
    <Repositories
      repositories={[notes]}
      summary="1 git repository on this machine has no dev container."
      truncated={false}
      editorName="VS Code"
      editorAvailable
      terminalName="GNOME Terminal"
      terminalAvailable
      globalCommands={[]}
      gitFor={() => undefined}
      onOpen={onOpen}
      onOpenTerminal={onOpenTerminal}
      {...overrides}
    />,
  );
  return { onOpen, onOpenTerminal };
}

describe('Repositories', () => {
  /** The row has to say what it is: this is the list that is NOT dev containers. */
  it('tags each row as a git repository and shows where it is', () => {
    renderList();
    expect(screen.getByRole('heading', { name: 'notes' })).toBeTruthy();
    expect(screen.getByText('Git repo')).toBeTruthy();
    expect(screen.getByText('/home/dev/code/notes')).toBeTruthy();
  });

  it('opens the folder in the editor', async () => {
    const { onOpen } = renderList();
    await userEvent.click(screen.getByRole('button', { name: 'Open in VS Code' }));
    expect(onOpen).toHaveBeenCalledWith(notes);
  });

  it('opens a plain terminal with no command named', async () => {
    const { onOpenTerminal } = renderList();
    await userEvent.click(screen.getByRole('button', { name: 'Terminal' }));
    expect(onOpenTerminal).toHaveBeenCalledWith(notes);
  });

  it('draws a button per global command, which says it runs on this machine', async () => {
    const { onOpenTerminal } = renderList({
      globalCommands: [{ id: 'c1', label: 'Claude Code', command: 'claude', icon: 'claude' }],
    });
    const button = screen.getByRole('button', { name: 'Claude Code' });
    expect(button.getAttribute('title')).toContain('Runs on this machine, not in a container.');
    await userEvent.click(button);
    expect(onOpenTerminal).toHaveBeenCalledWith(notes, 'c1');
  });

  it('shows the branch the checkout is on', () => {
    renderList({ gitFor: () => ({ kind: 'branch', branch: 'main' }) });
    expect(screen.getByLabelText('Branch main')).toBeTruthy();
  });

  it('disables Terminal and the commands, with the reason, when no emulator was found', () => {
    renderList({
      terminalAvailable: false,
      globalCommands: [{ id: 'c1', label: 'Claude Code', command: 'claude', icon: 'claude' }],
    });
    const terminal = screen.getByRole('button', { name: 'Terminal' });
    expect(terminal.hasAttribute('disabled')).toBe(true);
    expect(terminal.getAttribute('title')).toBe('GNOME Terminal was not found on this machine.');
    expect(screen.getByRole('button', { name: 'Claude Code' }).hasAttribute('disabled')).toBe(true);
  });

  it('disables Open when the editor is missing', () => {
    renderList({ editorAvailable: false });
    expect(screen.getByRole('button', { name: 'Open in VS Code' }).hasAttribute('disabled')).toBe(
      true,
    );
  });

  it('says so when the scan stopped early', () => {
    renderList({ truncated: true });
    expect(screen.getByText(/The scan stopped early/)).toBeTruthy();
  });
});
