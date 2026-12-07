// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { TerminalCommand } from '../../models/index.js';
import { CommandEditor } from './CommandEditor.js';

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

function renderEditor(
  commands: readonly TerminalCommand[] = [],
  scope: 'global' | 'container' = 'container',
) {
  const onChange = vi.fn();
  const { container: dom } = render(
    <CommandEditor scope={scope} commands={commands} onChange={onChange} />,
  );
  return { onChange, dom };
}

describe('CommandEditor', () => {
  it('says so when the list is empty, by scope', () => {
    renderEditor([], 'global');
    expect(screen.getByText(/No global commands yet/)).toBeDefined();
  });

  it('lists each command with what it runs', () => {
    renderEditor([claude, dev]);
    expect(screen.getByText('bun run dev')).toBeDefined();
    expect(screen.getByRole('button', { name: 'Edit Claude Code' })).toBeDefined();
    expect(screen.getByRole('button', { name: 'Remove Dev server' })).toBeDefined();
  });

  it('marks the rows of a global list and not of a container one', () => {
    expect(renderEditor([claude], 'global').dom.querySelector('.command-scope')).not.toBeNull();
    expect(renderEditor([claude], 'container').dom.querySelector('.command-scope')).toBeNull();
  });

  /** An offer, never a default: one click adds it, and it is then not offered again. */
  it('adds a preset in one click and stops offering one already present', async () => {
    const { onChange } = renderEditor([claude]);
    expect(screen.queryByRole('button', { name: 'Claude Code' })).toBeNull();

    await userEvent.click(screen.getByRole('button', { name: 'Codex' }));
    expect(onChange).toHaveBeenCalledWith([
      claude,
      { label: 'Codex', command: 'codex', icon: 'terminal' },
    ]);
  });

  it('adds a command with the chosen icon', async () => {
    const { onChange } = renderEditor();
    const submit = screen.getByRole('button', { name: 'Add command' });
    expect(submit.hasAttribute('disabled')).toBe(true);

    await userEvent.click(screen.getByRole('radio', { name: 'Rocket icon' }));
    await userEvent.type(screen.getByRole('textbox', { name: 'Label' }), 'Deploy');
    await userEvent.type(screen.getByRole('textbox', { name: 'Command' }), 'make deploy{Enter}');

    expect(onChange).toHaveBeenCalledWith([
      { icon: 'rocket', label: 'Deploy', command: 'make deploy' },
    ]);
    expect((screen.getByRole('textbox', { name: 'Command' }) as HTMLInputElement).value).toBe('');
  });

  it('edits a command in the same form, and can back out', async () => {
    const { onChange } = renderEditor([claude]);
    await userEvent.click(screen.getByRole('button', { name: 'Edit Claude Code' }));

    const command = screen.getByRole('textbox', { name: 'Command' }) as HTMLInputElement;
    expect(command.value).toBe('claude');
    expect(screen.getByRole('radio', { name: 'Claude icon' }).getAttribute('aria-checked')).toBe(
      'true',
    );

    await userEvent.type(command, ' --continue');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(onChange).toHaveBeenCalledWith([{ ...claude, command: 'claude --continue' }]);

    await userEvent.click(screen.getByRole('button', { name: 'Edit Claude Code' }));
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('button', { name: 'Add command' })).toBeDefined();
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('removes a command', async () => {
    const { onChange } = renderEditor([claude, dev]);
    await userEvent.click(screen.getByRole('button', { name: 'Remove Claude Code' }));
    expect(onChange).toHaveBeenCalledWith([dev]);
  });
});
