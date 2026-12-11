import { randomUUID } from 'node:crypto';
import { ipcMain, type IpcMainInvokeEvent, type WebContents } from 'electron';
import type {
  BranchListing,
  ContainerCli,
  ContainerId,
  DevContainer,
  DevContainerProject,
  BranchTracking,
  DockerEnvironment,
  EngineSelection,
  GitRepository,
  GitStatus,
  HostPath,
  MaybeHostPath,
  RepositoryId,
  WorkingTree,
  ProjectId,
  ProjectRoot,
  ProjectScan,
  TerminalCommands,
  UpdateStatus,
} from '../models/index.js';
import {
  adviseEnvironment,
  closeWindowRefusal,
  containerSettingsKey,
  containersMissingAgentSocket,
  enginesFrom,
  NO_COMMANDS,
  findCommand,
  hostPlatform,
  parseCommandList,
  withContainerCommands,
  parseEngineSelection,
  planWindowClose,
  readableHostFolder,
} from '../models/index.js';
import { IPC } from '../shared/ipc.js';
import type {
  ActionResult,
  ContainerActivity,
  ContainerActivityMap,
  DiscoverySnapshot,
  EditorOption,
  GitStatusMap,
  OpenInEditorResult,
  OpenTerminalResult,
  CommandsResult,
  ProjectRootsResult,
  TerminalOption,
} from '../shared/ipc.js';
import type { DockerBackend } from './docker/backend.js';
import { EDITOR_TARGETS, editorTarget } from './editor/targets.js';
import { resolveEditor } from './editor/resolve.js';
import { launchEditor } from './editor/launch.js';
import type { EditorWindowsContext } from './editor/window.js';
import { devContainerUri, folderUri } from './editor/uri.js';
import { scanForProjects } from './projects/scan.js';
import { devcontainerUpInvocation, parseUpOutcome } from './devcontainer/command.js';
import { probeDevcontainerCli } from './devcontainer/resolve.js';
import { runDevcontainerUp } from './devcontainer/run.js';
import { probeSshAgent } from './ssh-agent.js';
import {
  containerExecArgv,
  containerShellScript,
  posixQuote,
  terminalLaunch,
} from './terminal/command.js';
import { hostShellArgv } from './terminal/host-command.js';
import { launchTerminal } from './terminal/launch.js';
import { resolveContainerCli, resolveTerminal } from './terminal/resolve.js';
import { terminalsFor, terminalTarget } from './terminal/targets.js';
import type { UpdatesContext } from './update/check.js';
import type { UpdateInstaller } from './update/install.js';

/**
 * Registering the handlers needs the backend and a way to recognise our own
 * renderer, both of which are decided in index.ts. Passing them in keeps this
 * module free of Electron app lifecycle concerns and testable in principle.
 */
export interface IpcContext {
  readonly backend: DockerBackend;
  /**
   * Item 17 of Electron's security checklist: validate the sender of every IPC
   * message. `ipcMain.handle` will answer ANY frame in the app, including one
   * that a compromised or hijacked renderer navigated to. Checking identity in
   * one place here means a future second window cannot silently acquire the
   * ability to start containers.
   *
   * See https://www.electronjs.org/docs/latest/tutorial/security
   */
  isTrustedSender(contents: WebContents): boolean;

  /**
   * Persist the engine choice. Optional so tests and the fake backend can skip
   * it; a run without it simply forgets the selection on quit.
   */
  onSelectionChanged?(selection: EngineSelection): void;

  /** Everything the project scan needs from outside this module. */
  readonly projects: ProjectsContext;

  /** Where the commands are read from and written to. */
  readonly terminals: TerminalsContext;

  /** How a workspace folder's checkout is read. A seam so the fixtures can fake it. */
  readonly git: GitContext;

  /** How the host's editor windows are listed and closed. A seam so the fixtures can fake it. */
  readonly editorWindows: EditorWindowsContext;

  /**
   * The daily release check.
   *
   * Reached through the same kind of seam as the folder picker: this module
   * knows nothing about `net.fetch`, `app.getVersion()` or where preferences
   * live, and the checker knows nothing about IPC.
   */
  readonly updates: UpdatesContext;

  /**
   * In-app install, where the install kind allows it.
   *
   * Absent on a Mac, a deb and a development build. Absent is the whole
   * answer there: the two install verbs then change nothing, and no status
   * carries an `install` field for the banner to draw a button from.
   */
  readonly installer?: UpdateInstaller;
}

/**
 * The commands, reached through a seam for the same reason the project
 * roots are: this module knows nothing about where preferences live on disk,
 * and index.ts owns that along with the window and the trusted sender.
 */
export interface TerminalsContext {
  /** The stored commands: the global list, and each container's own. */
  commands(): TerminalCommands;
  setCommands(commands: TerminalCommands): void;
}

/** What `workingTree` answers with — the two counts the chip can show. */
export interface GitWorkingTree {
  readonly tree: WorkingTree;
  readonly tracking?: BranchTracking;
}

/**
 * Reading a checkout, behind a seam for the same reason the folder picker is:
 * so that the fixture run can answer without touching the disk, and so this
 * module holds no filesystem code of its own.
 */
export interface GitContext {
  /** `process.platform`. Passed in for the same reason `ProjectsContext` takes it. */
  readonly platform: string;
  /**
   * Never rejects; every failure is a `GitStatus` arm.
   *
   * A STRING, unlike the two below, and the difference is the point. This only
   * opens files, so it wants the spelling the host OS can open — which for a
   * WSL workspace is the `\\wsl.localhost\…` UNC form `readableHostFolder`
   * produces.
   */
  status(folder: string): Promise<GitStatus>;
  /**
   * Never rejects; every failure is the `unavailable` arm of `BranchListing`.
   *
   * A `HostPath` and not a string, because this SPAWNS git and the two
   * questions have different answers: a WSL workspace is opened through a UNC
   * path and reasoned about through the distro plus a Linux path. Flattening it
   * to a string here is exactly the bug `gitInvocation` exists to prevent —
   * Windows git against a `\\wsl.localhost\…` path refuses on ownership.
   */
  branches(folder: HostPath): Promise<BranchListing>;
  /**
   * The dirty count and the divergence for one workspace, or undefined.
   *
   * Never rejects, and silent about WHY it could not answer: this decorates a
   * chip that must keep working on a machine with no git installed, so a
   * missing count has to read as an ordinary absence rather than a fault. The
   * branch MENU is where a git failure gets explained, because that is where
   * the user asked for something git had to do.
   *
   * `key` is the same folder string the branch read is deduplicated by, and it
   * is what the implementation caches against — this is the expensive half of
   * the poll and it is deliberately allowed to be stale.
   */
  workingTree(folder: HostPath, key: string): Promise<GitWorkingTree | undefined>;
  /**
   * Check a branch out. Never rejects — a refusal is `{ ok: false, message }`,
   * and the refusal is decided behind this seam rather than in front of it, so
   * the fixture run enforces the same rules the real one does.
   */
  switchBranch(folder: HostPath, branch: string): Promise<ActionResult>;
}

/**
 * The seams the unbuilt-project verbs reach the world through.
 *
 * `chooseFolder` is a function rather than a call to `dialog.showOpenDialog`
 * inline for one reason worth stating: the folder picker must be parented to
 * the app's own window, and this module deliberately knows nothing about
 * windows — index.ts owns that, the same way it owns `isTrustedSender`.
 */
export interface ProjectsContext {
  /** `process.platform`. Passed in, never read, so the path flavour is decided in one place. */
  readonly platform: string;
  /** The roots to walk, already resolved from preferences and platform defaults. */
  roots(): readonly ProjectRoot[];
  /** Persist a new root list. */
  setRoots(roots: readonly string[]): void;
  /** Whether the walk also collects git checkouts with no dev container. Off by default. */
  repositoriesEnabled(): boolean;
  setRepositoriesEnabled(enabled: boolean): void;
  /** Ask the user for a folder. Resolves undefined when they cancel. */
  chooseFolder(): Promise<string | undefined>;
}

export function registerIpcHandlers(context: IpcContext): void {
  /**
   * The last discovery, keyed by id.
   *
   * `openInEditor` needs the container's label and workspace folder, and the
   * renderer holds a copy already. It still sends only the id: accepting a
   * whole DevContainer from the renderer would mean acting on a host path the
   * renderer supplied, which is precisely the kind of trust inversion the
   * sender check above exists to prevent. The main process looks up its own
   * copy instead.
   */
  const known = new Map<ContainerId, DevContainer>();

  /**
   * The last project scan, keyed by id — the filesystem's counterpart to
   * `known`, and kept for exactly the same reason. `openProject` spawns an
   * editor at a folder on disk; that folder has to be one boxwarden found
   * itself, not a path that arrived over IPC.
   */
  const knownProjects = new Map<ProjectId, DevContainerProject>();

  /**
   * The plain repositories from that same scan. A folder in here is one this
   * process walked to itself, which is the only kind `openRepositoryTerminal`
   * will open a shell in.
   */
  const knownRepositories = new Map<RepositoryId, GitRepository>();

  /** Wraps a handler with the sender check and turns throws into typed failures. */
  function handle<T>(
    channel: string,
    fn: (...args: unknown[]) => Promise<T>,
    onError: (message: string) => T,
  ): void {
    ipcMain.handle(channel, async (event: IpcMainInvokeEvent, ...args: unknown[]): Promise<T> => {
      if (!context.isTrustedSender(event.sender)) {
        return onError('Rejected an IPC message from an unrecognised frame.');
      }
      try {
        return await fn(...args);
      } catch (error) {
        return onError(error instanceof Error ? error.message : String(error));
      }
    });
  }

  /**
   * Everything derived from an environment, in one place.
   *
   * A helper rather than three inline copies because `discover` has three
   * return paths — untrusted sender, unreachable engine, listing failed — and
   * an advisory or an engine list missing from one of them would show up as a
   * panel that flickers away on the exact scan where it mattered most.
   */
  async function snapshotOf(
    scannedAt: Date,
    environment: DockerEnvironment,
    containers: readonly DevContainer[],
  ): Promise<DiscoverySnapshot> {
    const selection = context.backend.selection();
    return {
      scannedAt,
      environment,
      containers,
      engines: enginesFrom(environment),
      selection,
      advice: adviseEnvironment({
        platform: hostPlatform(process.platform),
        environment,
        selection,
        sshAgent: {
          // Cached for 30s inside the probe — see the note there. Awaited
          // rather than read from a background refresh so the advisory is
          // right on the FIRST scan; an advisory that appears one poll late is
          // an advisory the user has already scrolled past.
          host: await probeSshAgent(),
          // Names, not containers: the advisory only ever prints them, and a
          // pure function that could reach into a DevContainer is a pure
          // function that could start printing host paths.
          unmountedIn: containersMissingAgentSocket(containers).map((container) => container.name),
        },
      }),
    };
  }

  ipcMain.handle(IPC.discover, async (event): Promise<DiscoverySnapshot> => {
    const scannedAt = new Date();
    if (!context.isTrustedSender(event.sender)) {
      return await snapshotOf(scannedAt, await context.backend.probe(), []);
    }

    const environment = await context.backend.probe();
    if (!environment.api.ok) {
      known.clear();
      return await snapshotOf(scannedAt, environment, []);
    }

    try {
      const containers = await context.backend.listDevContainers();
      known.clear();
      for (const container of containers) known.set(container.id, container);
      return await snapshotOf(scannedAt, environment, containers);
    } catch (error) {
      // Reached the daemon, then failed to list. Surface it as an endpoint
      // failure rather than an empty list, which would read as "no dev
      // containers" and send the user looking in the wrong place.
      return await snapshotOf(
        scannedAt,
        {
          ...environment,
          api: {
            ok: false,
            endpoint: environment.api.endpoint,
            failure: {
              code: 'unknown',
              detail: error instanceof Error ? error.message : String(error),
            },
          },
        },
        [],
      );
    }
  });

  handle<ActionResult>(
    IPC.selectEngine,
    (raw) => {
      // Parsed, never trusted. This value arrives from the renderer and is
      // matched against endpoint identities in the backend; `parseEngineSelection`
      // reduces anything unrecognised to "all engines" rather than letting an
      // arbitrary string through to be compared.
      const selection = parseEngineSelection(raw);
      context.backend.select(selection);
      context.onSelectionChanged?.(selection);
      // The container-to-engine map was just dropped, so the ids the renderer
      // holds are stale until it refreshes. It does that immediately.
      known.clear();
      return Promise.resolve({ ok: true });
    },
    (message) => ({ ok: false, message }),
  );

  handle<ActionResult>(
    IPC.start,
    async (id) => {
      await context.backend.start(id as ContainerId);
      return { ok: true };
    },
    (message) => ({ ok: false, message }),
  );

  handle<ActionResult>(
    IPC.stop,
    async (id) => {
      await context.backend.stop(id as ContainerId);
      return { ok: true };
    },
    (message) => ({ ok: false, message }),
  );

  handle<ActionResult>(
    IPC.kill,
    async (id) => {
      await context.backend.kill(id as ContainerId);
      return { ok: true };
    },
    (message) => ({ ok: false, message }),
  );

  handle<ActionResult>(
    IPC.remove,
    async (rawId) => {
      const container = known.get(rawId as ContainerId);
      if (container === undefined) {
        return {
          ok: false,
          message: 'That container is no longer in the last scan. Refresh and try again.',
        };
      }
      // Refused here rather than left to the engine's own error: this is the
      // one destructive verb, and "stop it first" is a clearer sentence than
      // whatever the daemon words it as. There is no force flag to reach for.
      if (container.runtime.state === 'running' || container.runtime.state === 'paused') {
        return {
          ok: false,
          message: `${container.name} is still running. Stop it first, then remove it.`,
        };
      }
      await context.backend.remove(container.id);
      known.delete(container.id);
      return { ok: true };
    },
    (message) => ({ ok: false, message }),
  );

  handle<ActionResult>(
    IPC.closeEditorWindow,
    async (rawId) => {
      const container = known.get(rawId as ContainerId);
      if (container === undefined) {
        return {
          ok: false,
          message: 'That container is no longer in the last scan. Refresh and try again.',
        };
      }
      if (container.workspaceFolder === undefined) {
        return {
          ok: false,
          message:
            'This container does not say which folder it opens, so there is no window title to look for.',
        };
      }

      const listed = await context.editorWindows.list();
      if (!listed.ok) return { ok: false, message: listed.message };

      const plan = planWindowClose(listed.windows, container.workspaceFolder);
      if (plan.kind !== 'close') {
        return { ok: false, message: closeWindowRefusal(plan, container.name) };
      }
      return await context.editorWindows.close(plan.window);
    },
    (message) => ({ ok: false, message }),
  );

  handle<readonly EditorOption[]>(
    IPC.listEditors,
    async () => {
      const resolved = await Promise.all(EDITOR_TARGETS.map((target) => resolveEditor(target)));
      return resolved.map((entry) => ({
        id: entry.target.id,
        displayName: entry.target.displayName,
        available: entry.ok,
        // The resolver already knows both of these and used to drop them on the
        // floor here. Carrying them is what lets the setup page say WHICH
        // `code` it found, see the note on EditorOption.
        ...(entry.ok ? { binaryPath: entry.binaryPath, via: entry.via } : {}),
      }));
    },
    () => [],
  );

  handle<OpenInEditorResult>(
    IPC.openInEditor,
    async (rawId, rawEditorId) => {
      const container = known.get(rawId as ContainerId);
      if (container === undefined) {
        return {
          ok: false,
          code: 'launch-failed',
          message: 'That container is no longer in the last scan. Refresh and try again.',
        };
      }

      if (container.workspaceFolder === undefined) {
        return {
          ok: false,
          code: 'no-workspace-folder',
          message:
            'This container does not say which folder to open. It was probably not created by the Dev Containers extension.',
        };
      }

      const target = editorTarget(String(rawEditorId));
      if (target === undefined) {
        return {
          ok: false,
          code: 'editor-not-found',
          message: `Unknown editor: ${String(rawEditorId)}`,
        };
      }

      // The RAW label, not the parsed path, see src/main/editor/uri.ts.
      const uri = devContainerUri(container.labels.localFolderRaw, container.workspaceFolder);

      if (uri === undefined) {
        return {
          ok: false,
          code: 'unresolved-host-path',
          message:
            'The devcontainer.local_folder label is empty, so there is no folder to reattach to.',
        };
      }

      const resolved = await resolveEditor(target);
      if (!resolved.ok) {
        return {
          ok: false,
          code: 'editor-not-found',
          message: `Could not find ${target.displayName} on this machine.`,
          uri,
        };
      }

      try {
        await launchEditor(resolved.binaryPath, target, uri);
        return { ok: true, editorId: target.id, uri };
      } catch (error) {
        return {
          ok: false,
          code: 'launch-failed',
          message: error instanceof Error ? error.message : String(error),
          uri,
        };
      }
    },
    (message) => ({ ok: false, code: 'launch-failed', message }),
  );

  // ---- Unbuilt projects ----

  handle<ProjectScan>(
    IPC.scanProjects,
    async () => {
      const scan = await scanForProjects({
        roots: context.projects.roots(),
        platform: context.projects.platform,
        includeRepositories: context.projects.repositoriesEnabled(),
      });
      knownProjects.clear();
      for (const project of scan.projects) knownProjects.set(project.id, project);
      knownRepositories.clear();
      for (const repository of scan.repositories) knownRepositories.set(repository.id, repository);
      return scan;
    },
    // A failed scan reports its roots as unreadable rather than throwing, so
    // reaching here means something unexpected. An empty scan still has to be a
    // well-formed one: the renderer renders `roots` and `truncated`
    // unconditionally, and a half-built object would break the panel that is
    // supposed to explain the failure.
    () => ({
      scannedAt: new Date(),
      roots: [],
      projects: [],
      repositories: [],
      repositoriesEnabled: context.projects.repositoriesEnabled(),
      truncated: false,
      elapsedMs: 0,
    }),
  );

  handle<OpenInEditorResult>(
    IPC.openProject,
    async (rawId, rawEditorId) => {
      // A project or a plain repository: either way a folder from this
      // process's own last scan. The id spaces cannot collide, one is a path
      // to a file and the other to a folder.
      const project =
        knownProjects.get(rawId as ProjectId) ?? knownRepositories.get(rawId as RepositoryId);
      if (project === undefined) {
        return {
          ok: false,
          code: 'launch-failed',
          message: 'That folder is no longer in the last scan. Rescan and try again.',
        };
      }

      // Unlike a built container there is no label to round-trip, so this is
      // built from the parsed path — see `folderUri` for why that is sound here
      // and emphatically not in `devContainerUri`.
      const uri = folderUri(project.folder);

      const target = editorTarget(String(rawEditorId));
      if (target === undefined) {
        return {
          ok: false,
          code: 'editor-not-found',
          message: `Unknown editor: ${String(rawEditorId)}`,
          uri,
        };
      }

      const resolved = await resolveEditor(target);
      if (!resolved.ok) {
        return {
          ok: false,
          code: 'editor-not-found',
          message: `Could not find ${target.displayName} on this machine.`,
          uri,
        };
      }

      try {
        // No mode here, and no argument for one. An unbuilt project has no
        // container and therefore no attached window to focus or duplicate —
        // the whole point of this verb is that the folder is opened LOCALLY so
        // the editor can offer "Reopen in Container".
        await launchEditor(resolved.binaryPath, target, uri);
        return { ok: true, editorId: target.id, uri };
      } catch (error) {
        return {
          ok: false,
          code: 'launch-failed',
          message: error instanceof Error ? error.message : String(error),
          uri,
        };
      }
    },
    (message) => ({ ok: false, code: 'launch-failed', message }),
  );

  /**
   * One `devcontainer up`, from probe to outcome. Shared by Build and Rebuild
   * because they are one CLI call with one flag between them, and every step
   * that can fail should fail in the same words for both.
   *
   * `workspaceFolderRaw` and `configPath` only ever arrive from `known` or
   * `knownProjects` — the main process's own copies. That matters more here
   * than anywhere else in this file: this is the one handler family that goes
   * on to EXECUTE code out of the folder it is pointed at (`postCreateCommand`
   * and friends), so a renderer-supplied path would not just open the wrong
   * thing, it would run it.
   */
  async function runUp(options: {
    readonly workspaceFolderRaw: string;
    readonly flavour: 'posix' | 'windows' | 'wsl';
    readonly configPath?: string;
    readonly removeExistingContainer?: boolean;
  }): Promise<ActionResult> {
    const cli = await probeDevcontainerCli();
    if (!cli.ok) {
      return {
        ok: false,
        message:
          'The devcontainer CLI was not found on this machine. Install it with: npm install -g @devcontainers/cli',
      };
    }

    const invocation = devcontainerUpInvocation({
      binaryPath: cli.binaryPath,
      workspaceFolderRaw: options.workspaceFolderRaw,
      flavour: options.flavour,
      ...(options.configPath === undefined ? {} : { configPath: options.configPath }),
      ...(options.removeExistingContainer === undefined
        ? {}
        : { removeExistingContainer: options.removeExistingContainer }),
    });
    if (!invocation.ok) return { ok: false, message: invocation.reason };

    const run = await runDevcontainerUp(invocation.command, invocation.args);
    if (run.timedOut) {
      return {
        ok: false,
        message:
          'The build did not finish within fifteen minutes and was abandoned. The container engine may still be pulling — check it directly.',
      };
    }

    const outcome = parseUpOutcome(run.stdout);
    if (outcome.kind === 'success') return { ok: true };
    if (outcome.kind === 'error') return { ok: false, message: outcome.message };

    // The CLI died before it could report — argument parsing, a config it
    // could not read. Its stderr tail is the only message there is.
    const stderrTail = run.stderr.trim().split(/\r?\n/).slice(-4).join('\n');
    return {
      ok: false,
      message:
        stderrTail === ''
          ? `devcontainer up exited with code ${String(run.exitCode ?? 'unknown')} without reporting an outcome.`
          : stderrTail,
    };
  }

  handle<ActionResult>(
    IPC.buildProject,
    async (rawId) => {
      const project = knownProjects.get(rawId as ProjectId);
      if (project === undefined) {
        return {
          ok: false,
          message: 'That project is no longer in the last scan. Rescan and try again.',
        };
      }
      return runUp({
        workspaceFolderRaw: project.folder.path,
        flavour: project.folder.kind,
        configPath: project.configPath,
      });
    },
    (message) => ({ ok: false, message }),
  );

  handle<ActionResult>(
    IPC.rebuild,
    async (rawId) => {
      const container = known.get(rawId as ContainerId);
      if (container === undefined) {
        return {
          ok: false,
          message: 'That container is no longer in the last scan. Refresh and try again.',
        };
      }
      if (container.localFolder.kind === 'unresolved') {
        return {
          ok: false,
          message:
            'This container\u2019s devcontainer.local_folder label could not be parsed, so there is no workspace folder to rebuild from.',
        };
      }

      // The RAW label, not the parsed path — the CLI finds the container it is
      // replacing by matching this label, exact-match first, and a spelling we
      // cleaned up is a container it cannot find. See devcontainerUpInvocation.
      const configPath = container.labels.configFileRaw;
      return runUp({
        workspaceFolderRaw: container.labels.localFolderRaw,
        flavour: container.localFolder.kind,
        ...(configPath === undefined || configPath.trim() === '' ? {} : { configPath }),
        removeExistingContainer: true,
      });
    },
    (message) => ({ ok: false, message }),
  );

  handle<ProjectRootsResult>(
    IPC.addProjectRoot,
    async () => {
      const chosen = await context.projects.chooseFolder();
      if (chosen === undefined) return { ok: true, cancelled: true };
      // `roots()` is already the materialised list — defaults included — so
      // appending to it is what stops a first customisation from silently
      // replacing the defaults and losing the user every project they had.
      // The chosen path comes from the OS picker, not from the renderer.
      context.projects.setRoots([
        ...new Set([...context.projects.roots().map((root) => root.path), chosen]),
      ]);
      return { ok: true, cancelled: false };
    },
    (message) => ({ ok: false, message }),
  );

  // ---- Terminals ----

  handle<readonly TerminalOption[]>(
    IPC.listTerminals,
    async () => {
      // Platform-filtered BEFORE probing: an mdfind per Linux terminal on a Mac
      // would be a dozen processes spawned to learn nothing.
      const targets = terminalsFor(hostPlatform(process.platform));
      const resolved = await Promise.all(targets.map((target) => resolveTerminal(target)));
      return resolved.map((entry) => ({
        id: entry.target.id,
        displayName: entry.target.displayName,
        available: entry.ok,
      }));
    },
    () => [],
  );

  handle<OpenTerminalResult>(
    IPC.openTerminal,
    async (rawId, rawTerminalId, rawCommandId) => {
      const container = known.get(rawId as ContainerId);
      if (container === undefined) {
        return {
          ok: false,
          code: 'launch-failed',
          message: 'That container is no longer in the last scan. Refresh and try again.',
        };
      }

      // `docker exec` needs a live process namespace to enter. A paused
      // container has one but it is frozen, so the exec would hang rather than
      // fail — worse than refusing.
      if (container.runtime.state !== 'running') {
        return {
          ok: false,
          code: 'not-running',
          message: `${container.name} is not running, so there is no shell to open. Start it first.`,
        };
      }

      const endpoint = context.backend.endpointFor(container.id);
      const transport = endpoint?.transport;

      // A socket inside a WSL distro is reached by running the CLI in there, so
      // what matters is which CLI that distro has — not what is on the Windows
      // PATH, which may well be nothing. `origin.runtime` is the probe's own
      // record of which engine answered on that socket.
      const cli: ContainerCli | undefined =
        transport?.transport === 'wsl'
          ? {
              kind:
                endpoint?.origin.kind === 'wsl' && endpoint.origin.runtime === 'podman'
                  ? 'podman'
                  : 'docker',
              binaryPath: '',
            }
          : await resolveContainerCli();

      if (cli === undefined) {
        return {
          ok: false,
          code: 'container-cli-not-found',
          message:
            'Neither docker nor podman is on PATH. Opening a terminal shells out to the CLI, which is a separate install from the daemon boxwarden talks to.',
        };
      }

      // An ID, resolved against the main process's own lists: this container's
      // and then the global one. One that is in neither is refused rather than
      // quietly opening a plain shell, which would look like the command ran
      // and did nothing. It happens honestly, when a command is deleted while
      // its button is still on screen.
      const settingsKey = containerSettingsKey(container);
      const requested =
        rawCommandId === undefined || rawCommandId === null
          ? undefined
          : findCommand(context.terminals.commands(), settingsKey, rawCommandId);
      if (rawCommandId !== undefined && rawCommandId !== null && requested === undefined) {
        return {
          ok: false,
          code: 'launch-failed',
          message: 'That command no longer exists. Refresh and try again.',
        };
      }

      const script = containerShellScript({
        // exactOptionalPropertyTypes: an absent value is an absent key.
        ...(container.workspaceFolder === undefined
          ? {}
          : { workspaceFolder: container.workspaceFolder }),
        ...(requested === undefined ? {} : { command: requested.command }),
      });
      const exec = containerExecArgv({
        cli,
        containerId: container.id,
        ...(transport === undefined ? {} : { transport }),
        // The main process's own copy again, like the command and the
        // workspace folder: the renderer never says who to become.
        ...(container.remoteUser === undefined ? {} : { user: container.remoteUser }),
        script,
      });
      // Shown to the user on failure, so they can run it themselves. Quoted
      // because that is the form they would paste into a shell.
      const command = posixQuote(exec);

      const target = terminalTarget(String(rawTerminalId));
      if (target === undefined) {
        return {
          ok: false,
          code: 'terminal-not-found',
          message: `Unknown terminal: ${String(rawTerminalId)}`,
          command,
        };
      }

      const resolved = await resolveTerminal(target);
      if (!resolved.ok) {
        return {
          ok: false,
          code: 'terminal-not-found',
          message: `Could not find ${target.displayName} on this machine.`,
          command,
        };
      }

      try {
        await launchTerminal(terminalLaunch(target, resolved.binaryPath, exec));
        return { ok: true, terminalId: target.id, command };
      } catch (error) {
        return {
          ok: false,
          code: 'launch-failed',
          message: error instanceof Error ? error.message : String(error),
          command,
        };
      }
    },
    (message) => ({ ok: false, code: 'launch-failed', message }),
  );

  handle<ActionResult>(
    IPC.setRepositoryScanning,
    (enabled) => {
      // `=== true`: anything else turns it off, never on.
      context.projects.setRepositoriesEnabled(enabled === true);
      // The ids the renderer holds describe the old setting until it rescans,
      // which it does immediately.
      if (enabled !== true) knownRepositories.clear();
      return Promise.resolve({ ok: true });
    },
    (message) => ({ ok: false, message }),
  );

  handle<OpenTerminalResult>(
    IPC.openRepositoryTerminal,
    async (rawId, rawTerminalId, rawCommandId) => {
      const repository = knownRepositories.get(rawId as RepositoryId);
      if (repository === undefined) {
        return {
          ok: false,
          code: 'launch-failed',
          message: 'That repository is no longer in the last scan. Rescan and try again.',
        };
      }

      // GLOBAL commands only, by id. The empty key matches no container's
      // list, so an id from one finds nothing here. This command runs on the
      // host, which is why an unknown id is refused rather than opening a
      // plain shell that looks as though the command ran.
      const requested =
        rawCommandId === undefined || rawCommandId === null
          ? undefined
          : findCommand(
              { global: context.terminals.commands().global, byContainer: {} },
              '',
              rawCommandId,
            );
      if (rawCommandId !== undefined && rawCommandId !== null && requested === undefined) {
        return {
          ok: false,
          code: 'launch-failed',
          message: 'That command no longer exists. Refresh and try again.',
        };
      }

      const shell = hostShellArgv({
        folder: repository.folder,
        platform: hostPlatform(context.projects.platform),
        ...(requested === undefined ? {} : { command: requested.command }),
      });
      if (!shell.ok) {
        return { ok: false, code: 'folder-not-on-this-host', message: shell.reason };
      }
      const command = posixQuote(shell.argv);

      const target = terminalTarget(String(rawTerminalId));
      if (target === undefined) {
        return {
          ok: false,
          code: 'terminal-not-found',
          message: `Unknown terminal: ${String(rawTerminalId)}`,
          command,
        };
      }

      const resolved = await resolveTerminal(target);
      if (!resolved.ok) {
        return {
          ok: false,
          code: 'terminal-not-found',
          message: `Could not find ${target.displayName} on this machine.`,
          command,
        };
      }

      try {
        await launchTerminal(terminalLaunch(target, resolved.binaryPath, shell.argv));
        return { ok: true, terminalId: target.id, command };
      } catch (error) {
        return {
          ok: false,
          code: 'launch-failed',
          message: error instanceof Error ? error.message : String(error),
          command,
        };
      }
    },
    (message) => ({ ok: false, code: 'launch-failed', message }),
  );

  handle<TerminalCommands>(
    IPC.getCommands,
    () => Promise.resolve(context.terminals.commands()),
    () => NO_COMMANDS,
  );

  // Both setters take the whole list and PARSE it: the renderer's drafts are
  // as untrusted as a hand-edited preferences file and go through the same
  // function. The command text is user-authored shell code, stored as typed
  // apart from the trim and the cap. It is not escaped: it is MEANT to be
  // shell, and it only ever runs inside a container, from a script that
  // reaches it base64-encoded.
  handle<CommandsResult>(
    IPC.setGlobalCommands,
    (rawCommands) => {
      const current = context.terminals.commands();
      context.terminals.setCommands({
        global: parseCommandList(rawCommands, randomUUID),
        byContainer: current.byContainer,
      });
      return Promise.resolve({ ok: true, commands: context.terminals.commands() });
    },
    (message) => ({ ok: false, message }),
  );

  handle<CommandsResult>(
    IPC.setContainerCommands,
    (rawId, rawCommands) => {
      const container = known.get(rawId as ContainerId);
      if (container === undefined) {
        return Promise.resolve({
          ok: false,
          message: 'That container is no longer in the last scan.',
        });
      }
      // The KEY comes from the main process's own copy of the container; only
      // the list crosses the bridge. A renderer cannot file commands against
      // a folder it invented.
      context.terminals.setCommands(
        withContainerCommands(
          context.terminals.commands(),
          containerSettingsKey(container),
          parseCommandList(rawCommands, randomUUID),
        ),
      );
      return Promise.resolve({ ok: true, commands: context.terminals.commands() });
    },
    (message) => ({ ok: false, message }),
  );

  handle<ProjectRootsResult>(
    IPC.removeProjectRoot,
    (raw) => {
      const path = String(raw);
      context.projects.setRoots(
        context.projects
          .roots()
          .map((root) => root.path)
          .filter((existing) => existing !== path),
      );
      return Promise.resolve({ ok: true, cancelled: false });
    },
    (message) => ({ ok: false, message }),
  );

  handle<ContainerActivityMap>(
    IPC.containerActivity,
    async (rawIds) => {
      // Ids are validated against the main process's OWN last container list,
      // for the same reason openInEditor takes an id rather than a
      // DevContainer: acting on identifiers the renderer supplied would let a
      // compromised renderer aim a Docker call at any container on the daemon,
      // dev container or not. Anything not in `known` is simply dropped.
      const requested = Array.isArray(rawIds) ? rawIds : [];
      const containers = requested
        .filter((id): id is ContainerId => typeof id === 'string')
        .map((id) => known.get(id))
        .filter((container): container is DevContainer => container !== undefined);

      const statuses: Record<ContainerId, ContainerActivity> = {};

      // A container that is not live has no process table, and asking anyway
      // would spend a Docker round trip to be told so. Its state is already in
      // hand from the last discovery, so answer it here.
      const live = containers.filter(
        (container) =>
          container.runtime.state === 'running' || container.runtime.state === 'paused',
      );
      const liveIds = new Set(live.map((container) => container.id));
      for (const container of containers) {
        if (!liveIds.has(container.id)) {
          statuses[container.id] = {
            claude: { kind: 'not-applicable' },
            editor: { kind: 'not-applicable' },
          };
        }
      }

      try {
        const found = await context.backend.containerActivity([...liveIds]);
        for (const id of liveIds) {
          const reason = 'The container engine did not answer for this container.';
          statuses[id] = found.get(id) ?? {
            claude: { kind: 'unknown', reason },
            editor: { kind: 'unknown', reason },
          };
        }
      } catch (error) {
        // The backend is not supposed to reject. If it does, every live
        // container gets "could not tell" rather than the silent "nothing
        // running" an empty map would render as — the difference matters,
        // because the Stop button reads both of these.
        const reason = error instanceof Error ? error.message : String(error);
        for (const id of liveIds) {
          statuses[id] = {
            claude: { kind: 'unknown', reason },
            editor: { kind: 'unknown', reason },
          };
        }
      }

      return statuses;
    },
    () => ({}),
  );

  // ---- Branch ----

  handle<GitStatusMap>(
    IPC.gitStatus,
    async (rawIds) => {
      // Same validation as containerActivity, and here it is load-bearing in a
      // different way: the thing being resolved from an id is a PATH ON THE
      // USER'S DISK that this process then opens. Ids not in `known` are
      // dropped, and no folder ever arrives over the bridge.
      const requested = Array.isArray(rawIds) ? rawIds : [];
      // A container's folder is its label; a plain repository's is the folder
      // the project scan walked to. Both are this process's own copies.
      const containers: { readonly id: string; readonly localFolder: MaybeHostPath }[] = [];
      for (const id of requested) {
        if (typeof id !== 'string') continue;
        const container = known.get(id as ContainerId);
        if (container !== undefined) {
          containers.push({ id, localFolder: container.localFolder });
          continue;
        }
        const repository = knownRepositories.get(id as RepositoryId);
        if (repository !== undefined) containers.push({ id, localFolder: repository.folder });
      }

      const platform = hostPlatform(context.git.platform);
      const statuses: Record<string, GitStatus> = {};

      // One read per FOLDER, not per container. Every service in a compose
      // project carries the same `devcontainer.local_folder`, so a five-service
      // workspace would otherwise stat the same `.git` five times a poll to
      // arrive at one answer.
      const pending = new Map<string, Promise<GitStatus>>();
      const trees = new Map<string, Promise<GitWorkingTree | undefined>>();
      const folders = new Map<string, string>();

      for (const container of containers) {
        const localFolder = container.localFolder;
        const folder =
          localFolder.kind === 'unresolved' ? undefined : readableHostFolder(localFolder, platform);
        if (folder === undefined || localFolder.kind === 'unresolved') {
          statuses[container.id] =
            localFolder.kind === 'unresolved'
              ? {
                  kind: 'unknown',
                  reason:
                    'The devcontainer.local_folder label could not be parsed, so there is no folder to read a branch from.',
                }
              : {
                  kind: 'unknown',
                  reason:
                    'That folder is on a different operating system from the one boxwarden is running on, so its checkout cannot be read from here.',
                };
          continue;
        }
        folders.set(container.id, folder);
        if (!pending.has(folder)) {
          pending.set(folder, context.git.status(folder));
          // Alongside the branch read, keyed by the same folder so a compose
          // project's five services still cost one of each. This one is cached
          // behind the seam on a clock of its own — it spawns git, where the
          // branch read opens two files.
          trees.set(
            folder,
            context.git
              .workingTree(localFolder, folder)
              // Never lets one folder's failure reach the batch: the branch is
              // the feature, and the counts are decoration on it.
              .catch(() => undefined),
          );
        }
      }

      const read = new Map(
        await Promise.all(
          [...pending].map(async ([folder, work]): Promise<readonly [string, GitStatus]> => {
            try {
              return [folder, await work];
            } catch (error) {
              // The seam is not supposed to reject. If it does, this is one
              // folder's "could not tell" rather than a failed batch — the
              // other cards' branches are still good.
              return [
                folder,
                { kind: 'unknown', reason: error instanceof Error ? error.message : String(error) },
              ];
            }
          }),
        ),
      );

      const readTrees = new Map(
        await Promise.all(
          [...trees].map(
            async ([folder, work]): Promise<readonly [string, GitWorkingTree | undefined]> => [
              folder,
              await work,
            ],
          ),
        ),
      );

      for (const [id, folder] of folders) {
        const status = read.get(folder) ?? {
          kind: 'unknown',
          reason: 'That folder was not read this time round.',
        };

        // The counts ride along on the two arms that have a checkout to count
        // in. `none` and `unknown` get nothing: a folder that is not a
        // repository has no dirty count, and one we could not read has no
        // answer — putting a `0` on either would be inventing one.
        const extra = readTrees.get(folder);
        statuses[id] =
          extra === undefined || (status.kind !== 'branch' && status.kind !== 'detached')
            ? status
            : status.kind === 'branch'
              ? {
                  ...status,
                  tree: extra.tree,
                  ...(extra.tracking === undefined ? {} : { tracking: extra.tracking }),
                }
              : { ...status, tree: extra.tree };
      }

      return statuses;
    },
    () => ({}),
  );

  /**
   * A container id to a folder on THIS machine, or the sentence saying why not.
   *
   * The same resolution the batch above does per container, factored out
   * because the two branch verbs need it one at a time — and because it is the
   * single place where an id becomes a path this process reads and writes. A
   * folder never arrives over the bridge; it is always looked up here, from the
   * main process's own last scan.
   */
  function workspaceFolder(
    rawId: unknown,
  ):
    | { readonly ok: true; readonly folder: HostPath }
    | { readonly ok: false; readonly message: string } {
    const container = typeof rawId === 'string' ? known.get(rawId as ContainerId) : undefined;
    if (container === undefined) {
      return {
        ok: false,
        message: 'That container was not in the last scan, so its workspace folder is not known.',
      };
    }

    // `readableHostFolder` is the GATE here, not the answer. What it decides is
    // whether this folder belongs to the machine boxwarden is running on — the
    // check that keeps a Windows label from being read off a Linux root. What
    // it RETURNS is the spelling for opening a file, and running git is a
    // different question, so the structured path travels on and
    // `gitInvocation` decides how to address it. Flattening to the string here
    // is precisely the bug that makes Windows git refuse a WSL workspace.
    const readable = readableHostFolder(container.localFolder, hostPlatform(context.git.platform));
    const folder = container.localFolder;
    if (readable === undefined || folder.kind === 'unresolved') {
      return {
        ok: false,
        message:
          folder.kind === 'unresolved'
            ? 'The devcontainer.local_folder label could not be parsed, so there is no folder to switch a branch in.'
            : 'That folder is on a different operating system from the one boxwarden is running on, so its checkout cannot be changed from here.',
      };
    }

    return { ok: true, folder };
  }

  handle<BranchListing>(
    IPC.listBranches,
    async (rawId) => {
      const resolved = workspaceFolder(rawId);
      return resolved.ok
        ? await context.git.branches(resolved.folder)
        : { kind: 'unavailable', reason: resolved.message };
    },
    (reason) => ({ kind: 'unavailable', reason }),
  );

  handle<ActionResult>(
    IPC.switchBranch,
    async (rawId, rawBranch) => {
      const resolved = workspaceFolder(rawId);
      if (!resolved.ok) return { ok: false, message: resolved.message };

      // Type only. Whether this string is ALLOWED is not decided here and
      // cannot be: `switchBranch` re-lists the branches itself and refuses
      // anything git did not just print. Checking a shape here and trusting it
      // downstream is the pattern that rule exists to avoid.
      if (typeof rawBranch !== 'string' || rawBranch === '') {
        return { ok: false, message: 'No branch was named.' };
      }

      return await context.git.switchBranch(resolved.folder, rawBranch);
    },
    (message) => ({ ok: false, message }),
  );

  // ---- Self-update ----

  /**
   * Every one of the three answers with a whole `UpdateStatus`, including the
   * failure path: a status that named no version would blank the footer, which
   * is the only place the app says which boxwarden this is.
   */
  const updateFailure = (message: string): UpdateStatus => ({
    currentVersion: context.updates.currentVersion,
    outcome: { kind: 'failed', message },
  });

  /**
   * Attach where an in-app install has got to, on the one arm that has one.
   *
   * Done here rather than in the checker because the two are different
   * machines: the checker folds a release against preferences and is re-folded
   * on every ask, while a download is process state that outlives each answer.
   */
  const withInstall = (status: UpdateStatus): UpdateStatus =>
    context.installer === undefined || status.outcome.kind !== 'available'
      ? status
      : { ...status, install: context.installer.state() };

  handle<UpdateStatus>(
    IPC.updateStatus,
    // The single boolean the renderer supplies in this feature. It skips a
    // timestamp comparison on a URL that is a constant in the models layer —
    // it cannot name a host, and it cannot re-enable a check the user turned
    // off.
    async (force) => withInstall(await context.updates.status(force === true)),
    updateFailure,
  );

  handle<UpdateStatus>(
    IPC.dismissUpdate,
    // No argument: which version was dismissed is the main process's own last
    // answer, not something the renderer gets to name.
    async () => withInstall(await context.updates.dismiss()),
    updateFailure,
  );

  handle<UpdateStatus>(
    IPC.setUpdateChecks,
    async (enabled) => withInstall(await context.updates.setEnabled(enabled === true)),
    updateFailure,
  );

  handle<UpdateStatus>(
    IPC.setUpdatePrereleases,
    // `=== true`: anything else opts OUT, never in.
    async (enabled) => withInstall(await context.updates.setPrereleases(enabled === true)),
    updateFailure,
  );

  handle<UpdateStatus>(
    IPC.downloadUpdate,
    // Gated on this process's own status: a download starts only while an
    // update is actually on offer, whatever the renderer believes.
    async () => {
      const status = await context.updates.status(false);
      if (status.outcome.kind === 'available') context.installer?.download();
      return withInstall(status);
    },
    updateFailure,
  );

  handle<UpdateStatus>(
    IPC.installUpdate,
    // `install` is itself a no-op unless a download finished and passed its
    // hash check. On success the app quits, and this answer is never read.
    async () => {
      const status = await context.updates.status(false);
      context.installer?.install();
      return withInstall(status);
    },
    updateFailure,
  );
}
