import { describe, expect, it } from 'vitest';
import {
  closeSucceeded,
  closeWindowInvocation,
  listWindowsInvocation,
  parseWindowList,
  WINDOW_ID_ENV,
  WINDOW_TITLE_ENV,
  windowPlatform,
  windowToolFailure,
} from './window-command.js';

describe('windowPlatform', () => {
  it('knows the three desktops and nothing else', () => {
    expect(windowPlatform('linux')).toBe('linux');
    expect(windowPlatform('freebsd')).toBeUndefined();
  });
});

describe('parseWindowList', () => {
  it('reads wmctrl rows, keeping only the editor’s windows', () => {
    const stdout = [
      '0x03c00003  0 desk main.ts - webapp [Dev Container: webapp] - Visual Studio Code',
      '0x04200007  1 desk Inbox - Mail',
      '0x05000001 -1 desk a - b - Visual Studio Code - Insiders',
      '',
    ].join('\n');

    expect(parseWindowList('linux', stdout)).toEqual([
      { id: '0x03c00003', title: 'main.ts - webapp [Dev Container: webapp] - Visual Studio Code' },
      { id: '0x05000001', title: 'a - b - Visual Studio Code - Insiders' },
    ]);
  });

  it('reads the JSON the Windows and macOS scripts print', () => {
    expect(
      parseWindowList('win32', '[{"id":"1312","title":"a, b - Visual Studio Code"}]\r\n'),
    ).toEqual([{ id: '1312', title: 'a, b - Visual Studio Code' }]);
  });

  /** PowerShell 5.1 unwraps a one-element array. */
  it('accepts a bare object where an array was meant', () => {
    expect(parseWindowList('win32', '{"id":"7","title":"x"}')).toEqual([{ id: '7', title: 'x' }]);
  });

  it('answers with nothing, rather than throwing, for output it cannot read', () => {
    expect(parseWindowList('darwin', 'execution error')).toEqual([]);
    expect(parseWindowList('darwin', '[{"id":1,"title":"x"},null,{"title":"y"}]')).toEqual([]);
  });
});

describe('closeWindowInvocation', () => {
  it('names a wmctrl window by id', () => {
    expect(closeWindowInvocation('linux', { id: '0x03c00003', title: 't' })).toEqual({
      command: 'wmctrl',
      args: ['-i', '-c', '0x03c00003'],
    });
  });

  /** The id is about to name a window to the OS, so its shape is checked even though the list step issued it. */
  it('refuses an id that is not the shape the platform issues', () => {
    expect(closeWindowInvocation('linux', { id: '0x1; rm -rf ~', title: 't' })).toBeUndefined();
    expect(closeWindowInvocation('win32', { id: '12 -or 1', title: 't' })).toBeUndefined();
    expect(closeWindowInvocation('darwin', { id: 'Finder', title: 't' })).toBeUndefined();
  });

  /** The script is a constant; the target is data beside it. */
  it('passes the target in the environment, never in the script', () => {
    const hostile = 'x"); do shell script "id" --';
    const mac = closeWindowInvocation('darwin', { id: 'Code', title: hostile });
    expect(mac?.env).toEqual({ [WINDOW_ID_ENV]: 'Code', [WINDOW_TITLE_ENV]: hostile });
    expect(mac?.args.join(' ')).not.toContain(hostile);

    const win = closeWindowInvocation('win32', { id: '1312', title: hostile });
    expect(win?.env).toEqual({ [WINDOW_ID_ENV]: '1312' });
    const script = Buffer.from(win?.args.at(-1) ?? '', 'base64').toString('utf16le');
    expect(script).toContain('0x0010');
    expect(script).not.toContain('1312');
  });
});

describe('listWindowsInvocation', () => {
  it('encodes the PowerShell script rather than quoting it', () => {
    const { command, args } = listWindowsInvocation('win32');
    expect(command).toBe('powershell.exe');
    expect(args).toContain('-EncodedCommand');
    expect(Buffer.from(args.at(-1) ?? '', 'base64').toString('utf16le')).toContain('EnumWindows');
  });
});

describe('closeSucceeded', () => {
  it('believes the script’s own word on Windows and macOS', () => {
    expect(closeSucceeded('darwin', 'closed\n')).toBe(true);
    expect(closeSucceeded('darwin', 'missing\n')).toBe(false);
    expect(closeSucceeded('win32', 'failed')).toBe(false);
  });
});

describe('windowToolFailure', () => {
  it('names the missing tool on Linux', () => {
    expect(windowToolFailure('linux', { code: 'ENOENT', stderr: '' })).toMatch(/wmctrl/);
  });

  it('names the permission on macOS', () => {
    expect(
      windowToolFailure('darwin', {
        stderr:
          'execution error: System Events got an error: osascript is not allowed assistive access. (-1719)',
      }),
    ).toMatch(/Accessibility/);
  });

  it('passes anything else along', () => {
    expect(windowToolFailure('win32', { stderr: 'a\nb\nc' })).toBe(
      'Could not reach the editor’s windows: b c',
    );
  });
});
