/**
 * Finding the editor window that belongs to one dev container, so it can be
 * asked to close.
 *
 * ## Why this is a TITLE match
 *
 * It is the only handle there is. The `code` CLI can open and focus windows
 * and cannot enumerate or close them; a window's renderer process carries no
 * folder on its command line; and killing that process does not close the
 * window, it makes VS Code raise "the window terminated unexpectedly", a
 * second dialog in place of the one the user was trying to get rid of.
 *
 * What VS Code does publish is the window title, and for a dev container its
 * default spelling is fixed by the Dev Containers extension:
 *
 *     main.ts - webapp [Dev Container: webapp @ desktop-linux] - Visual Studio Code
 *
 * The root name is the BASENAME OF THE WORKSPACE FOLDER INSIDE THE CONTAINER,
 * followed by ` [Dev Container`. That pair is what is matched. The text after
 * the colon is the `name` from devcontainer.json, which no container label
 * carries, so it is not relied on.
 *
 * ## What that costs, said plainly
 *
 * - A user who rewrote `window.title` to drop the root name is not found. The
 *   answer is "no window found", never a guess.
 * - Two containers whose workspace folders share a basename (one worktree per
 *   agent, all mounted at `/workspaces/app`) match each other's windows. That
 *   is `ambiguous`, and nothing is closed: closing the wrong window is the one
 *   outcome worse than closing none.
 *
 * The close itself is the window manager's ordinary close request, the same
 * one the title bar's X sends, so VS Code still prompts for unsaved files.
 * Nothing here kills a process.
 */

/** One top-level window, as the host's window system reported it. */
export interface EditorWindow {
  /**
   * Whatever the platform closes a window by: an HWND, an X11 window id, or
   * on macOS the owning process's name. Opaque outside the platform shell, and
   * validated there before it is used.
   */
  readonly id: string;
  readonly title: string;
}

const DEV_CONTAINER_SUFFIX = ' [Dev Container';

/** The last segment of a container path, ignoring trailing slashes. */
function basename(containerPath: string): string {
  const trimmed = containerPath.replace(/\/+$/, '');
  const cut = trimmed.lastIndexOf('/');
  return cut === -1 ? trimmed : trimmed.slice(cut + 1);
}

/**
 * The substring a dev container window's title carries, or undefined when the
 * workspace folder has no usable name (`/`, or empty), matching on the bare
 * suffix would select every dev container window on the machine.
 */
export function devContainerWindowNeedle(workspaceFolder: string): string | undefined {
  const name = basename(workspaceFolder);
  return name === '' ? undefined : `${name}${DEV_CONTAINER_SUFFIX}`;
}

/**
 * Does this title belong to a window on that workspace folder?
 *
 * The needle must start the title or follow a space. Without that, `app`
 * would match a window on `webapp`.
 */
export function isDevContainerWindowTitle(title: string, workspaceFolder: string): boolean {
  const needle = devContainerWindowNeedle(workspaceFolder);
  if (needle === undefined) return false;

  let from = 0;
  for (;;) {
    const at = title.indexOf(needle, from);
    if (at === -1) return false;
    if (at === 0 || title[at - 1] === ' ') return true;
    from = at + 1;
  }
}

export type CloseWindowPlan =
  | { readonly kind: 'close'; readonly window: EditorWindow }
  | { readonly kind: 'none'; readonly needle: string | undefined }
  | { readonly kind: 'ambiguous'; readonly count: number; readonly needle: string };

/** Exactly one match closes; anything else explains itself and closes nothing. */
export function planWindowClose(
  windows: readonly EditorWindow[],
  workspaceFolder: string,
): CloseWindowPlan {
  const needle = devContainerWindowNeedle(workspaceFolder);
  if (needle === undefined) return { kind: 'none', needle };

  const matches = windows.filter((window) =>
    isDevContainerWindowTitle(window.title, workspaceFolder),
  );
  const [only] = matches;
  if (only === undefined) return { kind: 'none', needle };
  if (matches.length > 1) return { kind: 'ambiguous', count: matches.length, needle };
  return { kind: 'close', window: only };
}

/** Why nothing was closed, in words for the message bar. */
export function closeWindowRefusal(
  plan: Exclude<CloseWindowPlan, { kind: 'close' }>,
  containerName: string,
): string {
  if (plan.kind === 'ambiguous') {
    return `${String(plan.count)} VS Code windows are titled “${plan.needle}…”, so boxwarden cannot tell which one belongs to ${containerName}. Close the one you mean by hand.`;
  }
  return plan.needle === undefined
    ? `${containerName} has no workspace folder name to look for in a window title.`
    : `No VS Code window titled “${plan.needle}…” was found. It may already be closed, or its window title has been customised.`;
}
