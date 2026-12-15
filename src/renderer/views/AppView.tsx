import { UpdateBanner } from '../components/UpdateBanner.js';
import { relativeTime } from '../format.js';
import { containerCountLabel } from '../presenters.js';
import type { AppPage, AppViewModel } from '../viewmodels/index.js';
import { AppSidebar } from './AppSidebar.js';
import { BridgeMissing } from './BridgeMissing.js';
import { ContainersView } from './ContainersView.js';
import { NoticeBar } from './NoticeBar.js';
import { PreferencesView } from './PreferencesView.js';
import { ProjectsView } from './ProjectsView.js';
import { RepositoriesView } from './RepositoriesView.js';
import { SettingsView } from './SettingsView.js';
import { SetupView } from './SetupView.js';

/** The heading over each screen. A table, like `ViewPicker`'s labels: nothing here decides. */
const PAGE_TITLES: Record<AppPage, string> = {
  containers: 'Containers',
  projects: 'Not built yet',
  repositories: 'Repositories',
  setup: 'Setup',
  preferences: 'Preferences',
  settings: 'Settings',
};

interface Props {
  readonly vm: AppViewModel;
}

/**
 * The root View: layout and binding, no state and no logic.
 *
 * Everything rendered here is either a value the ViewModel already derived or a
 * callback it exposes. The rule for this file is that nothing computes — if a
 * string needs an `if`, it belongs in `presenters.ts` and reaches this file
 * through a ViewModel field.
 *
 * The header, the notice bar, the update banner and the footer are shared by
 * both screens; the one expression inside the scroller chooses between them.
 * Which screen is showing is a ViewModel field (`advisories.page`), not state
 * kept here.
 */
export function AppView({ vm }: Props) {
  const { notices, theme, editors, terminals, discovery, projects, advisories, update, now } = vm;

  if (!vm.bridgeAvailable) return <BridgeMissing />;

  const scannedLabel =
    discovery.snapshot === undefined
      ? undefined
      : `scanned ${relativeTime(discovery.snapshot.scannedAt, now)}`;

  return (
    <div className="app">
      <AppSidebar
        page={advisories.page}
        onNavigate={advisories.navigate}
        containerCount={discovery.containers.length}
        unbuiltCount={projects.unbuilt.length}
        repositoryCount={projects.repositoriesEnabled ? projects.repositories.length : undefined}
        setup={advisories.badge}
        engines={discovery.snapshot?.engines}
        selection={discovery.snapshot?.selection}
        engine={discovery.engine}
        pickerDisabled={discovery.anyBusy}
        onSelectEngine={discovery.selectEngine}
        scannedLabel={scannedLabel}
        update={update.summary}
        updateBusy={update.busy}
        onUpdateAction={update.act}
      />

      <main className="app-main">
        <header className="page-head">
          <h1>{PAGE_TITLES[advisories.page]}</h1>
          {advisories.page === 'containers' && discovery.containers.length > 0 && (
            <span className="page-sub">{containerCountLabel(discovery.containers.length)}</span>
          )}
          {/* Every reading at once, see `refreshAll`. */}
          <button type="button" className="page-refresh" onClick={vm.refreshAll}>
            Refresh
          </button>
        </header>

        <NoticeBar
          notice={notices.notice}
          fallback={notices.fallback}
          onCopy={notices.copyFallback}
          onDismiss={notices.dismiss}
        />

        {/* The one scrolling region. The rail and the page heading stay put,
            so the navigation and Refresh are reachable however long the list
            is. */}
        <div className="content">
          {/* Above every page, not inside one: a release notice is about the
              app rather than about containers or setup. */}
          {update.panel !== undefined && (
            <UpdateBanner
              panel={update.panel}
              busy={update.busy}
              onDismiss={update.dismiss}
              onDisable={update.disable}
              onInstall={update.install}
            />
          )}

          {advisories.page === 'setup' ? (
            <SetupView
              advisories={advisories}
              editors={editors.editors}
              environment={discovery.snapshot?.environment}
              scannedLabel={scannedLabel}
            />
          ) : advisories.page === 'projects' ? (
            <ProjectsView vm={vm} />
          ) : advisories.page === 'repositories' ? (
            <RepositoriesView vm={vm} />
          ) : advisories.page === 'preferences' ? (
            <PreferencesView
              view={theme.view}
              onChangeView={theme.changeView}
              editors={editors.editors}
              editorId={editors.editorId}
              onChooseEditor={editors.chooseEditor}
              terminals={terminals.terminals}
              terminalId={terminals.terminalId}
              showTerminalPicker={terminals.anyAvailable}
              onChooseTerminal={terminals.chooseTerminal}
            />
          ) : advisories.page === 'settings' ? (
            <SettingsView
              globalCommands={terminals.globalCommands}
              onChangeGlobalCommands={terminals.setGlobalCommands}
              repositoriesEnabled={projects.repositoriesEnabled}
              onSetRepositoriesEnabled={projects.setRepositoriesEnabled}
              updateChecks={update.checksEnabled}
              onSetUpdateChecks={update.setChecks}
              prereleases={update.prereleases}
              onSetPrereleases={update.setPrereleases}
              updateBusy={update.busy}
            />
          ) : (
            <ContainersView vm={vm} />
          )}
        </div>
      </main>
    </div>
  );
}
