import type {
  ClaudeCpuSample,
  ContainerId,
  DevContainer,
  DockerEndpoint,
  DockerEnvironment,
  EndpointProbe,
  EngineSelection,
} from '../../models/index.js';
import {
  ALL_ENGINES,
  cpuSamplesOf,
  engineIdFor,
  parseAttachedEditors,
  parseClaudeProcesses,
  selectionIncludes,
} from '../../models/index.js';
import type { ContainerActivity } from '../../shared/ipc.js';
import type { DockerBackend } from './backend.js';
import { mapContainer, type InspectResponse, type InspectState } from './mapping.js';

/**
 * A backend that serves fixtures instead of talking to a daemon.
 *
 * Enabled with BOXWARDEN_FAKE_DOCKER=1. Two reasons it exists:
 *
 *   1. The UI can be built and demonstrated on a machine with no Docker — and
 *      more to the point, on a machine where Docker is *broken*, which is
 *      exactly when someone is most likely to be looking at this app.
 *   2. The fixtures are real inspect payloads run through the real
 *      `mapContainer`, so the awkward cases have somewhere permanent to live:
 *      an unparseable host path, a container with no workspace folder, a
 *      Windows path, a compose-managed container. Those are the rows most
 *      likely to render badly and least likely to exist on the developer's
 *      own machine.
 *
 * This is a development aid, not a demo mode: it is never reachable in a
 * packaged build unless the variable is set deliberately.
 */

const HOUR = 60 * 60 * 1000;

function fixtures(now: number): InspectResponse[] {
  return [
    {
      Id: 'a1b2c3d4e5f60000000000000000000000000000000000000000000000000001',
      Name: '/vsc-webapp-9f2c1a-uid',
      Created: new Date(now - 26 * HOUR).toISOString(),
      State: {
        Status: 'running',
        StartedAt: new Date(now - 3 * HOUR).toISOString(),
        Health: { Status: 'healthy' },
      },
      Config: {
        Image: 'vsc-webapp-9f2c1a-features',
        WorkingDir: '/workspaces/webapp',
        Labels: {
          'devcontainer.local_folder': '/home/dev/code/webapp',
          'devcontainer.config_file': '/home/dev/code/webapp/.devcontainer/devcontainer.json',
          // Two fragments in the order the spec writes them — a feature, then
          // the devcontainer.json — so the fixture exercises "later wins"
          // rather than only "a user is named". The `docker exec` line the
          // Terminal button shows says `-u vscode` because of this.
          'devcontainer.metadata':
            '[{"id":"ghcr.io/devcontainers/features/common-utils:2","remoteUser":"root"},{"remoteUser":"vscode"}]',
        },
        // A working agent, the Docker Desktop way. The decoy variables beside
        // it are the point of the fixture as much as the socket is: this is
        // the shape of a real environment block, and only SSH_AUTH_SOCK may
        // survive `mapContainer`.
        Env: [
          'PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin',
          'NODE_ENV=development',
          'DATABASE_URL=postgres://app:not-a-real-password@db:5432/app',
          'SSH_AUTH_SOCK=/run/host-services/ssh-auth.sock',
        ],
      },
      Mounts: [
        { Source: '/home/dev/code/webapp', Destination: '/workspaces/webapp' },
        {
          Source: '/run/host-services/ssh-auth.sock',
          Destination: '/run/host-services/ssh-auth.sock',
        },
      ],
      NetworkSettings: {
        Ports: {
          '5173/tcp': [{ HostIp: '0.0.0.0', HostPort: '5173' }],
          '9229/tcp': null,
        },
      },
    },
    {
      Id: 'a1b2c3d4e5f60000000000000000000000000000000000000000000000000002',
      Name: '/vsc-api-service-3d8e77-uid',
      Created: new Date(now - 5 * 24 * HOUR).toISOString(),
      State: {
        Status: 'exited',
        ExitCode: 0,
        StartedAt: new Date(now - 30 * HOUR).toISOString(),
        FinishedAt: new Date(now - 28 * HOUR).toISOString(),
      },
      Config: {
        Image: 'mcr.microsoft.com/devcontainers/go:1.24',
        WorkingDir: '/workspaces/api-service',
        Labels: { 'devcontainer.local_folder': '/home/dev/code/api-service' },
      },
    },
    {
      // Compose-managed, and the whole point of carrying composeProject in the
      // domain: stopping this one leaves its database sibling running.
      Id: 'a1b2c3d4e5f60000000000000000000000000000000000000000000000000003',
      Name: '/platform_devcontainer-app-1',
      Created: new Date(now - 9 * HOUR).toISOString(),
      State: { Status: 'running', StartedAt: new Date(now - 9 * HOUR).toISOString() },
      Config: {
        Image: 'platform_devcontainer-app',
        WorkingDir: '/workspaces/platform',
        Labels: {
          'devcontainer.local_folder': '/home/dev/code/platform',
          'com.docker.compose.project': 'platform_devcontainer',
        },
        // The silent failure, and the reason this feature exists: the compose
        // file exports SSH_AUTH_SOCK and forgets the matching volume, so the
        // container looks configured to every check a user knows how to make
        // and `git push` fails. Left in the compose group on purpose — that is
        // where the mistake is easiest to make and hardest to spot.
        Env: ['SSH_AUTH_SOCK=/ssh-agent', 'POSTGRES_HOST=db'],
      },
      Mounts: [{ Source: '/home/dev/code/platform', Destination: '/workspaces/platform' }],
      NetworkSettings: { Ports: { '8080/tcp': [{ HostIp: '127.0.0.1', HostPort: '18080' }] } },
    },
    {
      // Windows host path, and no WorkingDir — exercises the
      // /workspaces/<basename> fallback and the backslash-aware basename.
      Id: 'a1b2c3d4e5f60000000000000000000000000000000000000000000000000004',
      Name: '/vsc-reporting-tool-be41c9-uid',
      Created: new Date(now - 2 * HOUR).toISOString(),
      State: { Status: 'running', StartedAt: new Date(now - 2 * HOUR).toISOString() },
      Config: {
        Image: 'vsc-reporting-tool-be41c9',
        Labels: { 'devcontainer.local_folder': 'C:\\Users\\dev\\code\\reporting-tool' },
      },
    },
    {
      // Unparseable label. The row must still render, greyed, showing the raw
      // value — a container that silently vanishes from the list is a bug
      // report nobody can act on.
      Id: 'a1b2c3d4e5f60000000000000000000000000000000000000000000000000005',
      Name: '/vsc-legacy-thing-77aa20-uid',
      Created: new Date(now - 40 * 24 * HOUR).toISOString(),
      State: {
        Status: 'exited',
        ExitCode: 137,
        FinishedAt: new Date(now - 12 * HOUR).toISOString(),
      },
      Config: {
        Image: 'vsc-legacy-thing-77aa20',
        Labels: { 'devcontainer.local_folder': 'relative/not/absolute' },
      },
    },
    {
      Id: 'a1b2c3d4e5f60000000000000000000000000000000000000000000000000006',
      Name: '/vsc-infra-scripts-01fe3b-uid',
      Created: new Date(now - 3 * 24 * HOUR).toISOString(),
      State: { Status: 'paused', StartedAt: new Date(now - 20 * HOUR).toISOString() },
      Config: {
        Image: 'mcr.microsoft.com/devcontainers/base:trixie',
        WorkingDir: '/workspaces/infra-scripts',
        // The AMBIGUOUS spelling on purpose: a bare POSIX label that is
        // actually inside a WSL distro. VS Code running in WSL writes it this
        // way, indistinguishable from a native Linux path. Only the mount
        // below reveals the distro — this fixture is what exercises that.
        Labels: { 'devcontainer.local_folder': '/home/dev/infra-scripts' },
      },
      Mounts: [
        { Source: '/run/desktop/mnt/host/wsl/docker-desktop-bind-mounts/Ubuntu/01fe3b' },
        { Source: '/var/run/docker.sock' },
      ],
    },
    {
      // Second member of the compose project above. Its whole reason for
      // existing is to make the grouping visible: stopping `platform` without
      // this one would leave the database running.
      Id: 'a1b2c3d4e5f60000000000000000000000000000000000000000000000000007',
      Name: '/platform_devcontainer-db-1',
      Created: new Date(now - 9 * HOUR).toISOString(),
      State: { Status: 'running', StartedAt: new Date(now - 9 * HOUR).toISOString() },
      Config: {
        Image: 'postgres:17',
        Labels: {
          'devcontainer.local_folder': '/home/dev/code/platform',
          'com.docker.compose.project': 'platform_devcontainer',
        },
      },
      NetworkSettings: { Ports: { '5432/tcp': [{ HostIp: '127.0.0.1', HostPort: '15432' }] } },
    },
    {
      // The repository was deleted and the container was not: Docker keeps
      // listing it, and only the host-folder read can say why it is dead
      // weight. `src/main/git/fake.ts` reports this folder as missing.
      Id: 'a1b2c3d4e5f60000000000000000000000000000000000000000000000000008',
      Name: '/vsc-old-prototype-77aa01-uid',
      Created: new Date(now - 40 * 24 * HOUR).toISOString(),
      State: {
        Status: 'exited',
        ExitCode: 0,
        StartedAt: new Date(now - 22 * 24 * HOUR).toISOString(),
        FinishedAt: new Date(now - 21 * 24 * HOUR).toISOString(),
      },
      Config: {
        Image: 'vsc-old-prototype-77aa01',
        WorkingDir: '/workspaces/old-prototype',
        Labels: { 'devcontainer.local_folder': '/home/dev/code/old-prototype' },
      },
    },
  ];
}

/**
 * THREE engines, not one — and one WSL distro that is missing socat.
 *
 * The fake used to report a single reachable daemon, which meant the engine
 * picker and every WSL advisory were unreachable without a Windows machine in a
 * broken state. Since those are exactly the screens that have to be right for a
 * user whose setup does not work, the fixture now presents the awkward
 * arrangement rather than the tidy one: a Docker Desktop pipe, a podman machine,
 * and a distro holding containers boxwarden cannot see.
 */
const DOCKER_ENDPOINT: DockerEndpoint = {
  transport: { transport: 'unix', socketPath: '/var/run/docker.sock (fake)' },
  origin: { kind: 'manual', label: 'BOXWARDEN_FAKE_DOCKER' },
};

const PODMAN_MACHINE_ENDPOINT: DockerEndpoint = {
  transport: { transport: 'npipe', pipeName: '//./pipe/podman-machine-default (fake)' },
  origin: { kind: 'well-known', runtime: 'podman' },
};

const WSL_ENDPOINT: DockerEndpoint = {
  transport: { transport: 'wsl', distro: 'dev', socketPath: '/run/user/1000/podman/podman.sock' },
  origin: { kind: 'wsl', distro: 'dev', runtime: 'podman' },
};

const FAKE_ENDPOINTS: readonly DockerEndpoint[] = [
  DOCKER_ENDPOINT,
  PODMAN_MACHINE_ENDPOINT,
  WSL_ENDPOINT,
];

const FAKE_PROBES: readonly EndpointProbe[] = [
  {
    ok: true,
    endpoint: DOCKER_ENDPOINT,
    serverVersion: '29.3.1 (fake)',
    apiVersion: '1.51',
    runtime: 'docker-engine',
  },
  {
    ok: true,
    endpoint: PODMAN_MACHINE_ENDPOINT,
    serverVersion: '5.7.0 (fake)',
    apiVersion: '1.44',
    runtime: 'podman',
  },
  {
    ok: true,
    endpoint: WSL_ENDPOINT,
    serverVersion: '5.7.0 (fake)',
    apiVersion: '1.44',
    runtime: 'podman',
  },
];

/**
 * Fake `top` responses, run through the REAL `parseClaudeProcesses` for the
 * same reason the inspect fixtures run through the real `mapContainer`: the
 * awkward cases need somewhere permanent to live, and a fake that returned
 * ready-made `ClaudeStatus` values would exercise none of the parsing this
 * feature is actually made of.
 *
 * Between them these cover every arm of `ClaudeStatus` in `bun run dev:fake`:
 * a single session, two sessions, a Node process that is NOT Claude Code, an
 * ordinary container, and a response the parser cannot read.
 *
 * They now feed `parseAttachedEditors` as well, from the same rows: `webapp`
 * carries a VS Code server AND its extension host, which is the two-processes
 * one-editor case, and `reporting-tool`'s decoy Node process is the false
 * positive both parsers have to refuse.
 */
const FAKE_PROCESS_TABLES: Readonly<Record<string, { Titles: string[]; Processes: string[][] }>> = {
  // webapp — Docker's default `ps -ef` layout, one session.
  a1b2c3d4e5f60000000000000000000000000000000000000000000000000001: {
    Titles: ['UID', 'PID', 'PPID', 'C', 'STIME', 'TTY', 'TIME', 'CMD'],
    Processes: [
      ['node', '1', '0', '0', '09:02', '?', '00:00:00', '/bin/sh -c sleep infinity'],
      [
        'node',
        '412',
        '1',
        '0',
        '10:31',
        'pts/0',
        '00:00:04',
        'node /usr/local/share/npm-global/lib/node_modules/@anthropic-ai/claude-code/cli.js',
      ],
      // A second agent beside it, so the card shows two marks rather than one
      // badge trying to speak for both.
      [
        'node',
        '455',
        '1',
        '0',
        '10:44',
        'pts/1',
        '00:00:01',
        'node /usr/local/share/npm-global/lib/node_modules/@github/copilot/index.js',
      ],
      // A VS Code window attached to this one: the server, plus the extension
      // host that always sits under it. Two processes, ONE editor — which is
      // the case `parseAttachedEditors` has to fold rather than count.
      [
        'node',
        '96',
        '1',
        '0',
        '09:03',
        '?',
        '00:00:07',
        '/home/vscode/.vscode-server/bin/9f2c1ab/node /home/vscode/.vscode-server/bin/9f2c1ab/out/server-main.js --host=127.0.0.1 --port=0',
      ],
      [
        'node',
        '118',
        '96',
        '0',
        '09:03',
        '?',
        '00:00:03',
        '/home/vscode/.vscode-server/bin/9f2c1ab/node --ms-enable-electron-run-as-node /home/vscode/.vscode-server/bin/9f2c1ab/out/bootstrap-fork --type=extensionHost',
      ],
    ],
  },

  // platform-app — Podman's layout (different titles, ELAPSED not STIME), two
  // sessions, one of them started through the wrapper script on PATH.
  a1b2c3d4e5f60000000000000000000000000000000000000000000000000003: {
    Titles: ['USER', 'PID', 'PPID', '%CPU', 'ELAPSED', 'TTY', 'TIME', 'COMMAND'],
    Processes: [
      ['root', '1', '0', '0.000', '9h2m1.0s', '?', '00:00:00', '/usr/bin/sleep infinity'],
      [
        'node',
        '221',
        '1',
        '0.310',
        '1h12m33.0s',
        'pts/0',
        '00:00:11',
        'node /home/node/.claude/local/node_modules/@anthropic-ai/claude-code/cli.js --continue',
      ],
      ['node', '907', '1', '0.020', '4m8.0s', 'pts/1', '00:00:01', '/usr/local/bin/claude'],
      // A tool call running under session 221 — PPID names it. This is the
      // SUBPROCESS arm of the activity signal, and it is the one arm that
      // cannot be produced by advancing a counter, so it lives in the fixture.
      ['node', '944', '221', '0.900', '0m2.0s', '?', '00:00:00', 'bash -lc bun run test'],
    ],
  },

  // reporting-tool — Node, but not Claude Code. The false positive this
  // feature would otherwise ship with.
  a1b2c3d4e5f60000000000000000000000000000000000000000000000000004: {
    Titles: ['UID', 'PID', 'PPID', 'C', 'STIME', 'TTY', 'TIME', 'CMD'],
    Processes: [
      ['node', '1', '0', '0', '11:40', '?', '00:00:02', 'node /workspaces/claude-notes/server.js'],
      ['node', '55', '1', '0', '11:40', '?', '00:00:00', 'npm run watch'],
    ],
  },

  // infra-scripts — a response the parser cannot read, so the "could not tell"
  // badge is visible in dev instead of only in a test.
  a1b2c3d4e5f60000000000000000000000000000000000000000000000000006: {
    Titles: [],
    Processes: [],
  },
};

/** Anything else that is live: an ordinary process table with no session in it. */
const FAKE_QUIET_TABLE = {
  Titles: ['UID', 'PID', 'PPID', 'C', 'STIME', 'TTY', 'TIME', 'CMD'],
  Processes: [['postgres', '1', '0', '0', '09:02', '?', '00:00:01', 'postgres']],
};

/**
 * The session whose CPU counter climbs, and by how much per poll.
 *
 * The activity signal is a DELTA, so a fixture table that never changes reports
 * `unknown` forever and the feature is invisible in `dev:fake` — which is the
 * one place it can be looked at without a daemon. Advancing exactly one
 * session's counter is what puts `working` on one card and leaves `idle` on the
 * others, so both arms are on screen at once and the difference is visible
 * rather than described.
 */
const FAKE_BUSY_CONTAINER =
  'a1b2c3d4e5f60000000000000000000000000000000000000000000000000001' as const;
const FAKE_BUSY_PID = '412';
const FAKE_CPU_STEP_SECONDS = 3;

/** `HH:MM:SS`, which is the shape both engines print in the TIME column. */
function formatCpuTime(seconds: number): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${pad(Math.floor(seconds / 3_600))}:${pad(Math.floor((seconds % 3_600) / 60))}:${pad(seconds % 60)}`;
}

/**
 * The table for one container, with the busy session's CPU counter wound
 * forward by however many polls have happened.
 *
 * Rewritten rather than mutated: `FAKE_PROCESS_TABLES` is a module constant and
 * a fixture that edited itself in place would drift further from the real
 * response on every poll, which is the opposite of what a fixture is for.
 */
function tableAtPoll(
  id: string,
  poll: number,
): { readonly Titles: string[]; readonly Processes: string[][] } {
  const table = FAKE_PROCESS_TABLES[id] ?? FAKE_QUIET_TABLE;
  if (id !== FAKE_BUSY_CONTAINER) return table;

  const time = table.Titles.indexOf('TIME');
  const pid = table.Titles.indexOf('PID');
  if (time === -1 || pid === -1) return table;

  return {
    Titles: table.Titles,
    Processes: table.Processes.map((row) =>
      row[pid] === FAKE_BUSY_PID
        ? row.map((cell, index) =>
            index === time ? formatCpuTime(4 + poll * FAKE_CPU_STEP_SECONDS) : cell,
          )
        : row,
    ),
  };
}

export class FakeDockerBackend implements DockerBackend {
  #containers: InspectResponse[];
  #selection: EngineSelection = ALL_ENGINES;

  /** How many activity polls have happened, so the busy session's CPU can climb. */
  #poll = 0;

  /** The same per-container CPU memory the real backend keeps, for the same reason. */
  readonly #cpuSamples = new Map<ContainerId, readonly ClaudeCpuSample[]>();

  constructor(now: number = Date.now()) {
    this.#containers = fixtures(now);
  }

  selection(): EngineSelection {
    return this.#selection;
  }

  select(selection: EngineSelection): void {
    this.#selection = selection;
  }

  probe(): Promise<DockerEnvironment> {
    const selected = FAKE_PROBES.find((probe) =>
      selectionIncludes(this.#selection, probe.endpoint.transport),
    );
    const api: EndpointProbe = selected ?? {
      ok: true,
      endpoint: DOCKER_ENDPOINT,
      serverVersion: '29.3.1 (fake)',
      apiVersion: '1.51',
      runtime: 'docker-engine',
    };

    return Promise.resolve({
      api,
      cli: { ok: true, binaryPath: '/usr/bin/docker (fake)', version: '29.3.1' },
      devcontainer: {
        ok: true,
        binaryPath: '/usr/local/bin/devcontainer (fake)',
        version: '0.88.0',
      },
      attempts: FAKE_PROBES,
      // A distro with podman in it and no relay — the case that renders as a
      // silently short container list on a real machine.
      wsl: {
        kind: 'ready',
        distros: [
          {
            distro: 'dev',
            hasSocat: true,
            hasPodman: true,
            socketPath: '/run/user/1000/podman/podman.sock',
          },
          { distro: 'legacy-ubuntu', hasSocat: false, hasPodman: true },
        ],
      },
    });
  }

  listDevContainers(): Promise<readonly DevContainer[]> {
    const mapped = this.#containers
      // Round-robin across the fake engines, so switching the picker visibly
      // changes the list instead of being a setting with no observable effect.
      .filter((_container, index) => {
        const endpoint = FAKE_ENDPOINTS[index % FAKE_ENDPOINTS.length];
        return endpoint !== undefined && selectionIncludes(this.#selection, endpoint.transport);
      })
      .map(mapContainer)
      .filter((value): value is DevContainer => value !== undefined)
      .sort((a, b) => {
        const rank = (c: DevContainer) => (c.runtime.state === 'running' ? 0 : 1);
        return rank(a) - rank(b) || a.name.localeCompare(b.name);
      });
    return Promise.resolve(mapped);
  }

  /** The ids the picker offers, for anyone reading this fixture to write a test. */
  static engineIds(): readonly string[] {
    return FAKE_ENDPOINTS.map((endpoint) => engineIdFor(endpoint.transport));
  }

  /**
   * The same round-robin `listDevContainers` filters by, so a fixture container
   * reports the engine it appears to have come from.
   *
   * Worth mirroring rather than always answering DOCKER_ENDPOINT: it puts a
   * `wsl.exe -d dev --` command line in front of anyone running the fake on
   * Linux, which is the arm of `containerExecArgv` least likely to be looked at
   * otherwise. The socket paths say "(fake)" out loud for the same reason they
   * do above — that string reaches the command line the terminal shows.
   */
  endpointFor(id: ContainerId): DockerEndpoint | undefined {
    const index = this.#containers.findIndex((container) => container.Id === id);
    return index === -1 ? undefined : FAKE_ENDPOINTS[index % FAKE_ENDPOINTS.length];
  }

  /** Mutates the fixture so the UI's optimistic update has something real to land on. */
  start(id: ContainerId): Promise<void> {
    return this.#transition(id, {
      Status: 'running',
      StartedAt: new Date().toISOString(),
    });
  }

  stop(id: ContainerId): Promise<void> {
    return this.#transition(id, {
      Status: 'exited',
      ExitCode: 0,
      FinishedAt: new Date().toISOString(),
    });
  }

  /** 137 = 128 + SIGKILL, the exit code a real kill leaves behind. */
  kill(id: ContainerId): Promise<void> {
    return this.#transition(id, {
      Status: 'exited',
      ExitCode: 137,
      FinishedAt: new Date().toISOString(),
    });
  }

  /** Refuses a live container the way the engine does, so the UI's guard is exercised. */
  remove(id: ContainerId): Promise<void> {
    const existing = this.#containers.find((container) => container.Id === id);
    if (existing === undefined) return Promise.reject(new Error(`No such container: ${id}`));
    const state = existing.State?.Status;
    if (state === 'running' || state === 'paused') {
      return Promise.reject(
        new Error(
          'cannot remove container: container is running: stop the container before removing',
        ),
      );
    }
    this.#containers = this.#containers.filter((container) => container.Id !== id);
    return Promise.resolve();
  }

  containerActivity(
    ids: readonly ContainerId[],
  ): Promise<ReadonlyMap<ContainerId, ContainerActivity>> {
    const statuses = new Map<ContainerId, ContainerActivity>();

    for (const id of ids) {
      const fixture = this.#containers.find((container) => container.Id === id);
      const state = fixture?.State?.Status;

      // `top` only answers for a live container, and the fake has to be honest
      // about that or the badge's most common arm never gets exercised.
      if (state !== 'running' && state !== 'paused') {
        statuses.set(id, {
          claude: { kind: 'not-applicable' },
          editor: { kind: 'not-applicable' },
        });
        continue;
      }

      // Both parsers over one fixture table, exactly as the real backend runs
      // them over one `top` response — including the CPU baseline, so the
      // activity arms fold here through the same code that ships.
      const table = tableAtPoll(id, this.#poll);
      const claude = parseClaudeProcesses(
        table.Titles,
        table.Processes,
        this.#cpuSamples.get(id) ?? [],
      );
      this.#cpuSamples.set(id, cpuSamplesOf(claude));

      statuses.set(id, {
        claude,
        editor: parseAttachedEditors(table.Titles, table.Processes),
      });
    }

    this.#poll += 1;
    return Promise.resolve(statuses);
  }

  #transition(id: ContainerId, state: InspectState): Promise<void> {
    const index = this.#containers.findIndex((c) => c.Id === id);
    if (index === -1) return Promise.reject(new Error(`No such container: ${id}`));
    const existing = this.#containers[index];
    if (existing === undefined) return Promise.reject(new Error(`No such container: ${id}`));
    this.#containers[index] = { ...existing, State: state };
    return Promise.resolve();
  }
}
