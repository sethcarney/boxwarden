import type { DevContainerProject, ProjectId, ProjectScan } from '../../models/index.js';
import { devcontainerUpCommand, hostPathLabel, relativeTime } from '../format.js';
import type { BuildGate } from '../presenters.js';
import { scanRootHint } from '../presenters.js';
import type { ProjectsViewModel } from '../viewmodels/index.js';
import { useCopyToClipboard } from '../viewmodels/useCopyToClipboard.js';
import { useDisclosure } from '../viewmodels/useDisclosure.js';

/**
 * The projects that are on disk and not in Docker.
 *
 * WHY THIS PANEL EXISTS
 *
 * Every other surface in this app is a view of the Docker daemon, and a dev
 * container only appears there once it has been built at least once. That makes
 * boxwarden useless in the situation it is most obviously wanted for: a machine
 * with fifteen repos cloned and nothing built, where the honest report is "no
 * dev containers found" and the useful one is "here are fifteen you could
 * build".
 *
 * The panel used to stop at OFFERING, and no longer does: Build runs
 * `devcontainer up` for the row it sits on, which is the same trust decision
 * as the editor's own "Reopen in Container" prompt — an explicit click on a
 * named project, not a background action. The copy button stays, because it
 * is still the path for a WSL project, for a machine without the CLI, and
 * for anyone who wants the build output in a terminal they control.
 *
 * A View: it binds to `ProjectsViewModel` and computes nothing. The partition,
 * the summary sentence and the scan state all arrive already derived.
 */

const COLLAPSED_LIMIT = 6;

interface Props {
  readonly projects: ProjectsViewModel;
  readonly editorName: string;
  readonly editorAvailable: boolean;
  /** Whether Build has its tools — decided upstream, the row only repeats it. */
  readonly buildGate: BuildGate;
  readonly now: number;
}

/** Where the panel's own open/closed state is remembered. */
const PANEL_STORAGE_KEY = 'boxwarden.projects.expanded';

export function UnbuiltProjects({ projects, editorName, editorAvailable, buildGate, now }: Props) {
  // TWO disclosures, and they are not the same kind of thing. `list` truncates
  // a long listing and is per-run — "show 12 more" is about one scan. `panel`
  // folds the whole section away and is a standing preference, so it persists;
  // a panel that reopened on every launch is one whose collapse button stops
  // being used.
  const list = useDisclosure();
  const panel = useDisclosure(true, PANEL_STORAGE_KEY);

  // Nothing has been scanned yet and nothing is in flight: stay out of the way
  // rather than rendering an empty frame that explains nothing.
  if (projects.idle) return null;

  const { visible, hidden } = list.reveal(projects.unbuilt, COLLAPSED_LIMIT);

  return (
    <section className="panel projects" aria-label="Dev container projects not built yet">
      <header className="projects-head">
        {/*
          The heading IS the control, rather than a separate chevron beside it:
          the whole bar is the target, which is what makes this usable without
          aiming. `aria-expanded` and the `#projects-body` reference are what
          make it a disclosure to a screen reader rather than a mystery button.
        */}
        <button
          type="button"
          className="disclosure-heading"
          aria-expanded={panel.expanded}
          aria-controls="projects-body"
          onClick={panel.toggle}
        >
          <span className="disclosure-caret" aria-hidden="true">
            {panel.expanded ? '▾' : '▸'}
          </span>
          <h2>Not built yet</h2>
          {/* The count follows the title into the collapsed state, so folding
              the panel away does not also hide the one number that says
              whether it is worth opening. */}
          {!panel.expanded && projects.unbuilt.length > 0 && (
            <span className="tag">{projects.unbuilt.length}</span>
          )}
        </button>
        <button
          type="button"
          className="link"
          disabled={projects.scanning}
          onClick={projects.rescan}
        >
          {projects.scanning ? 'Scanning…' : 'Rescan'}
        </button>
      </header>

      {/*
        Unmounted rather than hidden with CSS, the same call `Advisories` makes:
        a folded panel holding a dozen Open buttons and a Copy button would
        otherwise leave every one of them in the tab order.
      */}
      {!panel.expanded ? null : (
        <div id="projects-body">
          <p className="lede">{projects.summary}</p>

          {projects.truncated && (
            <p className="note">
              The scan stopped early, so this list may be short. Narrow it by adding the folder your
              projects are actually in — a specific root is scanned far faster than a whole home
              directory.
            </p>
          )}

          {visible.length > 0 && (
            <ul className="project-list">
              {visible.map((project) => (
                <ProjectRow
                  key={project.id}
                  project={project}
                  editorName={editorName}
                  editorAvailable={editorAvailable}
                  buildGate={buildGate}
                  buildingId={projects.buildingId}
                  showKind={projects.repositoriesEnabled}
                  onOpen={projects.openProject}
                  onBuild={projects.build}
                />
              ))}
            </ul>
          )}

          {hidden > 0 && (
            <button type="button" className="link" onClick={list.expand}>
              Show {hidden} more
            </button>
          )}

          <ScanRoots
            scan={projects.scan}
            now={now}
            onAddRoot={projects.addRoot}
            onRemoveRoot={projects.removeRoot}
          />
        </div>
      )}
    </section>
  );
}

function ProjectRow({
  project,
  editorName,
  editorAvailable,
  buildGate,
  buildingId,
  showKind,
  onOpen,
  onBuild,
}: {
  readonly project: DevContainerProject;
  readonly editorName: string;
  readonly editorAvailable: boolean;
  readonly buildGate: BuildGate;
  readonly buildingId: ProjectId | undefined;
  /**
   * Say what kind of thing this row is. Only once plain repositories are
   * listed too: with one kind of row in the app, a tag on every one is noise.
   */
  readonly showKind: boolean;
  readonly onOpen: (project: DevContainerProject) => void;
  readonly onBuild: (project: DevContainerProject) => void;
}) {
  const clipboard = useCopyToClipboard();
  const command = devcontainerUpCommand(project);
  // ONE build at a time (see `build` in useProjects): this row is the one
  // building, or some other row is and this one waits its turn.
  const building = buildingId === project.id;
  const buildElsewhere = buildingId !== undefined && !building;
  const buildBlocked =
    buildGate.reason ??
    (buildGate.ready
      ? project.folder.kind === 'wsl'
        ? 'This project lives inside a WSL distro — copy the command and run it in the distro instead.'
        : buildElsewhere
          ? 'Another build is already running. One at a time keeps the daemon responsive.'
          : undefined
      : 'Waiting for the first look at this machine\u2019s tools.');

  return (
    <li className="project">
      <div className="project-title">
        <h3>{project.name}</h3>
        {showKind && (
          <span className="tag tag-devcontainer" title="This folder has a devcontainer.json.">
            Dev container
          </span>
        )}
        {project.variant !== undefined && <span className="tag">{project.variant}</span>}
      </div>

      <p className="project-path" title={hostPathLabel(project.folder)}>
        {hostPathLabel(project.folder)}
        <span className="hint"> · {project.configLabel}</span>
      </p>

      <div className="project-actions">
        <button
          type="button"
          className="primary"
          disabled={!editorAvailable}
          title={
            editorAvailable
              ? `Opens the folder in ${editorName}, which then offers “Reopen in Container”.`
              : `${editorName} was not found on this machine.`
          }
          onClick={() => {
            onOpen(project);
          }}
        >
          Open in {editorName}
        </button>
        <button
          type="button"
          title={
            buildBlocked ??
            `Runs devcontainer up for this folder: pulls the image, runs its lifecycle commands, and starts the container. Takes minutes, and executes what the repo\u2019s devcontainer.json says to.`
          }
          disabled={building || buildBlocked !== undefined}
          onClick={() => {
            onBuild(project);
          }}
        >
          {building ? 'Building…' : 'Build container'}
        </button>
        <button
          type="button"
          className="link"
          title={command}
          onClick={() => {
            clipboard.copy(command);
          }}
        >
          {clipboard.copied ? 'Copied' : 'Copy devcontainer up'}
        </button>
      </div>
    </li>
  );
}

/**
 * Where boxwarden looked, and the controls to change it.
 *
 * Shown even when the scan succeeded. The defaults cover a home directory three
 * levels deep and nothing else, so a user whose code lives on `/mnt/d` or
 * `~/very/deep/nesting` gets an empty list with no indication that the fix is a
 * button away — and "it found nothing, so it must not work" is where that user
 * stops.
 */
function ScanRoots({
  scan,
  now,
  onAddRoot,
  onRemoveRoot,
}: {
  readonly scan: ProjectScan | undefined;
  readonly now: number;
  readonly onAddRoot: () => void;
  readonly onRemoveRoot: (root: string) => void;
}) {
  return (
    <div className="scan-roots">
      <span className="scan-roots-label">Looking in</span>

      <ul>
        {(scan?.roots ?? []).map((root) => (
          <li key={root.path} className={root.failure === undefined ? undefined : 'unresolved'}>
            <code title={root.path}>{root.path}</code>
            <span className="hint"> — {scanRootHint(root.failure, root.found, root.detail)}</span>
            <button
              type="button"
              className="link"
              aria-label={`Stop scanning ${root.path}`}
              onClick={() => {
                onRemoveRoot(root.path);
              }}
            >
              Remove
            </button>
          </li>
        ))}
      </ul>

      <div className="scan-roots-actions">
        <button type="button" onClick={onAddRoot}>
          Add folder…
        </button>
        {scan !== undefined && (
          <span className="hint">
            scanned {relativeTime(scan.scannedAt, now)} in {scan.elapsedMs}ms
          </span>
        )}
      </div>
    </div>
  );
}
