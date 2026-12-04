import type { EditorDiscovery, EditorTarget, KnownEditorId } from '../../models/index.js';

/**
 * Editor definitions as DATA: an editor is an entry in this file, not a branch
 * in the resolver.
 *
 * VS Code and VS Code Insiders, and nothing else. Cursor and Windsurf were
 * here, and were removed together with Cursor's `config-json` authority: a
 * completed attach was never seen through with either, and an "Open in ..."
 * button that has not been proven is a button that opens an empty window. Do
 * not reintroduce one piecemeal; a fork comes back with its authority spelling
 * verified end to end or not at all.
 *
 * Discovery order per editor is deliberate. `code` on PATH is checked first
 * because when it is there it is unambiguous and instant. The macOS app bundle
 * comes next because "Shell Command: Install 'code' command in PATH" is a
 * manual step a large fraction of macOS users have never run — treating a
 * missing `code` as "VS Code is not installed" would be wrong for most of them.
 *
 * The Windows entries point at the GUI `.exe` and NOT at the `bin\code` /
 * `bin\code.cmd` shims sitting next to it on PATH, because neither shim can be
 * spawned without a shell — one is a bash script, the other a batch file Node
 * refuses to run directly. `Code.exe` accepts the same `--folder-uri` flag. See
 * the note on WINDOWS_SPAWNABLE_EXTENSIONS in resolve.ts.
 *
 * There is no new-window flag in this table any more. `--new-window` was here,
 * and it did nothing that could be seen: no editor in this family will open a
 * second window on a folder one of its windows already has. See the note in
 * `src/models/editor.ts`.
 */

function vsCodeBundle(bundleId: string): EditorDiscovery {
  return {
    kind: 'macos-bundle',
    bundleId,
    cliRelativePath: 'Contents/Resources/app/bin/code',
  };
}

const TARGETS: Record<KnownEditorId, EditorTarget> = {
  vscode: {
    id: 'vscode',
    displayName: 'VS Code',
    discovery: [
      { kind: 'path-lookup', command: 'code' },
      vsCodeBundle('com.microsoft.VSCode'),
      {
        kind: 'well-known-dir',
        paths: [
          '/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code',
          '/usr/share/code/bin/code',
          '/usr/bin/code',
          '/usr/local/bin/code',
          '/snap/bin/code',
          '/var/lib/flatpak/exports/bin/com.visualstudio.code',
          '%LOCALAPPDATA%\\Programs\\Microsoft VS Code\\Code.exe',
          '%ProgramFiles%\\Microsoft VS Code\\Code.exe',
        ],
      },
    ],
    remoteScheme: 'vscode-remote',
    folderUriFlag: '--folder-uri',
  },

  'vscode-insiders': {
    id: 'vscode-insiders',
    displayName: 'VS Code Insiders',
    discovery: [
      { kind: 'path-lookup', command: 'code-insiders' },
      vsCodeBundle('com.microsoft.VSCodeInsiders'),
      {
        kind: 'well-known-dir',
        paths: [
          '/Applications/Visual Studio Code - Insiders.app/Contents/Resources/app/bin/code-insiders',
          '/usr/bin/code-insiders',
          '/snap/bin/code-insiders',
          '%LOCALAPPDATA%\\Programs\\Microsoft VS Code Insiders\\Code - Insiders.exe',
          '%ProgramFiles%\\Microsoft VS Code Insiders\\Code - Insiders.exe',
        ],
      },
    ],
    remoteScheme: 'vscode-remote',
    folderUriFlag: '--folder-uri',
  },
};

/** Probe order in the UI's editor list. */
export const EDITOR_ORDER: readonly KnownEditorId[] = ['vscode', 'vscode-insiders'];

export const EDITOR_TARGETS: readonly EditorTarget[] = EDITOR_ORDER.map((id) => TARGETS[id]);

export function editorTarget(id: string): EditorTarget | undefined {
  return EDITOR_TARGETS.find((target) => target.id === id);
}
