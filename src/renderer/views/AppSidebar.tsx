import type { EngineSelection, EngineSummary } from '../../models/index.js';
import type { SetupBadge } from '../advisories.js';
import { EnginePicker } from '../components/EnginePicker.js';
import type { EngineChip, UpdateSummary } from '../presenters.js';
import type { AppPage } from '../viewmodels/useAdvisories.js';

interface Props {
  readonly page: AppPage;
  readonly onNavigate: (page: AppPage) => void;
  /** How many containers are listed, the Containers entry's count. */
  readonly containerCount: number;
  /** How many projects on disk have no container yet. */
  readonly unbuiltCount: number;
  /**
   * How many plain git repositories were found, or undefined when the user has
   * not turned them on, in which case there is no entry at all.
   */
  readonly repositoryCount?: number | undefined;
  readonly setup: SetupBadge;
  readonly engines: readonly EngineSummary[] | undefined;
  readonly selection: EngineSelection | undefined;
  readonly engine: EngineChip | undefined;
  readonly pickerDisabled: boolean;
  readonly onSelectEngine: (selection: EngineSelection) => void;
  readonly scannedLabel: string | undefined;
  readonly update: UpdateSummary;
  readonly updateBusy: boolean;
  readonly onUpdateAction: () => void;
}

/**
 * The left rail: where you are, what the app is talking to, and how it looks.
 *
 * It replaces a header and a footer that had each grown a row of controls.
 * The split they made was by position, not by meaning, the engine picker sat
 * at the top and the editor picker at the bottom for no reason a user could
 * name. The screens are here; the things set once and left alone (theme,
 * layout, editor, terminal, button style) have a Preferences screen of their
 * own; and what stays in the rail is what is true right now, which engine,
 * when it was last scanned, whether there is an update.
 *
 * Setup is always in the list, whether or not anything is wrong. A page you
 * can only reach when something is broken is no use to somebody working out
 * why an engine they know is running is missing, and it is where every hidden
 * advisory lives.
 *
 * Below 760px it folds into a bar across the top; see `styles.css`. The markup
 * does not change, for the reason the three list layouts share one card.
 */
export function AppSidebar({
  page,
  onNavigate,
  containerCount,
  unbuiltCount,
  repositoryCount,
  setup,
  engines,
  selection,
  engine,
  pickerDisabled,
  onSelectEngine,
  scannedLabel,
  update,
  updateBusy,
  onUpdateAction,
}: Props) {
  return (
    <aside className="app-side">
      <p className="brand">boxwarden</p>

      <nav className="side-nav" aria-label="Screen">
        <button
          type="button"
          className={page === 'containers' ? 'nav-item nav-item-on' : 'nav-item'}
          aria-current={page === 'containers' ? 'page' : undefined}
          onClick={() => {
            onNavigate('containers');
          }}
        >
          Containers
          {containerCount > 0 && <span className="nav-count">{containerCount}</span>}
        </button>
        <button
          type="button"
          className={page === 'projects' ? 'nav-item nav-item-on' : 'nav-item'}
          aria-current={page === 'projects' ? 'page' : undefined}
          title="Folders with a devcontainer.json and no container yet."
          onClick={() => {
            onNavigate('projects');
          }}
        >
          Not built yet
          {unbuiltCount > 0 && <span className="nav-count">{unbuiltCount}</span>}
        </button>
        {repositoryCount !== undefined && (
          <button
            type="button"
            className={page === 'repositories' ? 'nav-item nav-item-on' : 'nav-item'}
            aria-current={page === 'repositories' ? 'page' : undefined}
            title="Git repositories with no dev container. They open and run on this machine."
            onClick={() => {
              onNavigate('repositories');
            }}
          >
            Repositories
            {repositoryCount > 0 && <span className="nav-count">{repositoryCount}</span>}
          </button>
        )}
        <button
          type="button"
          className={page === 'setup' ? 'nav-item nav-item-on' : 'nav-item'}
          aria-current={page === 'setup' ? 'page' : undefined}
          title={setup.title}
          onClick={() => {
            onNavigate('setup');
          }}
        >
          Setup
          {setup.count > 0 && (
            <span className={`nav-count nav-count-${setup.tone}`}>{setup.count}</span>
          )}
        </button>
        <button
          type="button"
          className={page === 'preferences' ? 'nav-item nav-item-on' : 'nav-item'}
          aria-current={page === 'preferences' ? 'page' : undefined}
          onClick={() => {
            onNavigate('preferences');
          }}
        >
          Preferences
        </button>
        <button
          type="button"
          className={page === 'settings' ? 'nav-item nav-item-on' : 'nav-item'}
          aria-current={page === 'settings' ? 'page' : undefined}
          title="Which features are on, the global commands, and updates."
          onClick={() => {
            onNavigate('settings');
          }}
        >
          Settings
        </button>
      </nav>

      <div className="side-settings">
        {engines !== undefined && selection !== undefined && (
          <EnginePicker
            engines={engines}
            selection={selection}
            disabled={pickerDisabled}
            onChange={onSelectEngine}
          />
        )}
      </div>

      <div className="side-status">
        {engine !== undefined && (
          <span className={`chip ${engine.ok ? 'chip-ok' : 'chip-fail'}`} title={engine.title}>
            {engine.label}
          </span>
        )}
        {scannedLabel !== undefined && <span>{scannedLabel}</span>}
        <button
          type="button"
          className="link foot-update"
          title={update.title}
          onClick={onUpdateAction}
          disabled={updateBusy}
        >
          {update.label}
        </button>
      </div>
    </aside>
  );
}
