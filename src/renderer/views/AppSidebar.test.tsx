// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ComponentProps } from 'react';
import { AppSidebar } from './AppSidebar.js';

/**
 * A View test: literal props, asserting only on what is rendered. Which count
 * and which tone are `advisories.ts` and `presenters.ts`, tested there.
 */
function renderSidebar(overrides: Partial<ComponentProps<typeof AppSidebar>> = {}) {
  const onNavigate = vi.fn();
  const onUpdateAction = vi.fn();
  render(
    <AppSidebar
      page="containers"
      onNavigate={onNavigate}
      containerCount={3}
      unbuiltCount={0}
      setup={{ count: 0, tone: 'none', title: 'Nothing to set up.' }}
      engines={undefined}
      selection={undefined}
      engine={{ ok: true, label: 'Docker 29.3.1', title: 'Docker 29.3.1', connectedCount: 1 }}
      pickerDisabled={false}
      onSelectEngine={vi.fn()}
      scannedLabel="scanned just now"
      update={{ label: 'boxwarden 0.3.1 · up to date', title: 'Check again' }}
      updateBusy={false}
      onUpdateAction={onUpdateAction}
      {...overrides}
    />,
  );
  return { onNavigate, onUpdateAction };
}

describe('AppSidebar', () => {
  it('marks the screen that is showing', () => {
    renderSidebar({ page: 'setup' });
    expect(screen.getByRole('button', { name: 'Setup' }).getAttribute('aria-current')).toBe('page');
    expect(screen.getByRole('button', { name: /^Containers/ }).hasAttribute('aria-current')).toBe(
      false,
    );
  });

  it.each([
    [/^Containers/, 'containers'],
    ['Not built yet', 'projects'],
    ['Setup', 'setup'],
    ['Preferences', 'preferences'],
  ] as const)('navigates from %s', async (name, page) => {
    const { onNavigate } = renderSidebar();
    await userEvent.click(screen.getByRole('button', { name }));
    expect(onNavigate).toHaveBeenCalledWith(page);
  });

  /**
   * Setup is reachable while everything works: it is where hidden advice
   * lives, and where a missing engine is explained.
   */
  it('offers Setup with nothing wrong, and draws no count for zero', () => {
    renderSidebar();
    const setup = screen.getByRole('button', { name: 'Setup' });
    expect(setup.querySelector('.nav-count')).toBeNull();
    expect(setup.getAttribute('title')).toBe('Nothing to set up.');
  });

  it('counts active advice on Setup, toned by the worst of it', () => {
    renderSidebar({ setup: { count: 2, tone: 'warning', title: '2 advisories.' } });
    const count = screen.getByRole('button', { name: /^Setup/ }).querySelector('.nav-count');
    expect(count?.textContent).toBe('2');
    expect(count?.classList.contains('nav-count-warning')).toBe(true);
  });

  it('counts the projects that have no container yet', () => {
    renderSidebar({ unbuiltCount: 4 });
    expect(screen.getByRole('button', { name: /^Not built yet/ }).textContent).toContain('4');
  });

  it('shows the engine and when it was scanned', () => {
    renderSidebar();
    expect(screen.getByText('Docker 29.3.1')).toBeDefined();
    expect(screen.getByText('scanned just now')).toBeDefined();
  });

  it('runs the update action from the status line, and not while one is in flight', async () => {
    const { onUpdateAction } = renderSidebar();
    await userEvent.click(screen.getByRole('button', { name: /up to date/ }));
    expect(onUpdateAction).toHaveBeenCalledTimes(1);
  });

  it('disables the update line while a check is in flight', () => {
    renderSidebar({ updateBusy: true });
    expect(screen.getByRole('button', { name: /up to date/ }).hasAttribute('disabled')).toBe(true);
  });

  /** Off by default: no entry at all until the user turns plain repositories on. */
  it('offers Repositories only when they are turned on', async () => {
    renderSidebar();
    expect(screen.queryByRole('button', { name: /^Repositories/ })).toBeNull();
    cleanup();

    const { onNavigate } = renderSidebar({ repositoryCount: 4 });
    const entry = screen.getByRole('button', { name: /^Repositories/ });
    expect(entry.textContent).toContain('4');
    await userEvent.click(entry);
    expect(onNavigate).toHaveBeenCalledWith('repositories');
  });

  /** Two screens, because they are two things: how it looks, and what it does. */
  it('offers Preferences and Settings separately', async () => {
    const { onNavigate } = renderSidebar();
    expect(screen.getByRole('button', { name: 'Preferences' })).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Settings' }));
    expect(onNavigate).toHaveBeenCalledWith('settings');
  });
});
