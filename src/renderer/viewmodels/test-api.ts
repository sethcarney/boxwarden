import type { Mock } from 'vitest';
import { vi } from 'vitest';
import type {
  BranchListing,
  ClaudeStatus,
  ContainerId,
  EditorAttachment,
  EditorId,
  EngineSelection,
  GitStatus,
  ProjectId,
  ProjectScan,
  RepositoryId,
  TerminalCommandDraft,
  TerminalCommands,
  TerminalId,
  UpdateStatus,
} from '../../models/index.js';
import type {
  ActionResult,
  BoxwardenApi,
  ContainerActivityMap,
  DiscoverySnapshot,
  EditorOption,
  GitStatusMap,
  OpenInEditorResult,
  CommandsResult,
  OpenTerminalResult,
  ProjectRootsResult,
  TerminalOption,
} from '../../shared/ipc.js';

/**
 * A fake bridge for the ViewModel tests.
 *
 * The point of the ViewModel layer is that it can be driven without Electron,
 * without a Docker daemon and without rendering anything, so the tests below it
 * need exactly one seam: an object shaped like `BoxwardenApi`. Every method is
 * a `vi.fn`, so a test can assert what was called as well as what came back.
 */

const UNIX_ENDPOINT = {
  transport: { transport: 'unix', socketPath: '/var/run/docker.sock' },
  origin: { kind: 'well-known', runtime: 'docker-engine' },
} as const;

export function snapshot(overrides: Partial<DiscoverySnapshot> = {}): DiscoverySnapshot {
  const api = {
    ok: true,
    endpoint: UNIX_ENDPOINT,
    serverVersion: '27.1.1',
    apiVersion: '1.46',
    runtime: 'docker-engine',
  } as const;

  return {
    scannedAt: new Date('2026-08-01T12:00:00Z'),
    environment: {
      wsl: { kind: 'not-applicable' },
      api,
      cli: { ok: true, binaryPath: '/usr/bin/docker', version: '27.1.1' },
      devcontainer: { ok: true, binaryPath: '/usr/local/bin/devcontainer', version: '0.88.0' },
      attempts: [api],
    },
    containers: [],
    engines: [],
    selection: { kind: 'all' },
    advice: [],
    ...overrides,
  };
}

/** A snapshot where nothing answered — the error screen's input. */
export function unreachableSnapshot(): DiscoverySnapshot {
  const failed = {
    ok: false,
    endpoint: UNIX_ENDPOINT,
    failure: { code: 'connection-refused' },
  } as const;

  return snapshot({
    environment: {
      wsl: { kind: 'not-applicable' },
      api: failed,
      cli: { ok: false, code: 'not-on-path' },
      devcontainer: { ok: true, binaryPath: '/usr/local/bin/devcontainer', version: '0.88.0' },
      attempts: [failed],
    },
  });
}

export function projectScan(overrides: Partial<ProjectScan> = {}): ProjectScan {
  return {
    scannedAt: new Date('2026-08-01T12:00:00Z'),
    roots: [{ path: '/home/dev', source: 'default', found: 0 }],
    projects: [],
    repositories: [],
    repositoriesEnabled: false,
    truncated: false,
    elapsedMs: 40,
    ...overrides,
  };
}

export interface FakeApi extends BoxwardenApi {
  readonly discover: Mock<() => Promise<DiscoverySnapshot>>;
  readonly start: Mock<(id: ContainerId) => Promise<ActionResult>>;
  readonly stop: Mock<(id: ContainerId) => Promise<ActionResult>>;
  readonly kill: Mock<(id: ContainerId) => Promise<ActionResult>>;
  readonly rebuild: Mock<(id: ContainerId) => Promise<ActionResult>>;
  readonly remove: Mock<(id: ContainerId) => Promise<ActionResult>>;
  readonly closeEditorWindow: Mock<(id: ContainerId) => Promise<ActionResult>>;
  readonly buildProject: Mock<(id: ProjectId) => Promise<ActionResult>>;
  readonly listEditors: Mock<() => Promise<readonly EditorOption[]>>;
  openInEditor: Mock<(id: ContainerId, editorId: EditorId) => Promise<OpenInEditorResult>>;
  readonly selectEngine: Mock<(selection: EngineSelection) => Promise<ActionResult>>;
  readonly scanProjects: Mock<() => Promise<ProjectScan>>;
  openProject: Mock<
    (id: ProjectId | RepositoryId, editorId: EditorId) => Promise<OpenInEditorResult>
  >;
  readonly setRepositoryScanning: Mock<(enabled: boolean) => Promise<ActionResult>>;
  openRepositoryTerminal: Mock<
    (id: RepositoryId, terminalId: TerminalId, commandId?: string) => Promise<OpenTerminalResult>
  >;
  readonly addProjectRoot: Mock<() => Promise<ProjectRootsResult>>;
  readonly removeProjectRoot: Mock<(root: string) => Promise<ProjectRootsResult>>;
  readonly listTerminals: Mock<() => Promise<readonly TerminalOption[]>>;
  openTerminal: Mock<
    (id: ContainerId, terminalId: TerminalId, commandId?: string) => Promise<OpenTerminalResult>
  >;
  readonly getCommands: Mock<() => Promise<TerminalCommands>>;
  setGlobalCommands: Mock<(commands: readonly TerminalCommandDraft[]) => Promise<CommandsResult>>;
  setContainerCommands: Mock<
    (id: ContainerId, commands: readonly TerminalCommandDraft[]) => Promise<CommandsResult>
  >;
  readonly containerActivity: Mock<(ids: readonly ContainerId[]) => Promise<ContainerActivityMap>>;
  readonly gitStatus: Mock<(ids: readonly (ContainerId | RepositoryId)[]) => Promise<GitStatusMap>>;
  readonly listBranches: Mock<(id: ContainerId) => Promise<BranchListing>>;
  switchBranch: Mock<(id: ContainerId, branch: string) => Promise<ActionResult>>;
  readonly updateStatus: Mock<(force: boolean) => Promise<UpdateStatus>>;
  readonly dismissUpdate: Mock<() => Promise<UpdateStatus>>;
  readonly setUpdateChecks: Mock<(enabled: boolean) => Promise<UpdateStatus>>;
  readonly setUpdatePrereleases: Mock<(enabled: boolean) => Promise<UpdateStatus>>;
  readonly downloadUpdate: Mock<() => Promise<UpdateStatus>>;
  readonly installUpdate: Mock<() => Promise<UpdateStatus>>;
}

/**
 * A release the fake bridge can offer.
 *
 * Built here rather than by running `parseRelease`, for the same reason
 * `test-fixtures.ts` builds `DevContainer` values directly: the parser lives
 * in the Model and the ViewModel tests have no business reaching through it to
 * construct an input.
 */
export function updateAvailable(overrides: Partial<UpdateStatus> = {}): UpdateStatus {
  return {
    currentVersion: '1.1.0',
    checkedAt: new Date('2026-08-01T12:00:00Z'),
    outcome: {
      kind: 'available',
      release: {
        version: '1.2.0',
        tag: 'v1.2.0',
        url: 'https://github.com/sethcarney/boxwarden/releases/tag/v1.2.0',
        publishedAt: new Date('2026-08-01T09:00:00Z'),
        assets: [],
      },
      asset: {
        name: 'boxwarden_1.2.0_amd64.deb',
        url: 'https://github.com/sethcarney/boxwarden/releases/download/v1.2.0/boxwarden_1.2.0_amd64.deb',
        size: 95_000_000,
      },
      instructions: {
        headline: 'Download the .deb and install it over the top.',
        steps: ['Quit boxwarden first.'],
        commands: ['sudo apt install ./boxwarden_1.2.0_amd64.deb'],
      },
      dismissed: false,
    },
    ...overrides,
  };
}

export interface FakeApiOptions {
  readonly snapshot?: DiscoverySnapshot;
  readonly editors?: readonly EditorOption[];
  readonly scan?: ProjectScan;
  readonly terminals?: readonly TerminalOption[];
  readonly commands?: TerminalCommands;
  /**
   * What `claudeStatus` answers for every id it is asked about. A single value
   * rather than a map because the tests care about the arm, not about which
   * container carries it — and a map would have to be kept in step with
   * whichever fixture ids the test happened to use.
   */
  readonly claude?: ClaudeStatus;
  /** What `containerActivity` reports for the editor half, for the same reason. */
  readonly editor?: EditorAttachment;
  /** What `gitStatus` answers for every id, for the same reason `claude` is one value. */
  readonly git?: GitStatus;
  /**
   * What `listBranches` answers. Defaults to a clean repository on `main` with
   * somewhere to go — the state in which the menu is fully enabled, so a test
   * that wants a refusal has to ask for one.
   */
  readonly branches?: BranchListing;
  /** What `updateStatus` answers. Defaults to "looked, nothing newer". */
  readonly update?: UpdateStatus;
}

export function fakeApi(options: FakeApiOptions = {}): FakeApi {
  const current = options.snapshot ?? snapshot();
  const editors = options.editors ?? [{ id: 'vscode', displayName: 'VS Code', available: true }];
  const scan = options.scan ?? projectScan();
  const terminals = options.terminals ?? [
    { id: 'gnome-terminal', displayName: 'GNOME Terminal', available: true },
  ];
  const commands = options.commands ?? { global: [], byContainer: {} };
  const claude = options.claude ?? { kind: 'none' };
  const editor = options.editor ?? { kind: 'none' };
  const git = options.git ?? { kind: 'branch', branch: 'main' };
  const branches: BranchListing = options.branches ?? {
    kind: 'ready',
    tree: { kind: 'clean' },
    branches: [
      { name: 'main', current: true },
      { name: 'feature/dark-theme', current: false },
    ],
  };
  const update: UpdateStatus = options.update ?? {
    currentVersion: '1.1.0',
    checkedAt: new Date('2026-08-01T12:00:00Z'),
    outcome: { kind: 'current' },
  };

  return {
    discover: vi.fn<() => Promise<DiscoverySnapshot>>(() => Promise.resolve(current)),
    start: vi.fn<(id: ContainerId) => Promise<ActionResult>>(() => Promise.resolve({ ok: true })),
    stop: vi.fn<(id: ContainerId) => Promise<ActionResult>>(() => Promise.resolve({ ok: true })),
    kill: vi.fn<(id: ContainerId) => Promise<ActionResult>>(() => Promise.resolve({ ok: true })),
    rebuild: vi.fn<(id: ContainerId) => Promise<ActionResult>>(() => Promise.resolve({ ok: true })),
    remove: vi.fn<(id: ContainerId) => Promise<ActionResult>>(() => Promise.resolve({ ok: true })),
    closeEditorWindow: vi.fn<(id: ContainerId) => Promise<ActionResult>>(() =>
      Promise.resolve({ ok: true }),
    ),
    buildProject: vi.fn<(id: ProjectId) => Promise<ActionResult>>(() =>
      Promise.resolve({ ok: true }),
    ),
    listEditors: vi.fn<() => Promise<readonly EditorOption[]>>(() => Promise.resolve(editors)),
    openInEditor: vi.fn<(id: ContainerId, editorId: EditorId) => Promise<OpenInEditorResult>>(() =>
      Promise.resolve({ ok: true, editorId: 'vscode', uri: 'vscode-remote://x' }),
    ),
    selectEngine: vi.fn<(selection: EngineSelection) => Promise<ActionResult>>(() =>
      Promise.resolve({ ok: true }),
    ),
    scanProjects: vi.fn<() => Promise<ProjectScan>>(() => Promise.resolve(scan)),
    openProject: vi.fn<
      (id: ProjectId | RepositoryId, editorId: EditorId) => Promise<OpenInEditorResult>
    >(() => Promise.resolve({ ok: true, editorId: 'vscode', uri: 'file:///x' })),
    setRepositoryScanning: vi.fn<(enabled: boolean) => Promise<ActionResult>>(() =>
      Promise.resolve({ ok: true }),
    ),
    openRepositoryTerminal: vi.fn<
      (id: RepositoryId, terminalId: TerminalId, commandId?: string) => Promise<OpenTerminalResult>
    >(() => Promise.resolve({ ok: true, terminalId: 'gnome-terminal', command: "'/bin/sh' '-c'" })),
    addProjectRoot: vi.fn<() => Promise<ProjectRootsResult>>(() =>
      Promise.resolve({ ok: true, cancelled: false }),
    ),
    removeProjectRoot: vi.fn<(root: string) => Promise<ProjectRootsResult>>(() =>
      Promise.resolve({ ok: true, cancelled: false }),
    ),
    listTerminals: vi.fn<() => Promise<readonly TerminalOption[]>>(() =>
      Promise.resolve(terminals),
    ),
    openTerminal: vi.fn<
      (id: ContainerId, terminalId: TerminalId, commandId?: string) => Promise<OpenTerminalResult>
    >(() =>
      Promise.resolve({ ok: true, terminalId: 'gnome-terminal', command: "'docker' 'exec'" }),
    ),
    getCommands: vi.fn<() => Promise<TerminalCommands>>(() => Promise.resolve(commands)),
    setGlobalCommands: vi.fn<(next: readonly TerminalCommandDraft[]) => Promise<CommandsResult>>(
      () => Promise.resolve({ ok: true, commands }),
    ),
    setContainerCommands: vi.fn<
      (id: ContainerId, next: readonly TerminalCommandDraft[]) => Promise<CommandsResult>
    >(() => Promise.resolve({ ok: true, commands })),
    containerActivity: vi.fn<(ids: readonly ContainerId[]) => Promise<ContainerActivityMap>>(
      (ids) => Promise.resolve(Object.fromEntries(ids.map((id) => [id, { claude, editor }]))),
    ),
    gitStatus: vi.fn<(ids: readonly (ContainerId | RepositoryId)[]) => Promise<GitStatusMap>>(
      (ids) => Promise.resolve(Object.fromEntries(ids.map((id) => [id, git]))),
    ),
    listBranches: vi.fn<(id: ContainerId) => Promise<BranchListing>>(() =>
      Promise.resolve(branches),
    ),
    // Always succeeds. The REFUSALS are the main process's answer and are
    // tested against the real `canSwitchTo` in the models — a fake that
    // reimplemented them here would be a second copy of the rule, free to
    // disagree with the one that ships.
    switchBranch: vi.fn<(id: ContainerId, branch: string) => Promise<ActionResult>>(() =>
      Promise.resolve({ ok: true }),
    ),
    updateStatus: vi.fn<(force: boolean) => Promise<UpdateStatus>>(() => Promise.resolve(update)),
    dismissUpdate: vi.fn<() => Promise<UpdateStatus>>(() => Promise.resolve(update)),
    setUpdateChecks: vi.fn<(enabled: boolean) => Promise<UpdateStatus>>(() =>
      Promise.resolve(update),
    ),
    setUpdatePrereleases: vi.fn<(enabled: boolean) => Promise<UpdateStatus>>(() =>
      Promise.resolve(update),
    ),
    // All five answer with the SAME status the poll does, so a test that
    // wants to see a download progress has to say so with `options.update`.
    // A fake that invented a `fetching` state would let a ViewModel test pass
    // against a transition the main process never makes.
    downloadUpdate: vi.fn<() => Promise<UpdateStatus>>(() => Promise.resolve(update)),
    installUpdate: vi.fn<() => Promise<UpdateStatus>>(() => Promise.resolve(update)),
  };
}
