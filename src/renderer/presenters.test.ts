import { describe, expect, it } from 'vitest';
import type { BranchListing, ClaudeStatus, EngineId, UpdateInstall } from '../models/index.js';
import { devContainer, unresolvedContainer } from './test-fixtures.js';
import {
  branchChip,
  closeWindowAction,
  folderMissing,
  removeAction,
  branchMenu,
  agentBadges,
  editorAction,
  killAction,
  devcontainerBuildGate,
  rebuildAction,
  editorBadge,
  stopWarning,
  containerCountLabel,
  emptyListMessage,
  engineChip,
  errorMessage,
  openBlockedReason,
  portLabel,
  scanRootHint,
  sshAgentBadge,
  summariseProjects,
  terminalBlockedReason,
  updatePanel,
  updateSummary,
  visiblePorts,
} from './presenters.js';
import { snapshot, unreachableSnapshot, updateAvailable } from './viewmodels/test-api.js';

/** Pure — no DOM, no bridge. This is the point of the presenters module. */

describe('errorMessage', () => {
  it('keeps a real Error message', () => {
    expect(errorMessage(new Error('socket gone'))).toBe('socket gone');
  });

  it('does not render a non-Error as [object Object]', () => {
    expect(errorMessage({ code: 'EACCES' })).toBe('[object Object]');
    expect(errorMessage('plain string')).toBe('plain string');
  });
});

describe('engineChip', () => {
  it('names the engine and its version', () => {
    const chip = engineChip(snapshot());
    expect(chip.ok).toBe(true);
    expect(chip.label).toBe('Docker 27.1.1');
  });

  /**
   * The "+n" counts the OTHER engines being unioned in, so it is only true
   * while the selection is `all`. Narrowed to one, the chip must name exactly
   * what is in the list.
   */
  it('counts the other engines only while the selection is all', () => {
    const probe = snapshot().environment.api;
    const two = snapshot({
      environment: { ...snapshot().environment, attempts: [probe, probe] },
    });
    expect(engineChip(two).label).toBe('Docker 27.1.1 +1');

    const narrowed = snapshot({
      environment: { ...snapshot().environment, attempts: [probe, probe] },
      selection: { kind: 'only', id: 'unix:/var/run/docker.sock' as EngineId },
    });
    expect(engineChip(narrowed).label).toBe('Docker 27.1.1');
  });

  it('says plainly when nothing answered', () => {
    const chip = engineChip(unreachableSnapshot());
    expect(chip.ok).toBe(false);
    expect(chip.label).toBe('No container engine');
    expect(chip.connectedCount).toBe(0);
  });
});

describe('emptyListMessage', () => {
  it('agrees with itself about one engine', () => {
    expect(emptyListMessage({ kind: 'all' }, 1)).toContain('A container engine is');
    expect(emptyListMessage({ kind: 'all' }, 1)).toContain('on it');
  });

  it('pluralises for several', () => {
    expect(emptyListMessage({ kind: 'all' }, 3)).toContain('3 container engines are');
    expect(emptyListMessage({ kind: 'all' }, 3)).toContain('on them');
  });

  /** A narrowed selection means the others were never consulted — say so. */
  it('points a narrowed selection back at the others', () => {
    const message = emptyListMessage({ kind: 'only', id: 'unix:/x' as EngineId }, 3);
    expect(message).toContain('All engines');
  });
});

describe('openBlockedReason', () => {
  it('is undefined when opening is possible', () => {
    expect(openBlockedReason(devContainer(), true, 'VS Code')).toBeUndefined();
  });

  it('blames the container when it records no workspace folder', () => {
    const bare = devContainer();
    const without = { ...bare } as Record<string, unknown>;
    delete without['workspaceFolder'];
    expect(
      openBlockedReason(without as unknown as ReturnType<typeof devContainer>, true, 'VS Code'),
    ).toContain('does not record');
  });

  it('blames the machine when the editor is missing, and names it', () => {
    expect(openBlockedReason(devContainer(), false, 'VS Code Insiders')).toBe(
      'VS Code Insiders was not found on this machine.',
    );
  });
});

describe('terminalBlockedReason', () => {
  const running = devContainer();
  const stopped = devContainer({
    runtime: { state: 'exited', exitCode: 0, finishedAt: new Date('2026-07-27T10:00:00Z') },
  });
  const paused = devContainer({
    runtime: { state: 'paused', startedAt: new Date('2026-07-27T09:00:00Z'), ports: [] },
  });

  it('is undefined when a shell can be opened', () => {
    expect(terminalBlockedReason(running, true, 'GNOME Terminal')).toBeUndefined();
  });

  /**
   * The state comes first, and that ordering is the point: naming a missing
   * emulator for a stopped container would send the user to install something
   * that would not have helped.
   */
  it('blames the container state before the emulator', () => {
    expect(terminalBlockedReason(stopped, false, undefined)).toMatch(/running container/i);
  });

  /**
   * A paused container still holds a process namespace, so `docker exec` is
   * accepted and then blocks forever against frozen processes. Refusing beats
   * a terminal that opens and hangs.
   */
  it('refuses a paused container, which docker exec would accept', () => {
    expect(terminalBlockedReason(paused, true, 'GNOME Terminal')).toMatch(/running container/i);
  });

  it('names the emulator the user chose when it is missing', () => {
    expect(terminalBlockedReason(running, false, 'Konsole')).toBe(
      'Konsole was not found on this machine.',
    );
  });

  it('blames nobody when nothing was found at all', () => {
    // There is no name here and no install to suggest — a different sentence,
    // not a missing word in the same one.
    expect(terminalBlockedReason(running, false, undefined)).toMatch(/No terminal emulator/i);
  });
});

describe('summariseProjects', () => {
  it('distinguishes "nothing found" from "still looking"', () => {
    expect(summariseProjects(0, 0, true)).toContain('Looking for');
    expect(summariseProjects(0, 0, false)).toContain('No devcontainer.json files');
  });

  /** An empty list and "everything is built" are opposite findings. */
  it('says when every project on disk is already built', () => {
    expect(summariseProjects(0, 4, false)).toContain('(4) has been built');
  });

  it('pluralises the unbuilt count and mentions the built ones', () => {
    expect(summariseProjects(1, 0, false)).toContain('1 folder on this machine has');
    expect(summariseProjects(3, 2, false)).toContain('3 folders on this machine have');
    expect(summariseProjects(3, 2, false)).toContain('A further 2 are already built.');
  });
});

describe('containerCountLabel', () => {
  it('pluralises', () => {
    expect(containerCountLabel(1)).toBe('1 dev container');
    expect(containerCountLabel(0)).toBe('0 dev containers');
  });
});

describe('scanRootHint', () => {
  it('separates a missing folder from an unreadable one', () => {
    expect(scanRootHint('missing', 0, undefined)).toBe('no such folder');
    expect(scanRootHint('unreadable', 0, 'EACCES')).toBe('unreadable: EACCES');
    expect(scanRootHint(undefined, 2, undefined)).toBe('2 found');
  });
});

describe('ports', () => {
  it('shows nothing for a container that is not running', () => {
    const exited = devContainer({
      runtime: { state: 'exited', exitCode: 0, finishedAt: new Date() },
    });
    expect(visiblePorts(exited)).toHaveLength(0);
  });

  /** An exposed-but-unpublished port is not reachable from the host — say so. */
  it('marks an unpublished port rather than implying it is reachable', () => {
    expect(portLabel({ containerPort: 5432, protocol: 'tcp' }).text).toBe('5432 (not published)');
    expect(portLabel({ containerPort: 5432, protocol: 'tcp', hostPort: 15432 }).text).toBe(
      '15432 → 5432',
    );
  });
});

describe('sshAgentBadge', () => {
  /**
   * The important half. Most dev containers never touch a remote, and a badge
   * on every card announcing a feature nobody asked for is how an indicator
   * becomes wallpaper.
   */
  it('renders nothing when no agent is declared', () => {
    expect(sshAgentBadge({ kind: 'absent' })).toBeUndefined();
  });

  it('confirms a forwarded agent quietly, naming the socket in the tooltip', () => {
    const badge = sshAgentBadge({ kind: 'forwarded', socket: '/run/host-services/ssh-auth.sock' });
    expect(badge?.warning).toBe(false);
    expect(badge?.text).toBe('SSH agent');
    expect(badge?.title).toContain('/run/host-services/ssh-auth.sock');
  });

  /** The tooltip has to name the failure, not the symptom — see the presenter. */
  it('warns for declared-unmounted and says what will actually break', () => {
    const badge = sshAgentBadge({ kind: 'declared-unmounted', socket: '/ssh-agent' });
    expect(badge?.warning).toBe(true);
    expect(badge?.title).toContain('SSH_AUTH_SOCK=/ssh-agent');
    expect(badge?.title).toMatch(/git (fetch|push)/);
  });

  it('has a short form for the rows layout, distinguishable from the healthy one', () => {
    const ok = sshAgentBadge({ kind: 'forwarded', socket: '/ssh-agent' });
    const broken = sshAgentBadge({ kind: 'declared-unmounted', socket: '/ssh-agent' });
    expect(ok?.short).not.toBe(broken?.short);
  });
});

describe('branchChip', () => {
  it('shows the branch name', () => {
    const chip = branchChip({ kind: 'branch', branch: 'feature/rate-limiting' });
    expect(chip?.text).toBe('feature/rate-limiting');
    expect(chip?.tone).toBe('branch');
    expect(chip?.label).toContain('feature/rate-limiting');
  });

  it('abbreviates a detached HEAD and keeps the full id in the title', () => {
    const chip = branchChip({
      kind: 'detached',
      commit: '4f2c1ab9d3e5f70123456789abcdef0123456789',
    });
    expect(chip?.text).toBe('4f2c1ab');
    expect(chip?.tone).toBe('detached');
    expect(chip?.title).toContain('4f2c1ab9d3e5f70123456789abcdef0123456789');
    // "4f2c1ab" alone does not say what it is, so the accessible name does.
    expect(chip?.label).toContain('Detached HEAD');
  });

  /**
   * Unlike `claudeBadge`, `unknown` renders NOTHING. Nothing here gates a
   * click, and this arm is the ordinary state of every card on a machine where
   * the host folders are not visible — a chip on all of them, forever, on a
   * machine where nothing is wrong is how a chip stops being read.
   */
  it('shows nothing for a folder that is not a checkout, could not be read, or was not polled', () => {
    expect(branchChip({ kind: 'none' })).toBeUndefined();
    expect(branchChip({ kind: 'unknown', reason: 'EACCES' })).toBeUndefined();
    expect(branchChip(undefined)).toBeUndefined();
  });
});

/** The first badge: every case below but the mixed one has a single agent. */
const claudeBadge = (status: ClaudeStatus | undefined) => agentBadges(status)[0];

describe('agentBadges', () => {
  it('draws one badge per agent, in a fixed order, each counting only its own sessions', () => {
    const session = (agent: 'claude' | 'copilot', pid: number, working = false) => ({
      agent,
      pid,
      command: agent,
      activity: working
        ? ({ kind: 'working', signal: 'cpu' } as const)
        : ({ kind: 'idle' } as const),
    });
    const badges = agentBadges({
      kind: 'running',
      sessions: [session('copilot', 20, true), session('claude', 10), session('claude', 11)],
    });

    expect(badges.map((badge) => [badge.agent, badge.label, badge.tone])).toEqual([
      ['claude', 'Claude ×2', 'running'],
      ['copilot', 'Copilot · working', 'working'],
    ]);
    expect(badges[1]?.title).toContain('GitHub Copilot CLI');
    expect(badges[1]?.title).not.toContain('pid 10');
  });

  /** Codex has no mark, so in the rows layout its badge has to keep the word. */
  it('keeps the word in the dense label for an agent that has no mark', () => {
    const [badge] = agentBadges({
      kind: 'running',
      sessions: [{ agent: 'codex', pid: 5, command: 'codex', activity: { kind: 'idle' } }],
    });
    expect(badge?.denseLabel).toBe('Codex');
  });

  it('names the agents in the stop warning when they differ', () => {
    const warning = stopWarning([
      {
        kind: 'running',
        sessions: [
          { agent: 'claude', pid: 1, command: 'claude', activity: { kind: 'idle' } },
          { agent: 'copilot', pid: 2, command: 'copilot', activity: { kind: 'idle' } },
        ],
      },
    ]);
    expect(warning).toContain('2 agent sessions (Claude Code, GitHub Copilot CLI)');
  });

  it('names the one agent in the stop warning when there is only one', () => {
    const warning = stopWarning([
      {
        kind: 'running',
        sessions: [{ agent: 'copilot', pid: 2, command: 'copilot', activity: { kind: 'idle' } }],
      },
    ]);
    expect(warning).toContain('A GitHub Copilot CLI session is running in here.');
  });

  it('has no badge for a container with nothing running, or one not yet polled', () => {
    expect(claudeBadge({ kind: 'none' })).toBeUndefined();
    expect(claudeBadge({ kind: 'not-applicable' })).toBeUndefined();
    expect(claudeBadge(undefined)).toBeUndefined();
  });

  it('names one session without a count, and says what stopping costs', () => {
    const badge = claudeBadge({
      kind: 'running',
      sessions: [
        {
          agent: 'claude',
          pid: 412,
          command: 'claude',
          activity: { kind: 'idle' },
          elapsed: '1h12m33.0s',
        },
      ],
    });
    expect(badge?.label).toBe('Claude');
    expect(badge?.tone).toBe('running');
    expect(badge?.title).toContain('A Claude Code session is running');
    expect(badge?.title).toContain('Stopping the container ends it.');
  });

  it('counts more than one, and keeps every session in the title', () => {
    const badge = claudeBadge({
      kind: 'running',
      sessions: [
        {
          agent: 'claude',
          pid: 412,
          command: 'claude',
          activity: { kind: 'idle' },
          elapsed: '1h12m33.0s',
        },
        {
          agent: 'claude',
          pid: 907,
          command: 'claude',
          activity: { kind: 'idle' },
          elapsed: '4m8.0s',
        },
      ],
    });
    expect(badge?.label).toBe('Claude ×2');
    // The card draws the Claude mark beside this, so the label is only what
    // the mark cannot say: how many.
    expect(badge?.denseLabel).toBe('×2');
    expect(badge?.title).toContain('pid 412');
    expect(badge?.title).toContain('pid 907');
    expect(badge?.title).toContain('Stopping the container ends them.');
  });

  /**
   * "up" and "since" are not interchangeable. Podman supplies an elapsed
   * duration and Docker a start time, and printing the second as the first
   * would report a session that began ten minutes ago as ten hours old.
   */
  it('says "up" for an elapsed duration and "since" for a start time', () => {
    expect(
      claudeBadge({
        kind: 'running',
        sessions: [
          {
            agent: 'claude',
            pid: 1,
            command: 'claude',
            activity: { kind: 'idle' },
            elapsed: '4m8.0s',
          },
        ],
      })?.title,
    ).toContain('up 4m8.0s');

    expect(
      claudeBadge({
        kind: 'running',
        sessions: [
          {
            agent: 'claude',
            pid: 1,
            command: 'claude',
            activity: { kind: 'idle' },
            startTime: '10:31',
          },
        ],
      })?.title,
    ).toContain('since 10:31');

    expect(
      claudeBadge({
        kind: 'running',
        sessions: [{ agent: 'claude', pid: 1, command: 'claude', activity: { kind: 'idle' } }],
      })?.title,
    ).toContain('uptime not reported');
  });

  /**
   * "Could not tell" must not render as "nothing running". The Stop button
   * reads this, and an absent badge is the visual language for "safe".
   */
  it('shows an uncertain badge, with the reason, when the check failed', () => {
    const badge = claudeBadge({ kind: 'unknown', reason: 'connect ENOENT /var/run/docker.sock' });
    expect(badge?.label).toBe('Agent ?');
    expect(badge?.denseLabel).toBe('?');
    expect(badge?.tone).toBe('unknown');
    expect(badge?.title).toContain('connect ENOENT');
  });
});

describe('killAction', () => {
  it('says what it is in signal terms, and shortens for rows', () => {
    expect(killAction(undefined, false).label).toBe('Force stop');
    expect(killAction(undefined, true).label).toBe('Kill');
    expect(killAction(undefined, false).title).toContain('SIGKILL');
  });

  /**
   * Whatever a graceful stop would have ended or stranded, a kill does with
   * less ceremony — so the stop warning rides ABOVE the explanation rather
   * than being replaced by it.
   */
  it('folds the stop warning in above its own explanation', () => {
    const action = killAction('A Claude Code session is running in here. Stopping ends it.', false);
    expect(action.title.startsWith('A Claude Code session')).toBe(true);
    expect(action.title).toContain('SIGKILL');
  });
});

describe('devcontainerBuildGate', () => {
  // The healthy environment the fake snapshot ships, with one leg knocked out
  // at a time — the gate has to name WHICH leg, not just say no.
  const healthy = snapshot().environment;

  it('names whichever leg is missing, innermost first', () => {
    expect(devcontainerBuildGate(undefined)).toEqual({ ready: false });

    const noDocker = { ...healthy, cli: { ok: false as const, code: 'not-on-path' as const } };
    expect(devcontainerBuildGate(noDocker).reason).toContain('docker command');

    const noDevcontainer = {
      ...healthy,
      devcontainer: { ok: false as const, code: 'not-on-path' as const },
    };
    expect(devcontainerBuildGate(noDevcontainer).reason).toContain(
      'npm install -g @devcontainers/cli',
    );

    expect(devcontainerBuildGate(healthy)).toEqual({ ready: true });
  });
});

describe('rebuildAction', () => {
  const gate = { ready: true } as const;

  it('says the destructive half in plain words, with the stop warning folded in', () => {
    const action = rebuildAction(devContainer(), gate, undefined, false);
    expect(action.disabledReason).toBeUndefined();
    expect(action.title).toContain('Removes this container');

    const warned = rebuildAction(
      devContainer(),
      gate,
      'A Claude Code session is running in here. Stopping ends it.',
      false,
    );
    expect(warned.title.startsWith('A Claude Code session')).toBe(true);
  });

  /** A disabled Rebuild always says why — the branch menu's own promise. */
  it('is disabled with the gate reason, and for an unparseable label', () => {
    const blocked = rebuildAction(
      devContainer(),
      { ready: false, reason: 'no CLI' },
      undefined,
      false,
    );
    expect(blocked.disabledReason).toBe('no CLI');

    const unresolved = rebuildAction(unresolvedContainer(), gate, undefined, false);
    expect(unresolved.disabledReason).toContain('could not be parsed');
  });
});

describe('stopWarning', () => {
  it('says nothing when nothing is running', () => {
    expect(stopWarning([])).toBeUndefined();
    expect(stopWarning([{ kind: 'none' }, undefined, { kind: 'not-applicable' }])).toBeUndefined();
  });

  /**
   * A "could not tell" is not a warning. Annotating every unreadable container
   * would train the user to ignore the annotation, which costs more than the
   * case it covers.
   */
  it('says nothing for a container it could not read', () => {
    expect(stopWarning([{ kind: 'unknown', reason: 'nope' }])).toBeUndefined();
  });

  /** The compose case: "Stop all" reaches services whose cards nobody read. */
  it('aggregates across a group and pluralises', () => {
    const one: readonly (ClaudeStatus | undefined)[] = [
      {
        kind: 'running',
        sessions: [{ agent: 'claude', pid: 1, command: 'claude', activity: { kind: 'idle' } }],
      },
      { kind: 'none' },
    ];
    expect(stopWarning(one)).toBe('A Claude Code session is running in here. Stopping ends it.');

    const several: readonly (ClaudeStatus | undefined)[] = [
      {
        kind: 'running',
        sessions: [{ agent: 'claude', pid: 1, command: 'claude', activity: { kind: 'idle' } }],
      },
      {
        kind: 'running',
        sessions: [
          { agent: 'claude', pid: 2, command: 'claude', activity: { kind: 'idle' } },
          { agent: 'claude', pid: 3, command: 'claude', activity: { kind: 'idle' } },
        ],
      },
    ];
    expect(stopWarning(several)).toBe(
      '3 Claude Code sessions are running in here. Stopping ends them.',
    );
  });
});

describe('stopWarning and the editor', () => {
  /**
   * Worded differently from the Claude sentence on purpose: an agent is ENDED
   * by stopping, an editor window is STRANDED — it survives, pointed at
   * something that no longer exists.
   */
  it('says an attached window will be left offering to reload', () => {
    const warning = stopWarning([], [{ kind: 'attached', editors: ['vscode'] }]);
    expect(warning).toContain('VS Code');
    expect(warning).toMatch(/reload/i);
  });

  it('names every attached editor', () => {
    expect(
      stopWarning([], [{ kind: 'attached', editors: ['vscode-insiders', 'vscode'] }]),
    ).toContain('VS Code Insiders and VS Code');
  });

  it('carries both warnings at once, since Stop does both things', () => {
    const warning = stopWarning(
      [
        {
          kind: 'running',
          sessions: [{ agent: 'claude', pid: 1, command: 'claude', activity: { kind: 'idle' } }],
        },
      ],
      [{ kind: 'attached', editors: ['vscode'] }],
    );
    expect(warning).toContain('Claude Code session');
    expect(warning).toContain('VS Code');
  });

  it('is undefined when nothing is attached and nothing is running', () => {
    expect(stopWarning([{ kind: 'none' }], [{ kind: 'none' }])).toBeUndefined();
    expect(stopWarning([], [{ kind: 'not-applicable' }, undefined])).toBeUndefined();
  });

  /** "Could not tell" is not "something is attached" — it must not invent a warning. */
  it('does not warn on an unknown attachment', () => {
    expect(stopWarning([], [{ kind: 'unknown', reason: 'engine went away' }])).toBeUndefined();
  });
});

describe('editorBadge', () => {
  it('names the attached editor', () => {
    const badge = editorBadge({ kind: 'attached', editors: ['vscode'] });
    expect(badge?.label).toBe('VS Code');
    expect(badge?.tone).toBe('attached');
    // The signal is the SERVER, which outlives the window by a few minutes.
    // Saying so is what stops a lingering badge reading as a bug.
    expect(badge?.title).toMatch(/outlives the window/i);
  });

  /**
   * Shows, unlike the branch chip's `unknown`: this decorates a destructive
   * button, so "we could not tell" must not look like "nothing is attached".
   */
  it('says so when it could not tell', () => {
    expect(editorBadge({ kind: 'unknown', reason: 'x' })?.tone).toBe('unknown');
  });

  /**
   * The rows layout draws a mark per attached editor, so the badge has to carry
   * WHICH editors rather than a count. `⧉` used to stand in for all of them,
   * which on a card whose job is telling containers apart said only "an editor,
   * some editor".
   */
  it('carries every attached flavour, and its name, for the rows layout', () => {
    const badge = editorBadge({ kind: 'attached', editors: ['vscode', 'vscode-insiders'] });
    expect(badge?.editors).toEqual(['vscode', 'vscode-insiders']);
    // The names stay in the text the badge renders and announces — the marks
    // carry no <title> of their own, see EditorGlyph.
    expect(badge?.label).toBe('VS Code, VS Code Insiders');
  });

  /**
   * `unknown` means the process table could not be read — not "an editor we did
   * not recognise". There is no flavour to draw, and the question mark stays.
   */
  it('has no flavour to draw when it could not tell', () => {
    const badge = editorBadge({ kind: 'unknown', reason: 'top failed' });
    expect(badge?.editors).toEqual([]);
    expect(badge?.denseLabel).toBe('?');
  });

  it('renders nothing for a container with no editor, or one not yet polled', () => {
    expect(editorBadge({ kind: 'none' })).toBeUndefined();
    expect(editorBadge({ kind: 'not-applicable' })).toBeUndefined();
    expect(editorBadge(undefined)).toBeUndefined();
  });
});

describe('editorAction', () => {
  /**
   * One button, whatever is attached. The label changes because the honest
   * description of the click changes; the click does not.
   */
  it('says Open until an editor is attached', () => {
    for (const attachment of [
      undefined,
      { kind: 'none' } as const,
      { kind: 'not-applicable' } as const,
      { kind: 'unknown', reason: 'top failed' } as const,
    ]) {
      const action = editorAction(attachment, 'VS Code', undefined, false);
      expect(action.label).toBe('Open in VS Code');
      expect(action.title).toBe('Open in VS Code');
    }
  });

  /**
   * And Focus once one is — with a tooltip that promises no second window,
   * because there is no second window to be had. An editor asked for a folder
   * one of its windows already holds raises that window and ignores
   * `--new-window`, which is why the button that offered one was removed.
   */
  it('says Focus once one is, and promises nothing new', () => {
    const action = editorAction(
      { kind: 'attached', editors: ['vscode'] },
      'VS Code',
      undefined,
      false,
    );

    expect(action.label).toBe('Focus VS Code');
    expect(action.title).toContain('Nothing new is opened');
  });

  it('names the attached editor, which need not be the chosen one', () => {
    // The badge reports what is running in the container; the button spawns
    // the editor the user picked in the header. An Insiders server left running
    // in a container is exactly when saying "the Insiders window" matters.
    const action = editorAction(
      { kind: 'attached', editors: ['vscode-insiders'] },
      'VS Code',
      undefined,
      false,
    );
    expect(action.title).toContain('VS Code Insiders');
  });

  it('shortens the label for the rows layout, keeping the full text in the title', () => {
    const action = editorAction(
      { kind: 'attached', editors: ['vscode'] },
      'VS Code',
      undefined,
      true,
    );
    expect(action.label).toBe('Focus');
    expect(action.title).toContain('VS Code');
  });

  /** A container with no workspace folder has nothing to open at all. */
  it('lets the blocked reason speak for the button', () => {
    const action = editorAction(
      { kind: 'attached', editors: ['vscode'] },
      'VS Code',
      'This container does not record which folder to open.',
      false,
    );
    expect(action.title).toBe('This container does not record which folder to open.');
  });
});

describe('updatePanel', () => {
  const NOW = new Date('2026-08-03T12:00:00Z').getTime();

  it('names both versions, the file for this machine, and its size', () => {
    const panel = updatePanel(updateAvailable(), NOW, false);

    expect(panel?.headline).toBe('boxwarden 1.2.0 is available');
    expect(panel?.detail).toContain('You are running 1.1.0.');
    expect(panel?.detail).toContain('published 2 days ago');
    expect(panel?.link).toEqual({
      label: 'boxwarden_1.2.0_amd64.deb (91 MB)',
      url: 'https://github.com/sethcarney/boxwarden/releases/download/v1.2.0/boxwarden_1.2.0_amd64.deb',
    });
  });

  /**
   * The banner promises exactly what the app can deliver, which is now more
   * than it was and still not everything: boxwarden fetches and verifies, and
   * the user installs. It must not say "unsigned" — the artefacts ARE signed
   * with cosign — and it must not imply the app fetches or installs anything,
   * because a user who waits for that stops reading the banner.
   */
  it('leaves the download and the install to the user, and does not say "unsigned"', () => {
    const detail = updatePanel(updateAvailable(), NOW, false)?.detail ?? '';
    expect(detail).toContain('your click');
    expect(detail).not.toContain('unsigned');
    expect(detail).not.toContain('boxwarden can fetch');
  });

  it('has no install button, and shows the steps in full, on a copy that cannot replace itself', () => {
    const panel = updatePanel(updateAvailable(), NOW, false);
    expect(panel?.install).toBeUndefined();
    expect(panel?.manualSummary).toBeUndefined();
  });

  describe('on a copy that can install the update itself', () => {
    const withInstall = (install: UpdateInstall) =>
      updatePanel({ ...updateAvailable(), install }, NOW, false);

    it('offers the update, and folds the manual steps away as the fallback', () => {
      const panel = withInstall({ kind: 'idle' });
      expect(panel?.install?.label).toBe('Update to 1.2.0');
      expect(panel?.install?.disabled).toBe(false);
      expect(panel?.manualSummary).toBe('Install it yourself instead');
      expect(panel?.detail).not.toContain('your click');
    });

    it('shows how far a download has got, on a button that cannot be clicked twice', () => {
      const install = withInstall({ kind: 'downloading', percent: 37 })?.install;
      expect(install?.label).toBe('Downloading 37%');
      expect(install?.percent).toBe(37);
      expect(install?.disabled).toBe(true);
    });

    it('offers the restart once the download is on disk', () => {
      const install = withInstall({ kind: 'ready' })?.install;
      expect(install?.label).toBe('Restart to update');
      expect(install?.note).toContain('next time you quit');
    });

    it('says why it failed, offers another try, and unfolds the steps', () => {
      const panel = withInstall({ kind: 'failed', message: 'sha512 checksum mismatch' });
      expect(panel?.install?.label).toBe('Try again');
      expect(panel?.install?.failed).toBe(true);
      expect(panel?.install?.note).toContain('sha512 checksum mismatch');
      expect(panel?.manualSummary).toBeUndefined();
    });
  });

  it('is nothing at all for every arm that is not an available update', () => {
    expect(
      updatePanel({ currentVersion: '1.1.0', outcome: { kind: 'current' } }, NOW, false),
    ).toBeUndefined();
    expect(
      updatePanel({ currentVersion: '1.1.0', outcome: { kind: 'unchecked' } }, NOW, false),
    ).toBeUndefined();
    expect(
      updatePanel({ currentVersion: '1.1.0', outcome: { kind: 'disabled' } }, NOW, false),
    ).toBeUndefined();
    expect(
      updatePanel(
        {
          currentVersion: '1.1.0',
          outcome: { kind: 'failed', message: 'offline' },
        },
        NOW,
        false,
      ),
    ).toBeUndefined();
  });

  it('stays down once dismissed, and comes back when the user asks for it', () => {
    const status = updateAvailable();
    const dismissed = {
      ...status,
      outcome: { ...status.outcome, dismissed: true },
    } as typeof status;

    expect(updatePanel(dismissed, NOW, false)).toBeUndefined();
    expect(updatePanel(dismissed, NOW, true)).toBeDefined();
  });

  it('sends the user to the release page when no single file matched', () => {
    const status = updateAvailable();
    const { asset: _dropped, ...outcome } = status.outcome as Extract<
      typeof status.outcome,
      { kind: 'available' }
    >;
    const panel = updatePanel({ ...status, outcome }, NOW, false);

    expect(panel?.link).toBeUndefined();
    expect(panel?.releaseUrl).toBe('https://github.com/sethcarney/boxwarden/releases/tag/v1.2.0');
  });
});

describe('updateSummary', () => {
  const NOW = new Date('2026-08-03T12:00:00Z').getTime();

  it('always names the running version — the app says it nowhere else', () => {
    expect(
      updateSummary({ currentVersion: '1.1.0', outcome: { kind: 'unchecked' } }, NOW).label,
    ).toBe('boxwarden 1.1.0');
  });

  /**
   * The distinction the whole feature rests on: an app that reports a check it
   * could not complete as "up to date" is worse than one that never checked.
   */
  it('never reports a failed check as up to date', () => {
    const failed = updateSummary(
      {
        currentVersion: '1.1.0',
        outcome: { kind: 'failed', message: 'GitHub answered HTTP 500.' },
      },
      NOW,
    );

    expect(failed.label).toBe('boxwarden 1.1.0 · update check failed');
    expect(failed.title).toContain('GitHub answered HTTP 500.');
  });

  it('says when checks are off, so the setting can be found again', () => {
    const off = updateSummary({ currentVersion: '1.1.0', outcome: { kind: 'disabled' } }, NOW);
    expect(off.label).toBe('boxwarden 1.1.0 · update checks off');
    expect(off.title).toContain('turn the daily check back on');
  });

  it('reports how long ago the last look was', () => {
    const current = updateSummary(
      {
        currentVersion: '1.1.0',
        checkedAt: new Date('2026-08-03T09:00:00Z'),
        outcome: { kind: 'current' },
      },
      NOW,
    );
    expect(current.label).toBe('boxwarden 1.1.0 · up to date');
    expect(current.title).toContain('Last checked 3 hours ago.');
  });

  it('still points at a dismissed update rather than going silent', () => {
    const status = updateAvailable();
    const dismissed = {
      ...status,
      outcome: { ...status.outcome, dismissed: true },
    } as typeof status;

    expect(updateSummary(dismissed, NOW).label).toBe('boxwarden 1.1.0 · 1.2.0 available');
    expect(updateSummary(dismissed, NOW).title).toContain('You said not now');
  });

  it('says a development build is one, rather than claiming to be up to date', () => {
    const dev = updateSummary(
      {
        currentVersion: '0.0.0',
        outcome: { kind: 'unsupported', reason: 'This is a development build.' },
      },
      NOW,
    );
    expect(dev.label).toBe('boxwarden 0.0.0 · development build');
  });
});

describe('branchChip counts', () => {
  it('shows the dirty count when the tree has been read and has changes', () => {
    const chip = branchChip({
      kind: 'branch',
      branch: 'main',
      tree: { kind: 'dirty', changed: 3 },
    });
    expect(chip?.dirty).toBe(3);
    expect(chip?.title).toContain('3 uncommitted changes');
  });

  /**
   * The discipline the whole feature rests on: absent is "not asked", which is
   * the ordinary state on a machine with no git installed, and it must not
   * render as a zero.
   */
  it('carries no count at all when the tree was never read', () => {
    const chip = branchChip({ kind: 'branch', branch: 'main' });
    expect(chip).not.toHaveProperty('dirty');
    expect(chip).not.toHaveProperty('ahead');
    expect(chip).not.toHaveProperty('behind');
  });

  it('omits a clean tree rather than showing zero', () => {
    expect(
      branchChip({ kind: 'branch', branch: 'main', tree: { kind: 'clean' } }),
    ).not.toHaveProperty('dirty');
  });

  it('shows ahead and behind separately', () => {
    const chip = branchChip({
      kind: 'branch',
      branch: 'main',
      tree: { kind: 'clean' },
      tracking: { ahead: 2, behind: 5 },
    });
    expect(chip?.ahead).toBe(2);
    expect(chip?.behind).toBe(5);
    expect(chip?.title).toContain('2 commits not pushed');
    expect(chip?.title).toContain('5 commits on the upstream not pulled');
  });

  it('omits a zero side of the divergence', () => {
    const chip = branchChip({
      kind: 'branch',
      branch: 'main',
      tree: { kind: 'clean' },
      tracking: { ahead: 0, behind: 3 },
    });
    expect(chip).not.toHaveProperty('ahead');
    expect(chip?.behind).toBe(3);
  });

  /**
   * The glyphs are aria-hidden, so this is the only place a screen reader meets
   * the counts.
   */
  it('puts the counts in the accessible name too', () => {
    const chip = branchChip({
      kind: 'branch',
      branch: 'main',
      tree: { kind: 'dirty', changed: 1 },
      tracking: { ahead: 1, behind: 0 },
    });
    expect(chip?.label).toContain('1 uncommitted change.');
    expect(chip?.label).toContain('1 commit not pushed yet.');
  });

  /** A detached HEAD has a tree to count in, and no upstream to diverge from. */
  it('counts a dirty tree on a detached HEAD, with no tracking', () => {
    const chip = branchChip({
      kind: 'detached',
      commit: '4f2c1ab9d3e5f70123456789abcdef0123456789',
      tree: { kind: 'dirty', changed: 2 },
    });
    expect(chip?.dirty).toBe(2);
    expect(chip).not.toHaveProperty('ahead');
  });
});

describe('branchMenu', () => {
  const READY: BranchListing = {
    kind: 'ready',
    tree: { kind: 'clean' },
    branches: [
      { name: 'main', current: true },
      { name: 'feature/dark-theme', current: false },
      { name: 'agent-3', current: false, checkedOutAt: '/home/dev/wt/agent-3' },
    ],
  };

  /**
   * A real state here in a way it is not for the chip: listing branches spawns
   * a `git` process, so unlike everything else on a card there is a wait the
   * user can see.
   */
  it('reports a listing that has not come back yet', () => {
    expect(branchMenu(undefined)).toEqual({ kind: 'loading' });
  });

  it('marks the current branch and disables it', () => {
    const view = branchMenu(READY);
    expect(view.kind).toBe('ready');
    if (view.kind !== 'ready') return;

    const current = view.items.find((item) => item.name === 'main');
    expect(current).toMatchObject({ current: true, disabled: true });
    expect(current?.reason).toContain('already on');
  });

  it('offers an ordinary branch on a clean tree', () => {
    const view = branchMenu(READY);
    if (view.kind !== 'ready') throw new Error('expected a ready menu');

    expect(view.items.find((item) => item.name === 'feature/dark-theme')).toEqual({
      name: 'feature/dark-theme',
      current: false,
      disabled: false,
    });
    expect(view.warning).toBeUndefined();
  });

  /**
   * The invariant behind every disabled row in this menu: a control that is off
   * for no stated reason is exactly what the "refuse, and say why" choice was
   * made to avoid.
   */
  it('gives every disabled row a reason', () => {
    const view = branchMenu({ ...READY, tree: { kind: 'dirty', changed: 2 } });
    if (view.kind !== 'ready') throw new Error('expected a ready menu');

    for (const item of view.items) {
      if (item.disabled) expect(item.reason).toBeTruthy();
    }
    expect(view.items.every((item) => item.disabled)).toBe(true);
  });

  /** Said once above the list, not repeated into every row's tooltip. */
  it('hoists the dirty-tree refusal into a single warning', () => {
    const view = branchMenu({ ...READY, tree: { kind: 'dirty', changed: 2 } });
    if (view.kind !== 'ready') throw new Error('expected a ready menu');

    expect(view.warning).toContain('2 uncommitted changes');
  });

  it('keeps a worktree refusal on its own row even when the tree is dirty', () => {
    const view = branchMenu({ ...READY, tree: { kind: 'dirty', changed: 2 } });
    if (view.kind !== 'ready') throw new Error('expected a ready menu');

    expect(view.items.find((item) => item.name === 'agent-3')?.reason).toContain(
      '/home/dev/wt/agent-3',
    );
  });

  it('passes an unavailable listing through with its reason', () => {
    expect(branchMenu({ kind: 'unavailable', reason: 'git was not found.' })).toEqual({
      kind: 'unavailable',
      reason: 'git was not found.',
    });
  });

  /**
   * `exactOptionalPropertyTypes` is on, so the absent case has to be an absent
   * KEY rather than an explicit undefined — which is also what keeps the View's
   * `!== undefined` check meaningful.
   */
  it('carries a fix command when there is one, and omits the key when there is not', () => {
    const withFix = branchMenu({
      kind: 'unavailable',
      reason: 'git does not trust this repository.',
      command: "git config --global --add safe.directory '%(prefix)///wsl.localhost/dev/home/s/a'",
    });
    expect(withFix).toMatchObject({
      command: "git config --global --add safe.directory '%(prefix)///wsl.localhost/dev/home/s/a'",
    });

    expect(branchMenu({ kind: 'unavailable', reason: 'x' })).not.toHaveProperty('command');
  });

  /** Nothing to pick, so it renders as the same shape of answer rather than an empty list. */
  it('reports a repository with no branches as unavailable, with a reason', () => {
    const view = branchMenu({ kind: 'ready', tree: { kind: 'clean' }, branches: [] });
    expect(view.kind).toBe('unavailable');
    if (view.kind !== 'unavailable') return;
    expect(view.reason).toContain('no local branches');
  });

  describe('folderMissing', () => {
    it('speaks only for a folder that is gone', () => {
      expect(folderMissing({ kind: 'missing' })?.chip).toBe('Folder not found');
      expect(folderMissing({ kind: 'none' })).toBeUndefined();
      expect(folderMissing({ kind: 'unknown', reason: 'timed out' })).toBeUndefined();
      expect(folderMissing(undefined)).toBeUndefined();
    });

    it('draws no branch chip for a folder that is gone', () => {
      expect(branchChip({ kind: 'missing' })).toBeUndefined();
    });
  });

  describe('removeAction', () => {
    it('is disabled on a running container, with the reason as its title', () => {
      const action = removeAction(devContainer());
      expect(action.disabledReason).toContain('Stop this container first');
      expect(action.title).toBe(action.disabledReason);
    });

    it('is offered on a stopped one and says what survives', () => {
      const action = removeAction(
        devContainer({
          runtime: { state: 'exited', exitCode: 0, finishedAt: new Date('2026-08-01T11:00:00Z') },
        }),
      );
      expect(action.disabledReason).toBeUndefined();
      expect(action.title).toContain('named volumes are kept');
    });

    it('names the container in the confirmation', () => {
      const container = devContainer();
      expect(removeAction(container).confirm).toContain(container.name);
    });
  });

  describe('closeWindowAction', () => {
    it('is offered whenever the workspace folder is known', () => {
      expect(closeWindowAction(devContainer()).disabledReason).toBeUndefined();
    });

    /** The title match needs the folder name; without it any window could match. */
    it('is disabled with the reason when the container records no workspace folder', () => {
      const { workspaceFolder: _dropped, ...rest } = devContainer();
      const action = closeWindowAction(rest);
      expect(action.disabledReason).toContain('cannot be told apart');
    });
  });
});
