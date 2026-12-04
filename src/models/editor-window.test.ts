import { describe, expect, it } from 'vitest';
import {
  closeWindowRefusal,
  devContainerWindowNeedle,
  isDevContainerWindowTitle,
  planWindowClose,
} from './editor-window.js';

const TITLE = 'main.ts - webapp [Dev Container: webapp @ desktop-linux] - Visual Studio Code';

describe('devContainerWindowNeedle', () => {
  it('is the workspace folder’s basename plus the extension’s suffix', () => {
    expect(devContainerWindowNeedle('/workspaces/webapp')).toBe('webapp [Dev Container');
    expect(devContainerWindowNeedle('/workspaces/webapp/')).toBe('webapp [Dev Container');
  });

  /** The bare suffix would select every dev container window on the machine. */
  it('refuses a folder with no name', () => {
    expect(devContainerWindowNeedle('/')).toBeUndefined();
    expect(devContainerWindowNeedle('')).toBeUndefined();
  });
});

describe('isDevContainerWindowTitle', () => {
  it('matches the default title, with or without an open file', () => {
    expect(isDevContainerWindowTitle(TITLE, '/workspaces/webapp')).toBe(true);
    expect(
      isDevContainerWindowTitle(
        'webapp [Dev Container: x] - Visual Studio Code',
        '/workspaces/webapp',
      ),
    ).toBe(true);
  });

  it('does not match a folder whose name merely ends the same way', () => {
    expect(isDevContainerWindowTitle(TITLE, '/workspaces/app')).toBe(false);
  });

  it('does not match a local window on a folder of the same name', () => {
    expect(
      isDevContainerWindowTitle('main.ts - webapp - Visual Studio Code', '/workspaces/webapp'),
    ).toBe(false);
  });

  it('keeps looking past a false start', () => {
    expect(
      isDevContainerWindowTitle('xapp [Dev Container] - app [Dev Container: a]', '/workspaces/app'),
    ).toBe(true);
  });
});

describe('planWindowClose', () => {
  const windows = [
    { id: '1', title: TITLE },
    { id: '2', title: 'notes.md - api [Dev Container: api] - Visual Studio Code' },
    { id: '3', title: 'Inbox - Mail' },
  ];

  it('closes the single match', () => {
    expect(planWindowClose(windows, '/workspaces/api')).toEqual({
      kind: 'close',
      window: windows[1],
    });
  });

  it('closes nothing when nothing matches', () => {
    const plan = planWindowClose(windows, '/workspaces/gone');
    expect(plan.kind).toBe('none');
    expect(plan.kind === 'none' && closeWindowRefusal(plan, 'gone')).toMatch(/No VS Code window/);
  });

  /** Worktrees mounted at one path: closing the wrong window is worse than closing none. */
  it('closes nothing when more than one matches', () => {
    const plan = planWindowClose([...windows, { id: '4', title: TITLE }], '/workspaces/webapp');
    expect(plan).toEqual({ kind: 'ambiguous', count: 2, needle: 'webapp [Dev Container' });
    expect(plan.kind === 'ambiguous' && closeWindowRefusal(plan, 'webapp')).toMatch(
      /2 VS Code windows/,
    );
  });
});
