import type {
  Advice,
  BranchListing,
  ClaudeStatus,
  ContainerId,
  DevContainer,
  DockerEnvironment,
  EditorAttachment,
  EditorId,
  EngineSelection,
  EngineSummary,
  GitStatus,
  ProjectId,
  ProjectScan,
  RepositoryId,
  TerminalCommandDraft,
  TerminalCommands,
  TerminalId,
  UpdateStatus,
} from '../models/index.js';

/**
 * The main <-> renderer contract.
 *
 * Domain types cross the boundary unchanged. Electron's IPC uses the
 * structured clone algorithm, which preserves `Date` — so `startedAt` arrives
 * in the renderer as a real Date, not a string, and the branded string types
 * (`ContainerId`, `ContainerPath`) survive as their underlying strings. That
 * is why there is no parallel set of "wire" types here: a second copy of
 * `DevContainer` that had to be kept in sync with the first would be a
 * standing invitation for the two to drift.
 *
 * The one thing that does NOT survive is a class instance or a function, so
 * everything below is plain data.
 */

/**
 * One complete look at the world: what Docker looked like, and what was found
 * there. Both halves travel together deliberately — a container list with no
 * environment attached cannot distinguish "Docker is up and you have no dev
 * containers" from "we never reached Docker", and those need very different
 * screens. The renderer narrows on `environment.api.ok` to tell them apart.
 */
export interface DiscoverySnapshot {
  readonly scannedAt: Date;
  readonly environment: DockerEnvironment;
  /** Always empty when `environment.api.ok` is false. */
  readonly containers: readonly DevContainer[];
  /** Every engine that answered this scan — what the engine picker offers. */
  readonly engines: readonly EngineSummary[];
  /** Which of them is in use. `all` unions them, and is the default. */
  readonly selection: EngineSelection;
  /**
   * What to tell the user about this environment, computed in the main process.
   *
   * Computed there and not in the renderer because the inputs are things only
   * the main process knows — the platform, whether WSL is installed, whether a
   * distro has socat. Sending the advice rather than the raw facts also keeps
   * the wording in one pure, tested function (src/domain/advice.ts) instead of
   * spread across JSX.
   */
  readonly advice: readonly Advice[];
}

/**
 * Lifecycle actions report failure as data rather than throwing across IPC.
 * An exception thrown in a main-process handler reaches the renderer as an
 * opaque "Error invoking remote method" string with the real message buried,
 * which is precisely the information the UI needs to show.
 */
export type ActionResult = { readonly ok: true } | { readonly ok: false; readonly message: string };

export type OpenInEditorFailure =
  /** The container exposed no workspace path, so there is nothing to open. */
  | 'no-workspace-folder'
  /** devcontainer.local_folder could not be parsed into a host path. */
  | 'unresolved-host-path'
  /** No binary found for the requested editor. */
  | 'editor-not-found'
  /** The binary was found but the spawn failed. */
  | 'launch-failed';

export type OpenInEditorResult =
  | { readonly ok: true; readonly editorId: EditorId; readonly uri: string }
  | {
      readonly ok: false;
      readonly code: OpenInEditorFailure;
      readonly message: string;
      /** Present when the URI was built but launching it failed — useful for "copy URI" fallback. */
      readonly uri?: string;
    };

/**
 * Claude Code presence, keyed by container id.
 *
 * A plain record rather than a Map: structured clone would carry a Map, but
 * every other payload here is plain data and the renderer holds this in state,
 * where a record compares and spreads without ceremony.
 *
 * An ABSENT key means "not asked, or asked about a container the main process
 * does not recognise" — not "no session". The renderer must not collapse the
 * two: a missing entry renders no badge, `{ kind: 'none' }` renders no badge
 * *and* means the Stop button is safe.
 */
export type ClaudeStatusMap = Readonly<Record<ContainerId, ClaudeStatus>>;

/**
 * What is going on INSIDE a container, from one reading of its process table.
 *
 * Two answers in one object because they come from one `top` call: whether a
 * Claude Code session is running, and whether an editor is attached. Splitting
 * them into two verbs would double the Docker traffic of the poll to ask the
 * same engine the same question twice.
 *
 * Both are things the Stop button needs to know, and both keep `unknown`
 * distinct from `none` for the same reason — a card with no warning is a card
 * saying stopping is safe.
 */
export interface ContainerActivity {
  readonly claude: ClaudeStatus;
  readonly editor: EditorAttachment;
}

/** Keyed by container id, with an absent key meaning "not asked" — see `ClaudeStatusMap`. */
export type ContainerActivityMap = Readonly<Record<ContainerId, ContainerActivity>>;

/**
 * Which branch each container's workspace folder is on, keyed by container id.
 *
 * Same shape and the same rule as `ClaudeStatusMap`: an ABSENT key means "not
 * asked, or asked about a container the main process does not recognise", and
 * is not the same as `{ kind: 'none' }`. Both render as no chip, but only the
 * second one is a statement about the folder.
 */
export type GitStatusMap = Readonly<Record<ContainerId | RepositoryId, GitStatus>>;

/** An editor offered in the UI, with whether it was actually found on this machine. */
export interface EditorOption {
  readonly id: EditorId;
  readonly displayName: string;
  readonly available: boolean;
  /**
   * WHICH binary was found, and by which strategy. Absent when nothing was.
   *
   * Diagnostics, not decoration, and the reason it exists is a real bug report:
   * an "Open in …" button launched something that opened an empty window, and there
   * was no way from inside the app to find out whether boxwarden had resolved
   * the editor's CLI or its GUI executable — which are different programs with
   * different argument handling on Windows. `EndpointAttempts` answers exactly
   * this shape of question for sockets; this is the same answer for editors.
   *
   * Safe to send: it is a path this process chose from its own target table,
   * not one the renderer can influence, and it is shown rather than used.
   */
  readonly binaryPath?: string;
  readonly via?: string;
}

/**
 * The result of adding or removing a scan root.
 *
 * Carries the new list rather than an `ok` alone so the UI does not have to
 * guess what happened: "Add folder…" opens a native dialog the renderer cannot
 * see, and `cancelled` is the answer for the user who thought better of it —
 * distinct from a failure, and distinct from a root that was added. The new
 * root list is not returned, because a changed root list means the projects are
 * stale too and the renderer rescans regardless.
 */
export type ProjectRootsResult =
  | { readonly ok: true; readonly cancelled: boolean }
  | { readonly ok: false; readonly message: string };

export type CommandsResult =
  | { readonly ok: true; readonly commands: TerminalCommands }
  | { readonly ok: false; readonly message: string };

/** Same shape as `EditorOption`, for the terminal emulators found on this machine. */
export interface TerminalOption {
  readonly id: TerminalId;
  readonly displayName: string;
  readonly available: boolean;
}

export type OpenTerminalFailure =
  /** A plain repository whose folder belongs to a different operating system from this one. */
  | 'folder-not-on-this-host'
  /** `docker exec` needs a live container; a stopped one has no process namespace to enter. */
  | 'not-running'
  /** Neither `docker` nor `podman` is on PATH, so there is nothing to exec with. */
  | 'container-cli-not-found'
  /** No terminal emulator found for the requested id. */
  | 'terminal-not-found'
  /** The emulator was found but the spawn failed. */
  | 'launch-failed';

export type OpenTerminalResult =
  | { readonly ok: true; readonly terminalId: TerminalId; readonly command: string }
  | {
      readonly ok: false;
      readonly code: OpenTerminalFailure;
      readonly message: string;
      /**
       * The exec command line, when one could be built. Serves the same purpose
       * as `uri` above: if the terminal could not be opened but the command is
       * sound, the user can paste it into a shell they already have and get
       * where they were going.
       */
      readonly command?: string;
    };

export const IPC = {
  discover: 'boxwarden:discover',
  start: 'boxwarden:start',
  stop: 'boxwarden:stop',
  kill: 'boxwarden:kill',
  remove: 'boxwarden:remove',
  closeEditorWindow: 'boxwarden:close-editor-window',
  listEditors: 'boxwarden:list-editors',
  openInEditor: 'boxwarden:open-in-editor',
  selectEngine: 'boxwarden:select-engine',
  scanProjects: 'boxwarden:scan-projects',
  openProject: 'boxwarden:open-project',
  buildProject: 'boxwarden:build-project',
  rebuild: 'boxwarden:rebuild',
  addProjectRoot: 'boxwarden:add-project-root',
  removeProjectRoot: 'boxwarden:remove-project-root',
  setRepositoryScanning: 'boxwarden:set-repository-scanning',
  openRepositoryTerminal: 'boxwarden:open-repository-terminal',
  listTerminals: 'boxwarden:list-terminals',
  openTerminal: 'boxwarden:open-terminal',
  getCommands: 'boxwarden:get-commands',
  setGlobalCommands: 'boxwarden:set-global-commands',
  setContainerCommands: 'boxwarden:set-container-commands',
  containerActivity: 'boxwarden:container-activity',
  gitStatus: 'boxwarden:git-status',
  listBranches: 'boxwarden:list-branches',
  switchBranch: 'boxwarden:switch-branch',
  updateStatus: 'boxwarden:update-status',
  dismissUpdate: 'boxwarden:dismiss-update',
  setUpdateChecks: 'boxwarden:set-update-checks',
  setUpdatePrereleases: 'boxwarden:set-update-prereleases',
  downloadUpdate: 'boxwarden:download-update',
  installUpdate: 'boxwarden:install-update',
} as const;

/**
 * The surface exposed on `window.boxwarden`. Declared here rather than in the
 * preload so the renderer can import the type without importing preload code,
 * which would drag Electron into the browser bundle.
 */
export interface BoxwardenApi {
  discover(): Promise<DiscoverySnapshot>;
  start(id: ContainerId): Promise<ActionResult>;
  stop(id: ContainerId): Promise<ActionResult>;
  /**
   * SIGKILL, immediately. The third lifecycle verb, in the same family as the
   * two above and safe on the same terms: an id resolved against the main
   * process's own last scan, and nothing else. It exists because `stop` can
   * take the daemon's whole grace period — or hang past it — and the one
   * button that helps then must not be behind the busy state `stop` set.
   */
  kill(id: ContainerId): Promise<ActionResult>;
  /**
   * `devcontainer up --remove-existing-container` for the workspace this
   * container was built from: the existing container is REMOVED and a fresh
   * one is built and started, exactly what the Dev Containers extension's own
   * "Rebuild Container" does. An id and nothing else — the workspace folder
   * handed to the CLI is the main process's own copy of the raw label, for
   * the same reason `openInEditor` will not take a host path. Runs for
   * minutes and resolves when the CLI does; failure carries the CLI's own
   * outcome message.
   */
  rebuild(id: ContainerId): Promise<ActionResult>;
  /**
   * Delete a container that is not running.
   *
   * A verb of its own because nothing else can do it, and deliberately the
   * narrowest version of it: an id, no `force`, no option to take named
   * volumes along. A running container is refused in the main process before
   * the engine is asked. It exists for the container whose repository has been
   * deleted, Docker keeps listing those for ever, and without this the only
   * way to clear one was a terminal.
   */
  remove(id: ContainerId): Promise<ActionResult>;
  /**
   * Ask the host's window system to close the editor window on this container.
   *
   * Takes an id and nothing else, like every other verb: the title that is
   * searched for is derived in the main process from its own copy of the
   * container, never from a string the renderer supplied. It closes at most
   * one window and only on an unambiguous match, see `models/editor-window.ts`
   * for what "match" means and what it costs. It sends a close REQUEST, so the
   * editor still prompts for unsaved files; it never kills a process.
   */
  closeEditorWindow(id: ContainerId): Promise<ActionResult>;
  listEditors(): Promise<readonly EditorOption[]>;
  /**
   * Open a container's workspace folder in an editor.
   *
   * An id and an editor id, and nothing else. A `mode` argument used to sit
   * here choosing between focusing the open window and opening a second one;
   * it was removed with the button that sent it, because the CLI cannot open
   * two windows on one folder at all — see the note in `models/editor.ts`.
   */
  openInEditor(id: ContainerId, editorId: EditorId): Promise<OpenInEditorResult>;
  /**
   * The sixth verb, and the only one added since the surface was fixed at five.
   * It earns the channel rather than looping over an existing one because it
   * changes main-process state that outlives the call — every subsequent
   * discover, start and stop reads it — which no combination of the others can
   * express.
   */
  selectEngine(selection: EngineSelection): Promise<ActionResult>;

  /**
   * ---- Unbuilt projects ----
   *
   * Four verbs, added together, and the reason they are not folded into the
   * six above is latency. Everything above answers from a Docker socket in
   * milliseconds and is polled every five seconds; `scanProjects` walks the
   * filesystem and is allowed up to ten. Putting the projects in
   * `DiscoverySnapshot` would make the poll pay for the walk sixty times an
   * hour to re-derive an answer that changes when someone clones a repo.
   *
   * So this is a second, slower cadence, driven by the user: on open, and on
   * demand.
   */

  /** Walk the configured roots for `devcontainer.json` files. Slow — do not poll. */
  scanProjects(): Promise<ProjectScan>;

  /**
   * Open an unbuilt project's folder locally, so the editor can offer
   * "Reopen in Container".
   *
   * Takes a `ProjectId` and not a path, for the same reason `openInEditor`
   * takes a container id: the main process looks up its own copy from the last
   * scan rather than spawning an editor at a path the renderer supplied.
   *
   * It also opens a plain git repository, by its `RepositoryId`. One verb for
   * both because it is one action, a folder from the last scan opened locally,
   * and the two id spaces cannot collide: a project's id is a path to a file,
   * a repository's is a path to a folder.
   */
  openProject(id: ProjectId | RepositoryId, editorId: EditorId): Promise<OpenInEditorResult>;
  /**
   * `devcontainer up` for a project that has never been built. The id is the
   * config path from the main process's own last scan — the same id rule as
   * every other verb, and the sharpest case after `gitStatus`: what it
   * resolves to is a folder whose devcontainer.json's lifecycle commands are
   * about to be EXECUTED, so it must be one boxwarden found itself, never a
   * path that arrived over IPC.
   */
  buildProject(id: ProjectId): Promise<ActionResult>;

  /**
   * Add a scan root, chosen in the OS folder picker.
   *
   * No argument — deliberately. The renderer never names a directory for the
   * main process to walk; the user names it, in a dialog the renderer cannot
   * see or drive.
   */
  addProjectRoot(): Promise<ProjectRootsResult>;

  /** Remove a root by path. Safe to accept a string: it can only ever narrow what is scanned. */
  removeProjectRoot(root: string): Promise<ProjectRootsResult>;

  /**
   * ---- Plain git repositories ----
   *
   * Turn on, or off, listing git checkouts that have no dev container. Off by
   * default. A verb of its own because it writes a preference that outlives
   * the call and that the MAIN process reads to decide what the walk collects,
   * the bar `selectEngine` cleared. The renderer rescans afterwards; the scan
   * carries the setting back as `repositoriesEnabled`.
   */
  setRepositoryScanning(enabled: boolean): Promise<ActionResult>;

  /**
   * Open a terminal in a plain repository's folder, ON THIS MACHINE, optionally
   * running one of the user's global commands in it first.
   *
   * Its own verb because it spawns a process no other verb can: `openTerminal`
   * is a `docker exec` into a container, and there is no container here. The
   * rules are the same ones, and they matter more: what runs is on the host.
   * The folder is the main process's own copy from its last scan, and the
   * command is named by ID and looked up in the main process's stored global
   * list, so the renderer supplies neither a path nor a line of shell.
   */
  openRepositoryTerminal(
    id: RepositoryId,
    terminalId: TerminalId,
    commandId?: string,
  ): Promise<OpenTerminalResult>;

  /**
   * ---- Terminals ----
   *
   * Read once, like `listEditors`: the set of terminal emulators on a machine
   * does not change while the app is open.
   */
  listTerminals(): Promise<readonly TerminalOption[]>;

  /**
   * Open a shell in a running container, optionally running one of the user's
   * commands in it first.
   *
   * The command text is deliberately NOT a parameter. The renderer sends ids;
   * the main process looks up its own copy of the container and its own copy
   * of the command, exactly as `openInEditor` refuses to accept a host path
   * and `openProject` refuses to accept a folder. What gets spawned is then a
   * function of what the main process already trusted, not of what the
   * message contained.
   */
  openTerminal(
    id: ContainerId,
    terminalId: TerminalId,
    /**
     * Run one of the user's commands before handing over the shell. An ID and
     * not the command: the main process looks it up in its own stored lists,
     * this container's and then the global one, and refuses an id that is in
     * neither.
     */
    commandId?: string,
  ): Promise<OpenTerminalResult>;

  /**
   * The commands a card can launch a terminal into: the global list, and each
   * container's own keyed by `containerSettingsKey`. Read once: the main
   * process holds the authoritative copy and the two setters below answer
   * with the new state.
   */
  getCommands(): Promise<TerminalCommands>;

  /**
   * Replace the global list. Its own verb because it writes a preference that
   * outlives the call. The answer carries the
   * lists as STORED (ids assigned, labels defaulted, capped), so the renderer
   * shows what will actually run.
   */
  setGlobalCommands(commands: readonly TerminalCommandDraft[]): Promise<CommandsResult>;

  /**
   * Replace one container's list. The container is named by id and the KEY is
   * derived in the main process, so a renderer cannot file commands against a
   * folder it invented.
   */
  setContainerCommands(
    id: ContainerId,
    commands: readonly TerminalCommandDraft[],
  ): Promise<CommandsResult>;

  /**
   * ---- What is running inside ----
   *
   * Whether a Claude Code session is running inside each of these containers,
   * and whether an editor is attached to them. ONE verb and one `top` per
   * container, because they are one reading of one process table — asking
   * twice would double this poll's Docker traffic to learn nothing extra.
   *
   * Its own verb, and not a field on `DiscoverySnapshot`, for the reason
   * `scanProjects` is not in there either: CADENCE. Discovery polls every five
   * seconds, and folding this in would multiply that poll's Docker traffic by
   * the number of live containers — one `top` each — to re-derive an answer
   * that changes on the timescale of a person starting an agent. The renderer
   * polls it on a slower clock of its own.
   *
   * Batched so one round trip covers the whole list. Ids are validated against
   * the main process's own last container list before use, the same rule as
   * `openInEditor` taking an id rather than a `DevContainer`. Never rejects: a
   * per-container failure comes back as `{ kind: 'unknown' }`, which the UI
   * must keep distinct from `none` — the Stop button reads it.
   */
  containerActivity(ids: readonly ContainerId[]): Promise<ContainerActivityMap>;

  /**
   * ---- Branch ----
   *
   * Which branch each container's workspace folder is checked out on, read
   * from `.git/HEAD` on the HOST — not from inside the container. See
   * src/models/git.ts for why the answer comes from there.
   *
   * A verb of its own on the same grounds as the two above: CADENCE, and this
   * time it is the filesystem's. Discovery polls every five seconds; folding
   * these reads into it would put a `stat` per container behind a poll that
   * runs seven hundred times an hour — on a path that may be a network share
   * or a UNC into a WSL distro — to re-derive an answer that changes when
   * somebody types `git switch`. It is asked on a slower clock of its own.
   *
   * Batched, ids validated against the main process's own last container list,
   * and never rejects — all three the same rules as `claudeStatus`. The
   * renderer never names a FOLDER: it sends ids, and the main process reads
   * only the paths its own last scan produced. A path arriving over the bridge
   * would be a renderer choosing which of the user's directories this process
   * opens.
   *
   * A plain repository's id is accepted too, on the same terms: it is resolved
   * against the last project scan, and its folder is that scan's own.
   */
  gitStatus(ids: readonly (ContainerId | RepositoryId)[]): Promise<GitStatusMap>;

  /**
   * The local branches of one container's workspace, and whether its tree is
   * clean. On the user's click — opening the branch menu — and never polled.
   *
   * Two verbs and not one, unlike `containerActivity`, and for the mirror of
   * that reason. There the two answers came from ONE reading of one process
   * table, so splitting them would have doubled the traffic to learn nothing.
   * Here they are a read and a WRITE: this one runs on a click that changes
   * nothing, `switchBranch` rewrites the user's working tree, and folding a
   * mutation into the verb that populates a menu would mean the menu could not
   * be opened without the possibility of it.
   *
   * It clears the cadence bar on its own terms: `gitStatus` is polled every
   * thirty seconds across every container, and this spawns a `git` process for
   * ONE of them, when asked. Folding it into that poll would put two git
   * processes per container behind a clock, to answer a question nobody has
   * until they open a menu.
   */
  listBranches(id: ContainerId): Promise<BranchListing>;

  /**
   * Check a branch out in one container's workspace folder.
   *
   * The `branch` string is the fourth input the renderer supplies anywhere in
   * this surface, and it is the only one that is not a closed union — so it is
   * guarded differently. It is not escaped and it is not sanitised: the main
   * process re-lists the branches itself and refuses anything that is not in
   * that answer, which means the only strings that ever reach `git` are ones
   * git printed under `refs/heads` moments earlier. A renderer cannot name an
   * option, a path, or a ref in another namespace, because it cannot name
   * anything at all — it can only pick.
   *
   * The folder is not a parameter, for the same reason it is not one on
   * `gitStatus`: what an id resolves to here is a path on the user's disk that
   * this process then WRITES to.
   *
   * Refuses rather than forces. A dirty tree, a branch another worktree holds,
   * and a branch that is already current all come back as
   * `{ ok: false, message }` — the message is the sentence shown to the user,
   * and it names what to do instead. See src/models/git.ts.
   */
  switchBranch(id: ContainerId, branch: string): Promise<ActionResult>;

  /**
   * ---- Self-update ----
   *
   * Three verbs, and each one clears one of the bars a new channel has to
   * clear (see CLAUDE.md):
   *
   *   - `updateStatus` is a THIRD cadence, and by far the slowest: a network
   *     call to GitHub, at most once a day. Folding it into `DiscoverySnapshot`
   *     would put an HTTP request behind a poll that runs seven hundred times
   *     an hour, to re-derive an answer that changes when somebody publishes a
   *     release.
   *   - `dismissUpdate` and `setUpdateChecks` change main-process state that
   *     OUTLIVES the call — both are written to preferences.json and read on
   *     the next launch — which is the same bar `selectEngine` cleared.
   *
   * All three answer with the whole status rather than an `ActionResult`, so
   * the UI never has to guess what a mutation did: it re-renders from the
   * value it was handed.
   */

  /**
   * What the last look found, checking first if a day has passed.
   *
   * `force` is the "Check now" button, and it is the only input the renderer
   * supplies anywhere in this feature. It cannot choose a URL — that is a
   * constant in the models layer — and it cannot turn checks on: a `force`
   * against disabled checks still answers `disabled` without touching the
   * network.
   */
  updateStatus(force: boolean): Promise<UpdateStatus>;

  /**
   * "Not now" about the version currently on offer.
   *
   * No argument, for the reason `addProjectRoot` takes none: the renderer says
   * that the user dismissed something, and the main process decides WHICH
   * version that was, from its own last status. A version number arriving over
   * the bridge could silence a release the user was never shown.
   */
  dismissUpdate(): Promise<UpdateStatus>;

  /** Turn the daily check off, or back on — persisted, and checked immediately when on. */
  setUpdateChecks(enabled: boolean): Promise<UpdateStatus>;

  /**
   * Opt in to prerelease versions, or back out. Off by default, persisted,
   * and checked again immediately. A boolean and nothing else: the renderer
   * cannot name a version or a channel, only say whether prereleases count.
   */
  setUpdatePrereleases(enabled: boolean): Promise<UpdateStatus>;

  /**
   * Fetch the update on offer, on an install kind that can replace itself.
   *
   * No argument, and this is the sharpest case of that rule: the verb causes a
   * file to be downloaded and later run, and the renderer names neither the
   * file, the URL nor the version. `electron-updater` reads all three from the
   * release manifest of the repository compiled into the app. On a Mac, a deb
   * or a development build there is no installer behind it and it answers the
   * status unchanged.
   *
   * Progress is not pushed. It rides back on `updateStatus`, which the
   * renderer asks for every second while a download is in flight.
   */
  downloadUpdate(): Promise<UpdateStatus>;

  /**
   * Quit, install the downloaded update, and relaunch.
   *
   * Does nothing unless a download has finished and passed its hash check,
   * which the main process decides from its own state.
   */
  installUpdate(): Promise<UpdateStatus>;
}
