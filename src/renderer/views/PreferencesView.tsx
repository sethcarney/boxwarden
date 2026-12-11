import type {
  EditorId,
  TerminalCommand,
  TerminalCommandDraft,
  TerminalId,
} from '../../models/index.js';
import type { EditorOption, TerminalOption } from '../../shared/ipc.js';
import { CommandEditor } from '../components/CommandEditor.js';
import { ViewPicker } from '../components/ViewPicker.js';
import type { ButtonStyle, ViewPreferences } from '../view.js';
import { BUTTON_STYLES } from '../view.js';

interface Props {
  readonly view: ViewPreferences;
  readonly onChangeView: (next: ViewPreferences) => void;
  readonly editors: readonly EditorOption[];
  readonly editorId: EditorId;
  readonly onChooseEditor: (id: EditorId) => void;
  readonly terminals: readonly TerminalOption[];
  readonly terminalId: TerminalId | undefined;
  readonly showTerminalPicker: boolean;
  readonly onChooseTerminal: (id: TerminalId) => void;
  readonly globalCommands: readonly TerminalCommand[];
  readonly onChangeGlobalCommands: (commands: readonly TerminalCommandDraft[]) => void;
  /** Whether plain git repositories are listed. Off by default. */
  readonly repositoriesEnabled?: boolean;
  readonly onSetRepositoriesEnabled?: (enabled: boolean) => void;
}

const BUTTON_LABELS: Record<ButtonStyle, { readonly label: string; readonly hint: string }> = {
  words: { label: 'Words', hint: 'Every action spelled out: Open in VS Code, Terminal, Stop.' },
  icons: {
    label: 'Icons',
    hint: 'A mark per action, with the name in its tooltip. Narrower cards, more per row.',
  },
};

/**
 * The things chosen once and then left alone.
 *
 * They were spread across a footer bar, where "which editor" sat beside "how
 * long ago was the scan" as though the two were the same kind of fact. A
 * screen of their own gives each a label and a sentence, and gives the footer
 * back to what changes.
 *
 * Nothing here is new state. Appearance is `useTheme`'s `ViewPreferences`,
 * still in `localStorage`; the editor and the terminal are `useEditors` and
 * `useTerminals`, exactly as the old pickers bound them.
 */
export function PreferencesView({
  view,
  onChangeView,
  editors,
  editorId,
  onChooseEditor,
  terminals,
  terminalId,
  showTerminalPicker,
  onChooseTerminal,
  globalCommands,
  onChangeGlobalCommands,
  repositoriesEnabled = false,
  onSetRepositoriesEnabled,
}: Props) {
  return (
    <div className="prefs">
      <section className="panel" aria-label="Appearance">
        <h2>Appearance</h2>

        <div className="pref">
          <div className="pref-text">
            <span className="pref-name">Theme and layout</span>
            <span className="pref-hint">
              Light, dark, or whatever the system is in, and how the container list is laid out.
            </span>
          </div>
          <ViewPicker view={view} onChange={onChangeView} />
        </div>

        <div className="pref">
          <div className="pref-text">
            <span className="pref-name">Button labels</span>
            <span className="pref-hint">{BUTTON_LABELS[view.buttons].hint}</span>
          </div>
          <div className="segmented" role="group" aria-label="Button labels">
            {BUTTON_STYLES.map((style) => (
              <button
                key={style}
                type="button"
                className={style === view.buttons ? 'segment segment-on' : 'segment'}
                aria-pressed={style === view.buttons}
                title={BUTTON_LABELS[style].hint}
                onClick={() => {
                  onChangeView({ ...view, buttons: style });
                }}
              >
                {BUTTON_LABELS[style].label}
              </button>
            ))}
          </div>
        </div>
      </section>

      <section className="panel" aria-label="Tools">
        <h2>Tools</h2>

        <div className="pref">
          <div className="pref-text">
            <span className="pref-name">Editor</span>
            <span className="pref-hint">
              What Open launches. The Setup screen shows the exact binary each one resolved to.
            </span>
          </div>
          <label className="editor-picker">
            <span className="sr-only">Open in</span>
            <select
              value={editorId}
              onChange={(event) => {
                onChooseEditor(event.target.value);
              }}
            >
              {editors.map((editor) => (
                <option key={editor.id} value={editor.id}>
                  {editor.displayName}
                  {editor.available ? '' : ' (not found)'}
                </option>
              ))}
            </select>
          </label>
        </div>

        {showTerminalPicker && (
          <div className="pref">
            <div className="pref-text">
              <span className="pref-name">Terminal</span>
              <span className="pref-hint">The emulator a container shell opens in.</span>
            </div>
            <label className="editor-picker">
              <span className="sr-only">Terminal</span>
              <select
                value={terminalId ?? ''}
                onChange={(event) => {
                  onChooseTerminal(event.target.value);
                }}
              >
                {terminals.map((terminal) => (
                  <option key={terminal.id} value={terminal.id}>
                    {terminal.displayName}
                    {terminal.available ? '' : ' (not found)'}
                  </option>
                ))}
              </select>
            </label>
          </div>
        )}
      </section>

      {onSetRepositoriesEnabled !== undefined && (
        <section className="panel" aria-label="Repositories">
          <h2>Repositories</h2>

          <div className="pref">
            <div className="pref-text">
              <span className="pref-name">Plain git repositories</span>
              <span className="pref-hint">
                Also list git repositories that have no dev container, on a Repositories screen of
                their own. Opening one, its terminal and its commands all run on this machine, not
                in a container. Off unless you turn it on.
              </span>
            </div>
            <div className="segmented" role="group" aria-label="Plain git repositories">
              <button
                type="button"
                className={repositoriesEnabled ? 'segment' : 'segment segment-on'}
                aria-pressed={!repositoriesEnabled}
                onClick={() => {
                  onSetRepositoriesEnabled(false);
                }}
              >
                Off
              </button>
              <button
                type="button"
                className={repositoriesEnabled ? 'segment segment-on' : 'segment'}
                aria-pressed={repositoriesEnabled}
                onClick={() => {
                  onSetRepositoriesEnabled(true);
                }}
              >
                On
              </button>
            </div>
          </div>
        </section>
      )}

      <section className="panel" aria-label="Commands">
        <h2>Commands</h2>
        <p className="pref-hint command-intro">
          A command is a button that opens a terminal in a container and runs something in it, then
          leaves you in the shell. The ones here are global: every running container gets them,
          marked with a globe. Commands for a single container are added from its card. With plain
          git repositories turned on, each repository gets the global ones too, and there they run
          on this machine.
        </p>
        <CommandEditor scope="global" commands={globalCommands} onChange={onChangeGlobalCommands} />
      </section>
    </div>
  );
}
