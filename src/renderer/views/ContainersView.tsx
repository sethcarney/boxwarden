import { Advisories } from '../components/Advisories.js';
import { DockerUnavailable } from '../components/DockerUnavailable.js';
import type { AppViewModel } from '../viewmodels/index.js';
import { ContainerList } from './ContainerList.js';
import { NoContainers } from './NoContainers.js';

interface Props {
  readonly vm: AppViewModel;
}

/**
 * The main screen: advice, diagnostics, the container list, and the projects
 * that have never been built.
 *
 * Split out of `AppView` when the setup page arrived, so that the root view
 * stayed what it says it is — a header, a scroller, a footer, and one
 * expression choosing which screen goes in the middle. Everything here was
 * already in `AppView`; the only change is that the advisories it renders are
 * the ACTIVE ones, with a Hide button that moves a card to the other screen.
 */
export function ContainersView({ vm }: Props) {
  const { theme, editors, terminals, discovery, activity, git, branches, advisories, now } = vm;

  return (
    <>
      {discovery.loading && <p className="empty">Looking for a container engine…</p>}

      {/*
       * Above the diagnostics and above the list, and shown even when
       * everything is working. Most of these advisories are about containers
       * the user CANNOT see — a WSL distro with no relay into it produces a
       * list that looks complete and is not — so hiding them behind a failure
       * state would hide them exactly when they matter.
       *
       * `active` rather than the whole list, because the user can now put one
       * away. Nothing is lost by that: the header's Setup tab counts what is
       * left and the setup page lists both halves in full.
       */}
      <Advisories advice={advisories.active} onHide={advisories.hide} />

      {discovery.snapshot !== undefined && !discovery.dockerOk && (
        <DockerUnavailable environment={discovery.snapshot.environment} />
      )}

      {discovery.snapshot !== undefined &&
        discovery.dockerOk &&
        discovery.containers.length === 0 && <NoContainers message={discovery.emptyMessage} />}

      <ContainerList
        sections={discovery.sections}
        layout={theme.view.layout}
        buttons={theme.view.buttons}
        editorId={editors.editorId}
        editorName={editors.editorName}
        editorAvailable={editors.editorAvailable}
        terminalName={terminals.terminalName}
        terminalAvailable={terminals.terminalAvailable}
        startupCommandFor={terminals.startupCommandFor}
        quickCommand={terminals.quickCommand}
        now={now}
        isBusy={discovery.isBusy}
        busyVerb={discovery.busyVerb}
        isGroupBusy={discovery.isGroupBusy}
        claudeFor={activity.claudeFor}
        claudeForAll={activity.claudeForAll}
        editorFor={activity.editorFor}
        editorsForAll={activity.editorsForAll}
        gitFor={git.statusFor}
        branchMenuFor={branches.bindingFor}
        buildGate={discovery.buildGate}
        onStart={discovery.start}
        onStop={discovery.stop}
        onKill={discovery.kill}
        onRebuild={discovery.rebuild}
        onRemove={discovery.remove}
        onCloseWindow={discovery.closeWindow}
        onOpen={discovery.open}
        onOpenTerminal={discovery.openTerminal}
        onRunQuickCommand={discovery.runQuickCommand}
        onStartupCommandChange={terminals.setStartupCommand}
        onStartAll={discovery.startAll}
        onStopAll={discovery.stopAll}
      />
    </>
  );
}
