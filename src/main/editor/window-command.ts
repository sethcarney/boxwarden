import type { EditorWindow } from '../../models/index.js';

/**
 * Listing and closing editor windows: the command lines, and the parsers for
 * what they print. Pure, `window.ts` is the shell that spawns them.
 *
 * Two steps on every platform, LIST then CLOSE, with the decision in between
 * made by `planWindowClose`. A single "find and close" script per platform
 * would put the matching rule in three languages and test it in none.
 *
 * Nothing user- or container-supplied is ever spliced into a script. The
 * scripts are constants; the one value that varies, which window, travels in
 * the child's ENVIRONMENT, and is validated here first. Same reasoning as
 * `encodeShellScript`: passing data beside the code means modelling no parser.
 *
 * **Not yet seen through on a real desktop.** The matching and the parsing are
 * tested; that each window system answers these exact invocations is the part
 * only a real run can settle. See `docs/roadmap.md`.
 */

export interface WindowInvocation {
  readonly command: string;
  readonly args: readonly string[];
  /** Added to the child's environment. Data, never code. */
  readonly env?: Readonly<Record<string, string>>;
}

export type WindowPlatform = 'linux' | 'darwin' | 'win32';

export function windowPlatform(platform: string): WindowPlatform | undefined {
  return platform === 'linux' || platform === 'darwin' || platform === 'win32'
    ? platform
    : undefined;
}

/** The environment variables the close scripts read their target from. */
export const WINDOW_ID_ENV = 'BOXWARDEN_WINDOW_ID';
export const WINDOW_TITLE_ENV = 'BOXWARDEN_WINDOW_TITLE';

/* ------------------------------------------------------------------ Windows */

/**
 * `EnumWindows` through P/Invoke, because nothing shorter sees more than one
 * window per process: `Get-Process`'s `MainWindowTitle` is exactly one title,
 * and every VS Code window belongs to the same main process.
 *
 * C# 5 on purpose (`out uint pid` declared first, no `out var`): Windows
 * PowerShell 5.1 compiles `Add-Type` with the framework's old compiler.
 */
const WIN32_TYPE = [
  "$ErrorActionPreference = 'Stop'",
  "Add-Type -TypeDefinition '",
  'using System; using System.Text; using System.Collections.Generic; using System.Runtime.InteropServices;',
  'public static class BoxwardenWindows {',
  '  delegate bool EnumProc(IntPtr h, IntPtr l);',
  '  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc cb, IntPtr l);',
  '  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);',
  '  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);',
  '  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);',
  '  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint msg, IntPtr w, IntPtr l);',
  '  public static List<string[]> List() {',
  '    var found = new List<string[]>();',
  '    EnumWindows(delegate(IntPtr h, IntPtr l) {',
  '      if (IsWindowVisible(h)) {',
  '        var text = new StringBuilder(1024); GetWindowText(h, text, 1024);',
  '        uint pid; GetWindowThreadProcessId(h, out pid);',
  '        if (text.Length > 0) found.Add(new string[] { h.ToInt64().ToString(), pid.ToString(), text.ToString() });',
  '      }',
  '      return true;',
  '    }, IntPtr.Zero);',
  '    return found;',
  '  }',
  '}',
  "'",
].join('\n');

const WIN32_LIST = [
  WIN32_TYPE,
  '$editors = @{}',
  "Get-Process -Name 'Code', 'Code - Insiders' -ErrorAction SilentlyContinue | ForEach-Object { $editors[[string]$_.Id] = $true }",
  '$found = @()',
  'foreach ($w in [BoxwardenWindows]::List()) { if ($editors.ContainsKey($w[1])) { $found += [pscustomobject]@{ id = $w[0]; title = $w[2] } } }',
  '[Console]::OutputEncoding = [Text.Encoding]::UTF8',
  "if ($found.Count -eq 0) { '[]' } else { ConvertTo-Json -Compress -InputObject @($found) }",
].join('\n');

/** WM_CLOSE (0x0010): the message the title bar's X posts. Not WM_DESTROY, not a kill. */
const WIN32_CLOSE = [
  WIN32_TYPE,
  `$handle = [IntPtr][long]$env:${WINDOW_ID_ENV}`,
  "if ([BoxwardenWindows]::PostMessage($handle, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero)) { 'closed' } else { 'failed' }",
].join('\n');

/** `-EncodedCommand` wants UTF-16LE base64, and gets a script with no quoting to survive. */
function powershell(script: string, env?: Readonly<Record<string, string>>): WindowInvocation {
  return {
    command: 'powershell.exe',
    args: [
      '-NoProfile',
      '-NonInteractive',
      '-EncodedCommand',
      Buffer.from(script, 'utf16le').toString('base64'),
    ],
    ...(env === undefined ? {} : { env }),
  };
}

/* -------------------------------------------------------------------- macOS */

/**
 * JavaScript for Automation over System Events, printing JSON.
 *
 * JXA and not AppleScript because AppleScript prints a list of titles joined
 * with ", ", and a window title is free to contain a comma.
 *
 * This is the Accessibility API, so macOS asks the user to allow boxwarden
 * under Privacy & Security the first time. There is no route to another
 * app's windows that does not: VS Code publishes no scripting dictionary.
 */
const DARWIN_LIST = [
  'function run() {',
  "  var se = Application('System Events');",
  '  var out = [];',
  "  ['Code', 'Code - Insiders'].forEach(function (name) {",
  '    var procs = se.processes.whose({ name: name })();',
  '    procs.forEach(function (proc) {',
  '      proc.windows.name().forEach(function (title) {',
  '        if (title) out.push({ id: name, title: title });',
  '      });',
  '    });',
  '  });',
  '  return JSON.stringify(out);',
  '}',
].join('\n');

/** Presses the window's own close button, so VS Code runs its ordinary close. */
const DARWIN_CLOSE = [
  'function run() {',
  "  ObjC.import('Foundation');",
  '  var env = $.NSProcessInfo.processInfo.environment;',
  `  var name = ObjC.unwrap(env.objectForKey('${WINDOW_ID_ENV}'));`,
  `  var title = ObjC.unwrap(env.objectForKey('${WINDOW_TITLE_ENV}'));`,
  "  var se = Application('System Events');",
  '  var wins = se.processes.byName(name).windows.whose({ name: title })();',
  "  if (wins.length !== 1) return 'missing';",
  "  var buttons = wins[0].buttons.whose({ subrole: 'AXCloseButton' })();",
  "  if (buttons.length === 0) return 'failed';",
  '  buttons[0].click();',
  "  return 'closed';",
  '}',
].join('\n');

function osascript(script: string, env?: Readonly<Record<string, string>>): WindowInvocation {
  return {
    command: '/usr/bin/osascript',
    args: ['-l', 'JavaScript', '-e', script],
    ...(env === undefined ? {} : { env }),
  };
}

/* -------------------------------------------------------------------- Linux */

/** What an unrenamed VS Code title ends with, Insiders included. */
const LINUX_APP_NAME = 'Visual Studio Code';

/* ---------------------------------------------------------------- the seam */

export function listWindowsInvocation(platform: WindowPlatform): WindowInvocation {
  switch (platform) {
    case 'win32':
      return powershell(WIN32_LIST);
    case 'darwin':
      return osascript(DARWIN_LIST);
    case 'linux':
      return { command: 'wmctrl', args: ['-l'] };
  }
}

/** One `{id,title}` out of untrusted JSON, or nothing. */
function readWindow(value: unknown): EditorWindow | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const { id, title } = value as { readonly id?: unknown; readonly title?: unknown };
  return typeof id === 'string' && typeof title === 'string' && title !== ''
    ? { id, title }
    : undefined;
}

function parseJsonWindows(stdout: string): readonly EditorWindow[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout.trim());
  } catch {
    return [];
  }
  // PowerShell 5.1 unwraps a one-element array on the way out of ConvertTo-Json.
  const entries: readonly unknown[] = Array.isArray(parsed) ? parsed : [parsed];
  return entries.flatMap((entry) => {
    const window = readWindow(entry);
    return window === undefined ? [] : [window];
  });
}

/**
 * `wmctrl -l`: `<id>  <desktop> <host> <title…>`.
 *
 * The window list is every window on the display, not just the editor's, and
 * there is no dependable process column to filter on, `_NET_WM_PID` is 0 or a
 * namespaced pid for a snap or a flatpak. So the title has to carry the
 * application's name as well, which every unrenamed VS Code title does.
 */
function parseWmctrl(stdout: string): readonly EditorWindow[] {
  return stdout.split(/\r?\n/).flatMap((line) => {
    const match = /^(0x[0-9a-f]+)\s+-?\d+\s+\S+\s+(.*)$/i.exec(line);
    const id = match?.[1];
    const title = match?.[2];
    if (id === undefined || title === undefined) return [];
    return title.includes(LINUX_APP_NAME) ? [{ id, title }] : [];
  });
}

export function parseWindowList(platform: WindowPlatform, stdout: string): readonly EditorWindow[] {
  return platform === 'linux' ? parseWmctrl(stdout) : parseJsonWindows(stdout);
}

/**
 * The close command for one window, or undefined when its id is not the shape
 * this platform issues. The id came back from the list step, but it is checked
 * anyway: it is about to name a window to the operating system.
 */
export function closeWindowInvocation(
  platform: WindowPlatform,
  window: EditorWindow,
): WindowInvocation | undefined {
  switch (platform) {
    case 'win32':
      return /^\d{1,20}$/.test(window.id)
        ? powershell(WIN32_CLOSE, { [WINDOW_ID_ENV]: window.id })
        : undefined;
    case 'darwin':
      return window.id === 'Code' || window.id === 'Code - Insiders'
        ? osascript(DARWIN_CLOSE, {
            [WINDOW_ID_ENV]: window.id,
            [WINDOW_TITLE_ENV]: window.title,
          })
        : undefined;
    case 'linux':
      return /^0x[0-9a-f]{1,16}$/i.test(window.id)
        ? { command: 'wmctrl', args: ['-i', '-c', window.id] }
        : undefined;
  }
}

/** Did the close step say it closed something? Linux has no output; exit 0 is its answer. */
export function closeSucceeded(platform: WindowPlatform, stdout: string): boolean {
  return platform === 'linux' ? true : stdout.trim() === 'closed';
}

/**
 * Why the window tool itself could not run, in words that name what to do.
 * `code` is the spawn error's code (`ENOENT`), `stderr` whatever it printed.
 */
export function windowToolFailure(
  platform: WindowPlatform,
  failure: { readonly code?: string; readonly stderr: string },
): string {
  if (platform === 'linux' && failure.code === 'ENOENT') {
    return 'Closing a window needs wmctrl, which is not installed (for example: sudo apt install wmctrl). It reaches X11 and XWayland windows only; a native Wayland window cannot be closed by another application.';
  }
  if (platform === 'darwin' && /assistive|-1719|-25211|not allowed/i.test(failure.stderr)) {
    return 'macOS did not let boxwarden reach other applications’ windows. Allow it under System Settings → Privacy & Security → Accessibility, then try again.';
  }
  const detail = failure.stderr.trim().split(/\r?\n/).slice(-2).join(' ');
  return `Could not reach the editor’s windows${detail === '' ? '.' : `: ${detail}`}`;
}
