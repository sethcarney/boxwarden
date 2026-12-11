import type { TerminalCommand, TerminalCommandDraft } from '../../models/index.js';
import { CommandEditor } from '../components/CommandEditor.js';

interface Props {
  readonly globalCommands: readonly TerminalCommand[];
  readonly onChangeGlobalCommands: (commands: readonly TerminalCommandDraft[]) => void;
  /** Whether plain git repositories are listed. Off by default. */
  readonly repositoriesEnabled: boolean;
  readonly onSetRepositoriesEnabled: (enabled: boolean) => void;
  /** Whether the daily release check is on. On by default. */
  readonly updateChecks: boolean;
  readonly onSetUpdateChecks: (enabled: boolean) => void;
  /** Whether prerelease versions count as updates. Off by default. */
  readonly prereleases: boolean;
  readonly onSetPrereleases: (enabled: boolean) => void;
  /** A switch is disabled while the main process is answering the last one. */
  readonly updateBusy: boolean;
}

/** An Off/On pair. Markup only: which side is pressed is a prop. */
function Switch({
  label,
  on,
  disabled = false,
  onChange,
}: {
  readonly label: string;
  readonly on: boolean;
  readonly disabled?: boolean;
  readonly onChange: (enabled: boolean) => void;
}) {
  return (
    <div className="segmented" role="group" aria-label={label}>
      <button
        type="button"
        className={on ? 'segment' : 'segment segment-on'}
        aria-pressed={!on}
        disabled={disabled}
        onClick={() => {
          onChange(false);
        }}
      >
        Off
      </button>
      <button
        type="button"
        className={on ? 'segment segment-on' : 'segment'}
        aria-pressed={on}
        disabled={disabled}
        onClick={() => {
          onChange(true);
        }}
      >
        On
      </button>
    </div>
  );
}

/**
 * What boxwarden does: which features are on, what it runs, how it updates.
 *
 * Split from Preferences, which is how the app looks and which tools it opens.
 * The difference is who reads the value. Everything on this screen is held by
 * the MAIN process in `preferences.json`, because the main process decides
 * from it: what the scan collects, which command a terminal runs, whether
 * GitHub is asked and about what. A theme is read by the renderer alone.
 *
 * It adds no state. Each switch renders the main process's own answer and
 * sends a request to change it, so nothing here is painted optimistically.
 */
export function SettingsView({
  globalCommands,
  onChangeGlobalCommands,
  repositoriesEnabled,
  onSetRepositoriesEnabled,
  updateChecks,
  onSetUpdateChecks,
  prereleases,
  onSetPrereleases,
  updateBusy,
}: Props) {
  return (
    <div className="prefs">
      <section className="panel" aria-label="Repositories">
        <h2>Repositories</h2>

        <div className="pref">
          <div className="pref-text">
            <span className="pref-name">Plain git repositories</span>
            <span className="pref-hint">
              Also list git repositories that have no dev container, on a Repositories screen of
              their own. Opening one, its terminal and its commands all run on this machine, not in
              a container. Off unless you turn it on.
            </span>
          </div>
          <Switch
            label="Plain git repositories"
            on={repositoriesEnabled}
            onChange={onSetRepositoriesEnabled}
          />
        </div>
      </section>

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

      <section className="panel" aria-label="Updates">
        <h2>Updates</h2>

        <div className="pref">
          <div className="pref-text">
            <span className="pref-name">Check for updates</span>
            <span className="pref-hint">
              Asks GitHub once a day whether a newer boxwarden has been published. It is the only
              request this app makes to the internet.
            </span>
          </div>
          <Switch
            label="Check for updates"
            on={updateChecks}
            disabled={updateBusy}
            onChange={onSetUpdateChecks}
          />
        </div>

        <div className="pref">
          <div className="pref-text">
            <span className="pref-name">Prerelease versions</span>
            <span className="pref-hint">
              Also offer release candidates and betas. They come out ahead of a release so that
              problems are found first, which means they are the builds most likely to have them.
              Off unless you turn it on.
            </span>
          </div>
          <Switch
            label="Prerelease versions"
            on={prereleases}
            disabled={updateBusy}
            onChange={onSetPrereleases}
          />
        </div>
      </section>
    </div>
  );
}
