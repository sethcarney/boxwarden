import type {
  ClaudeStatus,
  DevContainer,
  EditorAttachment,
  EditorId,
  GitStatus,
  TerminalCommand,
  TerminalCommandDraft,
} from '../../models/index.js';
import { ComposeGroup } from '../components/ComposeGroup.js';
import { ContainerCard } from '../components/ContainerCard.js';
import type { ContainerGroup, ContainerSection } from '../grouping.js';
import type { BranchMenuBinding, BuildGate } from '../presenters.js';
import type { LifecycleVerb } from '../viewmodels/useDiscovery.js';
import type { ButtonStyle, LayoutMode } from '../view.js';

interface Props {
  readonly sections: readonly ContainerSection[];
  readonly layout: LayoutMode;
  readonly buttons: ButtonStyle;
  readonly editorId: EditorId;
  readonly editorName: string;
  readonly editorAvailable: boolean;
  readonly terminalName: string | undefined;
  readonly terminalAvailable: boolean;
  readonly globalCommands: readonly TerminalCommand[];
  readonly containerCommandsFor: (container: DevContainer) => readonly TerminalCommand[];
  readonly now: number;
  readonly isBusy: (id: DevContainer['id']) => boolean;
  readonly busyVerb: (id: DevContainer['id']) => LifecycleVerb | undefined;
  readonly isGroupBusy: (group: ContainerGroup) => boolean;
  /** Claude Code presence, looked up per container. Undefined means "no answer yet". */
  readonly claudeFor: (id: DevContainer['id']) => ClaudeStatus | undefined;
  readonly claudeForAll: (
    containers: readonly DevContainer[],
  ) => readonly (ClaudeStatus | undefined)[];
  /** Editor attachment per container, and per group for "Stop all". */
  readonly editorFor: (id: DevContainer['id']) => EditorAttachment | undefined;
  readonly editorsForAll: (
    containers: readonly DevContainer[],
  ) => readonly (EditorAttachment | undefined)[];
  /** The workspace branch, looked up per container. Undefined means "no answer yet". */
  readonly gitFor: (id: DevContainer['id']) => GitStatus | undefined;
  /**
   * What makes each chip a control: the open flag, the listing and the two
   * callbacks, already bound to that container's id by the ViewModel.
   */
  readonly branchMenuFor: (id: DevContainer['id']) => BranchMenuBinding;
  readonly buildGate: BuildGate;
  readonly onStart: (container: DevContainer) => void;
  readonly onStop: (container: DevContainer) => void;
  readonly onKill: (container: DevContainer) => void;
  readonly onRebuild: (container: DevContainer) => void;
  readonly onRemove: (container: DevContainer) => void;
  readonly onCloseWindow: (container: DevContainer) => void;
  readonly onOpen: (container: DevContainer) => void;
  readonly onOpenTerminal: (container: DevContainer) => void;
  readonly onRunCommand: (container: DevContainer, commandId: string) => void;
  readonly onChangeCommands: (
    container: DevContainer,
    commands: readonly TerminalCommandDraft[],
  ) => void;
  readonly onStartAll: (containers: readonly DevContainer[]) => void;
  readonly onStopAll: (containers: readonly DevContainer[]) => void;
}

/**
 * The grouped card list.
 *
 * The layout is an attribute rather than three sets of components: grid, list
 * and rows are the same cards under different column rules, and forking the
 * markup would mean three places to fix every time a card gains a field.
 */
export function ContainerList({
  sections,
  layout,
  buttons,
  editorId,
  editorName,
  editorAvailable,
  terminalName,
  terminalAvailable,
  globalCommands,
  containerCommandsFor,
  now,
  isBusy,
  busyVerb,
  isGroupBusy,
  claudeFor,
  claudeForAll,
  editorFor,
  editorsForAll,
  gitFor,
  branchMenuFor,
  buildGate,
  onStart,
  onStop,
  onKill,
  onRebuild,
  onRemove,
  onCloseWindow,
  onOpen,
  onOpenTerminal,
  onRunCommand,
  onChangeCommands,
  onStartAll,
  onStopAll,
}: Props) {
  if (sections.length === 0) return null;

  const card = (container: DevContainer) => (
    <ContainerCard
      key={container.id}
      container={container}
      editorId={editorId}
      editorName={editorName}
      editorAvailable={editorAvailable}
      terminalName={terminalName}
      terminalAvailable={terminalAvailable}
      globalCommands={globalCommands}
      containerCommands={containerCommandsFor(container)}
      busy={isBusy(container.id)}
      busyAction={busyVerb(container.id)}
      now={now}
      // Rows mode is one line per container, and "Open in VS Code Insiders"
      // does not fit on it. The full label stays as the button's title.
      dense={layout === 'rows'}
      buttons={buttons}
      claude={claudeFor(container.id)}
      editor={editorFor(container.id)}
      git={gitFor(container.id)}
      branchMenu={branchMenuFor(container.id)}
      buildGate={buildGate}
      onStart={onStart}
      onStop={onStop}
      onKill={onKill}
      onRebuild={onRebuild}
      onRemove={onRemove}
      onCloseWindow={onCloseWindow}
      onOpen={onOpen}
      onOpenTerminal={onOpenTerminal}
      onRunCommand={onRunCommand}
      onChangeCommands={onChangeCommands}
    />
  );

  return (
    <>
      {sections.map((section) => (
        <section key={section.key} className="list-section" aria-label={section.label}>
          <h2 className="section-head">
            {section.label}
            <span className="section-count">{section.count}</span>
          </h2>
          <div className="list" data-layout={layout}>
            {section.groups.map((group) => {
              if (group.kind === 'single') return card(group.container);

              return (
                <ComposeGroup
                  key={group.key}
                  project={group.project}
                  containers={group.containers}
                  busy={isGroupBusy(group)}
                  claude={claudeForAll(group.containers)}
                  editors={editorsForAll(group.containers)}
                  onStartAll={onStartAll}
                  onStopAll={onStopAll}
                >
                  {group.containers.map(card)}
                </ComposeGroup>
              );
            })}
          </div>
        </section>
      ))}
    </>
  );
}
