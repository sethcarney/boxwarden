import type {
  ClaudeStatus,
  DevContainer,
  EditorAttachment,
  EditorId,
  GitStatus,
  TerminalCommand,
  TerminalCommandDraft,
} from '../../models/index.js';
import {
  canStart,
  canStop,
  cardClass,
  hostPathLabel,
  statusLabel,
  statusTextClass,
} from '../format.js';
import type { BranchChip, BranchMenuBinding, BuildGate } from '../presenters.js';
import {
  branchChip,
  branchMenu as branchMenuView,
  cardTitle,
  agentBadges,
  closeWindowAction,
  editorAction,
  editorBadge,
  folderMissing,
  killAction,
  removeAction,
  rebuildAction,
  stopWarning,
  openBlockedReason,
  portLabel,
  sshAgentBadge,
  commandButtons,
  terminalBlockedReason,
  visiblePorts,
} from '../presenters.js';
import type { LifecycleVerb } from '../viewmodels/useDiscovery.js';
import type { ButtonStyle } from '../view.js';
import { VscGlobe } from 'react-icons/vsc';
import { ActionLabel } from './ActionLabel.js';
import { BranchMenu } from './BranchMenu.js';
import { AgentGlyph } from './AgentGlyph.js';
import { EditorGlyph } from './EditorGlyph.js';
import { CommandEditor } from './CommandEditor.js';
import { CommandGlyph } from './CommandGlyph.js';
import { StatusDot } from './StatusDot.js';

/** Stable, so a card given no commands does not get a new array every render. */
const NONE: readonly TerminalCommand[] = [];

interface Props {
  readonly container: DevContainer;
  readonly editorId: EditorId;
  readonly editorName: string;
  readonly editorAvailable: boolean;
  /** Undefined when no emulator was found — a different sentence from "Konsole was not found". */
  readonly terminalName: string | undefined;
  readonly terminalAvailable: boolean;
  /** '' when none is set. */
  /** The commands on every container. Optional so a caller with none says nothing. */
  readonly globalCommands?: readonly TerminalCommand[];
  /** This container's own commands. */
  readonly containerCommands?: readonly TerminalCommand[];
  readonly busy: boolean;
  /**
   * Which action is holding the busy claim — see `busyVerb` in `useDiscovery`.
   *
   * What lets Stop say "Stopping…" only when a stop is what is running, and
   * what keeps Force stop clickable while one is: the moment a stop hangs is
   * the moment that button exists for, and it must not be behind the busy
   * state the hang set.
   */
  readonly busyAction?: LifecycleVerb | undefined;
  readonly now: number;
  /**
   * Rows layout: one line per container. Trims the labels that do not fit on
   * one — the image, and the editor's name inside the primary button. Nothing
   * is dropped without a `title` keeping it reachable.
   */
  readonly dense?: boolean;
  /** Words or icons on the action buttons. Words unless told otherwise. */
  readonly buttons?: ButtonStyle;
  /**
   * Whether Claude Code is running in this container.
   *
   * Absent while the first poll is outstanding, and for a container the main
   * process has not been asked about. Absent is NOT `{ kind: 'none' }`: one
   * means "no answer yet", the other means "asked, nothing running", and only
   * the second one makes the Stop button safe.
   *
   * Spelled `?: T | undefined` rather than `?: T` because
   * exactOptionalPropertyTypes is on and the parent passes the result of a
   * lookup — an expression that is legitimately `undefined` rather than a key
   * it can omit.
   */
  readonly claude?: ClaudeStatus | undefined;
  /**
   * Whether an editor is attached to this container.
   *
   * Absent while the first poll is outstanding, and NOT the same as
   * `{ kind: 'none' }` — the same rule as `claude` above, and for the same
   * reason: no badge on this card is how it says stopping costs nothing.
   */
  readonly editor?: EditorAttachment | undefined;
  /**
   * Which branch the workspace folder is on.
   *
   * Absent while the first read is outstanding. Unlike `claude`, absent and
   * `{ kind: 'none' }` render identically — nothing here gates an action, so
   * there is no meaning attached to the chip being missing.
   */
  readonly git?: GitStatus | undefined;
  /**
   * What makes the chip a control rather than a label.
   *
   * Absent means the chip does not open — which is the honest state for a card
   * rendered without the wiring, and the default a test gets when it only cares
   * what branch is printed. Present means the whole mechanism is there: the
   * open flag, the listing, the busy flag and both callbacks. There is no
   * halfway, because a chip with a toggle and no listing is a button that opens
   * an empty box.
   */
  readonly branchMenu?: BranchMenuBinding | undefined;
  /** Whether Build/Rebuild have their tools — decided upstream, never here. */
  readonly buildGate: BuildGate;
  readonly onStart: (container: DevContainer) => void;
  readonly onStop: (container: DevContainer) => void;
  readonly onKill: (container: DevContainer) => void;
  readonly onRebuild: (container: DevContainer) => void;
  readonly onRemove: (container: DevContainer) => void;
  readonly onCloseWindow: (container: DevContainer) => void;
  readonly onOpen: (container: DevContainer) => void;
  readonly onOpenTerminal: (container: DevContainer) => void;
  readonly onRunCommand?: (container: DevContainer, commandId: string) => void;
  /** Absent where the card cannot change its commands, which hides the editor. */
  readonly onChangeCommands?: (
    container: DevContainer,
    commands: readonly TerminalCommandDraft[],
  ) => void;
}

/**
 * A View. Every string it shows comes from `format.ts` or `presenters.ts`, and
 * every action is a callback — there is no decision made in this file.
 *
 * `now` arrives as a prop rather than being read inside. The ViewModel ticks it
 * once a second, so every "Up 3 minutes" on screen advances together off one
 * timer instead of each card owning one.
 */
export function ContainerCard({
  container,
  editorName,
  editorAvailable,
  terminalName,
  terminalAvailable,
  globalCommands = NONE,
  containerCommands = NONE,
  busy,
  busyAction,
  now,
  dense = false,
  buttons = 'words',
  claude,
  editor,
  git,
  branchMenu,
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
}: Props) {
  const unresolved = container.localFolder.kind === 'unresolved';
  const ports = visiblePorts(container);
  const blocked = openBlockedReason(container, editorAvailable, editorName);
  const terminalBlocked = terminalBlockedReason(container, terminalAvailable, terminalName);
  const commands = commandButtons(globalCommands, containerCommands, terminalBlocked);
  const agent = sshAgentBadge(container.sshAgent);
  const badges = agentBadges(claude);
  const attached = editorBadge(editor);
  const branch = branchChip(git);
  const warning = stopWarning([claude], [editor]);
  const action = editorAction(editor, editorName, blocked, dense);
  const kill = killAction(warning, dense);
  const rebuild = rebuildAction(container, buildGate, warning, dense);
  const missing = folderMissing(git);
  const remove = removeAction(container);
  const closeWindow = closeWindowAction(container);
  // A hanging stop is the moment Force stop exists for, so that is the one
  // time it leaves the menu and sits beside the button it overrides.
  const killInline = canStop(container.runtime) && busy && busyAction === 'stop';
  const hasChips =
    branch !== undefined ||
    agent !== undefined ||
    missing !== undefined ||
    attached !== undefined ||
    badges.length > 0;
  // Derived, not state: the popovers below are the browser's own, opened and
  // light-dismissed by `popovertarget` with no hook behind them. A View holds
  // no state, and a menu that needs none is the one that cannot get out of
  // step with the card it belongs to.
  const menuId = `card-menu-${container.id}`;
  const confirmId = `card-remove-${container.id}`;
  const commandsId = `card-commands-${container.id}`;

  return (
    <article
      className={`${cardClass(container.runtime, unresolved)}${missing === undefined ? '' : ' card-missing'}`}
    >
      {/* Name and state, and nothing else. The chips used to share this line
          and the name lost: a branch, an agent badge and two activity badges
          squeezed `platform_devcontainer-app-1` down to `platfo…` on the one
          card where telling containers apart mattered most. */}
      <header className="card-head">
        <div className="card-name">
          <StatusDot runtime={container.runtime} />
          <h2 title={cardTitle(container)}>{cardTitle(container)}</h2>
        </div>
        <span className={statusTextClass(container.runtime)}>
          {statusLabel(container.runtime, now)}
        </span>
      </header>

      {/* Everything that qualifies the name, on a line of its own that wraps.
          Absent altogether when there is nothing to say, so a plain container
          does not carry an empty band. */}
      {hasChips && (
        <div className="card-chips">
          {branch !== undefined && (
            <span className="branch-chip-slot">
              {/*
              A button when the card was given a menu to open, and a plain
              span otherwise. The two are not interchangeable and the split is
              not laziness: a button that opens nothing is a control that lies
              about being one, and `branchMenu` is absent exactly where there
              is nothing to open, a card rendered without the binding.
            */}
              {branchMenu === undefined ? (
                <span
                  className={`branch-chip branch-chip-${branch.tone}`}
                  title={branch.title}
                  aria-label={branch.label}
                >
                  <span className="branch-chip-icon" aria-hidden="true">
                    ⎇
                  </span>
                  {/* Wrapped rather than left as a bare text node:
                    `text-overflow` has nothing to act on inside a flex
                    container, so an unwrapped name is CLIPPED to nothing on a
                    narrow window instead of ellipsised to `clau…`. */}
                  <span className="branch-chip-name">{branch.text}</span>
                  <BranchCounts chip={branch} />
                </span>
              ) : (
                <button
                  type="button"
                  className={`branch-chip branch-chip-${branch.tone} branch-chip-button`}
                  title={`${branch.title}\nClick to switch.`}
                  aria-label={`${branch.label}. Switch branch.`}
                  aria-haspopup="menu"
                  aria-expanded={branchMenu.open}
                  // Not disabled while `busy`: the button is how the menu
                  // CLOSES, and a checkout that takes a moment would otherwise
                  // trap the user in a popover they cannot dismiss by the route
                  // they opened it. The rows inside are the things that go
                  // inert.
                  onClick={branchMenu.onToggle}
                >
                  <span className="branch-chip-icon" aria-hidden="true">
                    ⎇
                  </span>
                  <span className="branch-chip-name">{branch.text}</span>
                  <BranchCounts chip={branch} />
                </button>
              )}

              {branchMenu?.open === true && (
                <BranchMenu
                  view={branchMenuView(branchMenu.listing)}
                  busy={branchMenu.busy}
                  onSwitch={branchMenu.onSwitch}
                  onClose={branchMenu.onToggle}
                />
              )}
            </span>
          )}
          {/* Nothing at all for `absent` — see the note on sshAgentBadge. */}
          {agent !== undefined && (
            <span
              className={`agent-badge${agent.warning ? ' agent-badge-warning' : ''}`}
              title={agent.title}
            >
              {dense ? agent.short : agent.text}
            </span>
          )}
          {missing !== undefined && (
            <span className="chip-missing" title={missing.title}>
              {missing.chip}
            </span>
          )}
          {/* Shortened under `dense` to a bare count, with the full text kept
            in `title`, the same contract as the image row and the primary
            button. The session count, pids and uptimes are all in there. */}
          {attached !== undefined && (
            <span
              className={`badge badge-editor badge-editor-${attached.tone}`}
              title={attached.title}
              aria-label={`${attached.label} attached`}
            >
              {/* Rows layout draws the editors' own marks rather than a name
                it has no width for. The mark is what a user recognises
                without reading, which is the whole job of a one-line row,
                and unlike the generic glyph it replaces, it says WHICH
                editor. `aria-label` above carries the names regardless, so
                nothing is lost to a reader who cannot see the shape. */}
              {dense && attached.editors.length > 0
                ? attached.editors.map((flavour) => <EditorGlyph key={flavour} flavour={flavour} />)
                : dense
                  ? attached.denseLabel
                  : attached.label}
            </span>
          )}
          {badges.map((badge) => (
            <span
              key={badge.agent ?? 'unknown'}
              className={`badge badge-claude badge-claude-${badge.tone} agent-${badge.agent ?? 'unknown'}`}
              title={badge.title}
              aria-label={badge.label}
            >
              {/* The mark in BOTH layouts, unlike the editor badge beside it,
                which only draws one when it has no room for a name. It is the
                fastest way to recognise the badge, which is worth its width
                even where there is room for text.

                The WORD stays wherever it fits, though, and the redundancy
                is deliberate: this badge guards a destructive click, and a
                bare mark means nothing to somebody who has not seen it
                before. Only the rows layout, which has no room for it, falls
                back to the mark plus a count. */}
              <AgentGlyph agent={badge.agent} />
              {dense ? badge.denseLabel : badge.label}
            </span>
          ))}
        </div>
      )}

      <dl className="card-meta">
        <dt className="meta-folder">Folder</dt>
        <dd
          className={`meta-folder${unresolved ? ' unresolved' : ''}${missing === undefined ? '' : ' missing'}`}
          title={hostPathLabel(container.localFolder)}
        >
          {hostPathLabel(container.localFolder)}
          {/* `unresolved` is a const derived from the same check, so TypeScript
              narrows localFolder here — no second guard needed. */}
          {container.localFolder.kind === 'unresolved' && (
            <span className="hint"> — {container.localFolder.reason}</span>
          )}
        </dd>

        {/* Hidden by the stylesheet in rows layout — see `.meta-image`. */}
        <dt className="meta-image">Image</dt>
        <dd className="meta-image" title={container.image}>
          {container.image}
        </dd>

        {ports.length > 0 && (
          <>
            <dt className="meta-ports">Ports</dt>
            <dd className="meta-ports ports">
              {ports.map((port) => {
                const label = portLabel(port);
                return (
                  <span
                    key={`${String(port.containerPort)}/${port.protocol}/${port.hostPort ?? 'none'}`}
                    className={port.hostPort === undefined ? 'port port-unpublished' : 'port'}
                    title={label.title}
                  >
                    {label.text}
                  </span>
                );
              })}
            </dd>
          </>
        )}
      </dl>

      {/* The user's commands, each a terminal that opens already running one.
          A strip of its own rather than more buttons in the action bar: that
          bar never wraps and this one must, since a card can hold a dozen.
          Absent with the folder gone, like Terminal, and absent when there is
          nothing to draw and no way to add anything. */}
      {missing === undefined && (commands.length > 0 || onChangeCommands !== undefined) && (
        <div className="card-commands">
          {onRunCommand !== undefined &&
            commands.map((command) => (
              <button
                key={command.id}
                type="button"
                className={command.global ? 'command command-is-global' : 'command'}
                disabled={busy || terminalBlocked !== undefined}
                title={command.title}
                onClick={() => {
                  onRunCommand(container, command.id);
                }}
              >
                <CommandGlyph icon={command.icon} />
                <span className="command-label">{command.label}</span>
                {/* The mark that says "this one is on every container". It
                    is decoration over the tooltip, which says it in words. */}
                {command.global && (
                  <VscGlobe className="command-scope" size={11} aria-hidden="true" />
                )}
              </button>
            ))}

          {onChangeCommands !== undefined && (
            <>
              <button
                type="button"
                className="command command-edit"
                aria-label={`Commands for ${cardTitle(container)}`}
                title="Add or edit this container's commands"
                popoverTarget={commandsId}
              >
                <span aria-hidden="true">+</span>
                {commands.length === 0 && <span className="command-label">Command</span>}
              </button>

              <div
                id={commandsId}
                className="card-commands-editor"
                popover="auto"
                role="dialog"
                aria-label={`Commands for ${cardTitle(container)}`}
              >
                <h3>Commands for this container</h3>
                <CommandEditor
                  scope="container"
                  commands={containerCommands}
                  onChange={(next) => {
                    onChangeCommands(container, next);
                  }}
                />
                <p className="command-hint">Commands for every container are under Preferences.</p>
              </div>
            </>
          )}
        </div>
      )}

      {missing !== undefined && <p className="card-note">{missing.note}</p>}

      <footer className="card-actions">
        {/* With the folder gone there is nothing to open, so the primary slot
            goes to the one thing left to do about this container. */}
        {missing !== undefined ? (
          <button
            type="button"
            className="danger"
            title={remove.title}
            disabled={busy || remove.disabledReason !== undefined}
            popoverTarget={confirmId}
          >
            <ActionLabel
              icon="remove"
              style={buttons}
              text={busy && busyAction === 'remove' ? 'Removing…' : remove.label}
            />
          </button>
        ) : (
          /* One button. It says Focus once an editor is attached and Open when
             none is, and it does the same thing either way, see
             `editorAction`. */
          <button
            type="button"
            className="primary"
            disabled={busy || blocked !== undefined}
            title={action.title}
            onClick={() => {
              onOpen(container);
            }}
          >
            <ActionLabel icon={action.icon} style={buttons} text={action.label} />
          </button>
        )}

        {missing === undefined && (
          <button
            type="button"
            disabled={busy || terminalBlocked !== undefined}
            title={
              terminalBlocked ??
              `Open a shell in this container${terminalName === undefined ? '' : ` with ${terminalName}`}.`
            }
            onClick={() => {
              onOpenTerminal(container);
            }}
          >
            <ActionLabel icon="terminal" style={buttons} text="Terminal" />
          </button>
        )}

        {canStop(container.runtime) && (
          <button
            type="button"
            className={warning === undefined ? undefined : 'warn'}
            // No tooltip at all when there is nothing to warn about: on this
            // button a title MEANS a warning. Icons are the one exception,
            // because a mark with no name anywhere is a guess.
            title={warning ?? (buttons === 'icons' ? 'Stop' : undefined)}
            disabled={busy}
            onClick={() => {
              onStop(container);
            }}
          >
            {/* "Stopping…" only when a STOP holds the claim — an open or a
                terminal resolving on this card is not a stop, and saying so
                used to be this label's one small lie. */}
            <ActionLabel
              icon="stop"
              style={buttons}
              text={busy && busyAction === 'stop' ? 'Stopping…' : 'Stop'}
            />
          </button>
        )}

        {killInline && (
          <button
            type="button"
            className={warning === undefined ? 'kill' : 'kill warn'}
            title={kill.title}
            onClick={() => {
              onKill(container);
            }}
          >
            <ActionLabel icon="kill" style={buttons} text={kill.label} />
          </button>
        )}

        {canStart(container.runtime) && missing === undefined && (
          <button
            type="button"
            title={buttons === 'icons' ? 'Start' : undefined}
            disabled={busy}
            onClick={() => {
              onStart(container);
            }}
          >
            <ActionLabel
              icon="start"
              style={buttons}
              text={busy && busyAction === 'start' ? 'Starting…' : 'Start'}
            />
          </button>
        )}

        {/* The rare and the destructive, one click further away. Every item
            keeps its own disabled state and its own reason; the menu only
            changes how far the hand has to travel. */}
        <button
          type="button"
          className="more"
          aria-label={`More actions for ${cardTitle(container)}`}
          title="More actions"
          popoverTarget={menuId}
        >
          <span aria-hidden="true">•••</span>
        </button>

        <div id={menuId} className="card-menu" popover="auto" role="menu">
          <button
            type="button"
            role="menuitem"
            className="rebuild"
            title={rebuild.title}
            disabled={busy || rebuild.disabledReason !== undefined}
            popoverTarget={menuId}
            popoverTargetAction="hide"
            onClick={() => {
              onRebuild(container);
            }}
          >
            {busy && busyAction === 'rebuild' ? 'Rebuilding…' : rebuild.label}
          </button>

          <button
            type="button"
            role="menuitem"
            title={closeWindow.title}
            disabled={busy || closeWindow.disabledReason !== undefined}
            popoverTarget={menuId}
            popoverTargetAction="hide"
            onClick={() => {
              onCloseWindow(container);
            }}
          >
            {busy && busyAction === 'close-window' ? 'Closing…' : closeWindow.label}
          </button>

          <hr />

          {canStop(container.runtime) && !killInline && (
            <button
              type="button"
              role="menuitem"
              className={warning === undefined ? 'kill' : 'kill warn'}
              title={kill.title}
              disabled={busy && busyAction !== 'stop'}
              popoverTarget={menuId}
              popoverTargetAction="hide"
              onClick={() => {
                onKill(container);
              }}
            >
              {busy && busyAction === 'kill' ? 'Killing…' : kill.label}
            </button>
          )}

          {/* Opens the confirmation rather than acting. A second `auto`
              popover closes this one on its way up, which is the hand-off a
              menu item ending in an ellipsis promises. */}
          {missing === undefined && (
            <button
              type="button"
              role="menuitem"
              className="danger-item"
              title={remove.title}
              disabled={busy || remove.disabledReason !== undefined}
              popoverTarget={confirmId}
            >
              {remove.label}…
            </button>
          )}
        </div>

        {/* The only confirmation in the app, for the only action that cannot
            be undone from inside it. Dismissed by Escape, by a click outside,
            or by Cancel, and the destructive button is not the one focus
            lands on. */}
        <div id={confirmId} className="card-confirm" popover="auto" role="dialog">
          <p>{remove.confirm}</p>
          <div className="card-confirm-actions">
            <button type="button" popoverTarget={confirmId} popoverTargetAction="hide">
              Cancel
            </button>
            <button
              type="button"
              className="danger"
              popoverTarget={confirmId}
              popoverTargetAction="hide"
              onClick={() => {
                onRemove(container);
              }}
            >
              Remove
            </button>
          </div>
        </div>
      </footer>
    </article>
  );
}

/**
 * The counts that ride on the branch chip: uncommitted changes, and how far
 * this branch has drifted from its upstream.
 *
 * Glyphs rather than words because the chip is 10px and already holds a branch
 * name it is allowed to ellipsise — every character here competes with that.
 * The words are in the chip's `title`, which is where `describeCounts` puts
 * them, so nothing is only ever a symbol.
 *
 * Each one is absent rather than zero when it does not apply. That is the whole
 * discipline of this feature: a chip with no `●` says the tree is clean, a chip
 * with no `↑` says nothing is unpushed, and a chip on a machine with no git
 * says neither — which is why absence had to mean "not asked" everywhere up the
 * chain rather than "none".
 */
function BranchCounts({ chip }: { readonly chip: BranchChip }) {
  if (chip.dirty === undefined && chip.ahead === undefined && chip.behind === undefined) {
    return null;
  }

  return (
    <span className="branch-counts" aria-hidden="true">
      {chip.dirty !== undefined && <span className="branch-count dirty">●{chip.dirty}</span>}
      {chip.ahead !== undefined && <span className="branch-count ahead">↑{chip.ahead}</span>}
      {chip.behind !== undefined && <span className="branch-count behind">↓{chip.behind}</span>}
    </span>
  );
}
