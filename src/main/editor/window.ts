import { execFile } from 'node:child_process';
import type { EditorWindow } from '../../models/index.js';
import type { ActionResult } from '../../shared/ipc.js';
import type { WindowInvocation, WindowPlatform } from './window-command.js';
import {
  closeSucceeded,
  closeWindowInvocation,
  listWindowsInvocation,
  parseWindowList,
  windowPlatform,
  windowToolFailure,
} from './window-command.js';

/**
 * The impure shell around `window-command.ts`: runs the list and close
 * commands, and turns every way they can fail into a sentence.
 *
 * `execFile`, an argv, no shell, the same rule as every other spawn here.
 */

/** PowerShell compiling a type on a cold start is the slow case; this is generous for it. */
const TIMEOUT_MS = 15_000;

export type WindowListResult =
  | { readonly ok: true; readonly windows: readonly EditorWindow[] }
  | { readonly ok: false; readonly message: string };

/** Where `closeEditorWindow` reaches the desktop. A seam so the fixtures can fake it. */
export interface EditorWindowsContext {
  list(): Promise<WindowListResult>;
  close(window: EditorWindow): Promise<ActionResult>;
}

type Run =
  | { readonly ok: true; readonly stdout: string }
  | { readonly ok: false; readonly code?: string; readonly stderr: string };

function run(invocation: WindowInvocation): Promise<Run> {
  return new Promise((resolve) => {
    execFile(
      invocation.command,
      [...invocation.args],
      {
        timeout: TIMEOUT_MS,
        windowsHide: true,
        maxBuffer: 4 * 1024 * 1024,
        env: { ...process.env, ...invocation.env },
      },
      (error, stdout, stderr) => {
        if (error === null) {
          resolve({ ok: true, stdout });
          return;
        }
        const code = typeof error.code === 'string' ? error.code : undefined;
        resolve({ ok: false, stderr, ...(code === undefined ? {} : { code }) });
      },
    );
  });
}

const UNSUPPORTED = 'Closing an editor window is not supported on this operating system.';

function realContext(platform: WindowPlatform): EditorWindowsContext {
  return {
    async list() {
      const result = await run(listWindowsInvocation(platform));
      return result.ok
        ? { ok: true, windows: parseWindowList(platform, result.stdout) }
        : { ok: false, message: windowToolFailure(platform, result) };
    },

    async close(window) {
      const invocation = closeWindowInvocation(platform, window);
      if (invocation === undefined) {
        return {
          ok: false,
          message: 'That window could not be identified to the operating system.',
        };
      }
      const result = await run(invocation);
      if (!result.ok) return { ok: false, message: windowToolFailure(platform, result) };
      return closeSucceeded(platform, result.stdout)
        ? { ok: true }
        : {
            ok: false,
            message:
              'The window was found but did not accept the close request. It may have changed its title in between; try again.',
          };
    },
  };
}

export function editorWindowsFor(platform: string): EditorWindowsContext {
  const supported = windowPlatform(platform);
  if (supported === undefined) {
    return {
      list: () => Promise.resolve({ ok: false, message: UNSUPPORTED }),
      close: () => Promise.resolve({ ok: false, message: UNSUPPORTED }),
    };
  }
  return realContext(supported);
}

/**
 * The fixture run's desktop: one window per fixture that has an editor
 * attached, and a close that always lands. Touches nothing outside the app.
 */
export function fakeEditorWindows(): EditorWindowsContext {
  const windows: EditorWindow[] = [
    { id: '1', title: 'main.ts - webapp [Dev Container: webapp] - Visual Studio Code' },
  ];
  return {
    list: () => Promise.resolve({ ok: true, windows: [...windows] }),
    close: (window) => {
      const at = windows.findIndex((entry) => entry.id === window.id);
      if (at !== -1) windows.splice(at, 1);
      return Promise.resolve({ ok: true });
    },
  };
}
