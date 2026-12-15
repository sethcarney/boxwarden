# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

boxwarden is an Electron desktop app (working, pre-1.0) that lists dev containers on
the local machine — filtered to those carrying the `devcontainer.local_folder`
label, and reattaches VS Code (stable or Insiders) to
them. It also groups Docker Compose projects, starts/stops containers
individually or per project, and scans the filesystem for dev container
projects that have never been built.

Bun is the package manager and script runner **only**, never the runtime —
Electron ships its own Node and executes main/renderer code there. `bun run
dev` just spawns the electron binary.

## Commands

```bash
bun install          # electron's postinstall fetches a ~100MB binary
bun run dev          # electron-vite dev server, HMR on the renderer
bun run dev:fake     # same, against fixtures (BOXWARDEN_FAKE_DOCKER=1) instead of a real daemon
bun run build        # bundles main, preload, renderer into out/
bun run start        # preview the production build
bun run test         # vitest run — pure layer only, no Docker/display needed
bun run test:watch
bun run typecheck    # tsc over both TS projects (node config, then web config)
bun run lint         # eslint, type-aware
bun run format       # prettier --write
bun run check        # typecheck + lint + format:check + test + check:devcontainer — run before committing, and what CI runs

bun run package      # build + electron-builder --dir: unpacked app, no installer
bun run dist         # build + installers for the host OS, into release/
bun run dist:mac / dist:linux / dist:win

bun run icons:generate          # regenerate resources/icons/ from resources/icon.png (needs ImageMagick)
bun run check:icons             # the Linux icon set is complete and current — part of `check`

bun run check:release-version   # tag vs package.json — run before merging a version bump, not part of `check`

bun run devcontainer:open   # devcontainer up, then attach an editor to it (scripts/devcontainer-open.mjs)
```

Run a single test file: `bunx vitest run src/main/docker/mapping.test.ts`.

## Architecture

**The app is MVVM.** Three Electron processes carry the three roles, and no
layer reaches past the one below it:

```
VIEW        src/renderer/views/        layout only — no state, no logic
            src/renderer/components/   leaf presentational components
        │ binds to
VIEWMODEL   src/renderer/viewmodels/   state, commands, derived values (React hooks)
            src/renderer/presenters.ts pure derivations the ViewModels hand down
        │ window.boxwarden
            src/preload/               ipcRenderer.invoke wrappers only, no logic
            src/shared/ipc.ts          the IPC contract
        │ ipcMain.handle
MODEL       src/models/                pure types and functions, imports nothing
            src/main/                  the impure shells that fill them
              docker/     endpoint discovery, dockerode, inspect→model
              devcontainer/  the devcontainer CLI: probe, up argv, spawn
              discovery/  finding a binary on this machine
              editor/     URI building, spawn
              terminal/   docker exec argv, emulator quoting, spawn
              projects/   filesystem walk for unbuilt dev containers
              update/     the daily release check, and its fixture
```

**The layering rule** has three parts, and all three are load-bearing:

1. **`src/models/` holds only types and pure functions and imports nothing.**
   Anything that touches the outside world lives in `src/main/` as a thin shell
   around a pure core:

   | Impure edge                       | Pure core it wraps                         |
   | --------------------------------- | ------------------------------------------ |
   | `docker/client.ts` (dockerode)    | `docker/mapping.ts`, `docker/host-path.ts` |
   | `docker/client.ts` (probing)      | `docker/endpoint.ts`                       |
   | `editor/launch.ts` (spawn)        | `editor/uri.ts`                            |
   | `devcontainer/run.ts` (spawn)     | `devcontainer/command.ts`                  |
   | `terminal/launch.ts` (spawn)      | `terminal/command.ts`                      |
   | `discovery/resolve.ts` (fs, exec) | `editor/targets.ts`, `terminal/targets.ts` |
   | `projects/scan.ts` (fs walk)      | `models/project.ts`                        |
   | `git/status.ts` (fs reads)        | `models/git.ts`                            |
   | `preferences.ts` (fs)             | `models/{engine,project,terminal}.ts`      |
   | `ssh-agent.ts` (env, fs, exec)    | `models/advice.ts`, `models/ssh-agent.ts`  |
   | `update/github.ts` (net)          | `models/update.ts`                         |
   | `update/check.ts` (clock, cache)  | `models/update.ts`                         |
   | `update/install.ts` (the updater) | `models/update.ts`                         |

2. **A ViewModel renders nothing.** No module in `src/renderer/viewmodels/`
   imports `react-dom` or returns JSX. That is what lets the whole layer be
   tested with `renderHook` against a fake `BoxwardenApi` — no Electron, no
   daemon, no markup.

3. **A View decides nothing.** If a string needs an `if`, it belongs in
   `presenters.ts` and reaches the View through a ViewModel field. `App.tsx` is
   the composition root and is deliberately two lines.

Preserve this split when adding features — it's why the suite tests without a
Docker daemon or a display, and why the shells stay small.

### The ViewModel layer

`useAppViewModel()` composes eleven, kept separate because their lifetimes
genuinely differ:

| Hook              | Owns                                                                                        | Cadence                    |
| ----------------- | ------------------------------------------------------------------------------------------- | -------------------------- |
| `useDiscovery`    | snapshot, busy set, lifecycle verbs (start/stop/kill/rebuild), open/terminal, engine choice | polled every 5s            |
| `useProjects`     | scan, roots, unbuilt/built partition                                                        | on open, on ask            |
| `useEditors`      | installed editors, the chosen one                                                           | read once                  |
| `useTerminals`    | installed emulators, the chosen one, the command lists                                      | read once                  |
| `useNotices`      | the message bar and the copyable fallback                                                   | event-driven               |
| `useClaudeStatus` | Claude Code presence per container                                                          | polled every 15s           |
| `useGitStatus`    | the branch each workspace folder is on                                                      | polled every 30s           |
| `useBranches`     | the open branch menu, its listing, and switching                                            | on click only              |
| `useUpdate`       | the release check: banner, footer line, dismiss, the checks and prerelease switches         | asked hourly, GitHub daily |
| `useAdvisories`   | which advice is hidden, and which screen is showing                                         | never touches IPC          |
| `useTheme`        | layout, theme and button style, persisted to localStorage                                   | never touches IPC          |

Four conventions hold this together:

- **Every hook is called unconditionally** and guards on `api` internally. A
  preload that failed to load must not change how many hooks run.
- **`useDiscovery` and `useProjects` destructure the stable callbacks off
  `notices`** rather than depending on the object. `useNotices` returns a fresh
  object literal each render, and depending on it would re-run the poll effect
  on every notice.
- **Actions live next to the state they change.** Start/stop/kill/rebuild/open/
  terminal sit in `useDiscovery` because they share the busy set — the poll, the
  busy set and the lifecycle verbs are one state machine, and splitting them
  lets a stop land on top of a refresh and get overwritten with pre-stop state.
  `useTerminals` owns the emulator list and the command lists but NOT
  `openTerminal`, for exactly that reason: two busy sets would let one re-enable
  a button the other still considers busy. The busy set holds `{id, verb}`
  CLAIMS, compared by identity when released, because two actions can
  legitimately overlap on one container — a kill fired at a hanging stop is the
  kill button's whole job, and a release keyed by id would let the first to
  land re-enable every button while the second still runs. A rebuild is the
  one verb that does not freeze the poll while it runs: it takes minutes, and
  a frozen poll would freeze every other card with it.
- **Failures report through `useNotices`**, never through a second message
  channel, so a later failure cannot hide behind an earlier one. `useUpdate` is
  the one exception, and it is a narrow one: every other ViewModel reports a
  failure that followed a click, whereas a background release check that seized
  the message bar would push aside a notice about what the user was actually
  doing — hourly, forever, on a machine that is simply offline. A failed check
  is an arm of `UpdateStatus` instead, so it renders where the answer would
  have.

**The IPC surface is thirty-two narrow verbs**, see `src/shared/ipc.ts`, all
declared as a `BoxwardenApi` interface consumed by the renderer without
importing Electron. They fall into three groups by cadence:

- **Docker, polled every 5s**: `discover`, `start`, `stop`, `kill`, `remove`,
  `listEditors`, `openInEditor`, `selectEngine`. `remove` deletes a container
  from the engine and refuses one that is running: see "Folders that are gone". `kill` is SIGKILL with no
  grace — a separate verb and not a flag on `stop`, because the two make
  different promises to the process inside, and because the moment it matters
  is while a `stop` is still hanging.
- **Filesystem, on demand only**: `scanProjects`, `openProject`,
  `addProjectRoot`, `removeProjectRoot`.
- **Plain git repositories, on a click**: `setRepositoryScanning`, which
  writes the opt-in the main process reads before it walks, and
  `openRepositoryTerminal`, which spawns a host shell no other verb can. See
  "Plain git repositories".
- **The devcontainer CLI, on a click and then for minutes**: `buildProject`
  and `rebuild`, which spawn `devcontainer up` — a process no combination of
  the other verbs can, the same bar the terminal verbs cleared. They run code
  out of the repository they point at (`postCreateCommand` and friends), which
  is why their ids resolve against the main process's own last scan and
  nothing else does — see below.
- **The desktop's windows, on a click**: `closeEditorWindow`, which asks the
  operating system to close the VS Code window on one container. It spawns a
  process no other verb can, which is the bar the terminal verbs cleared; see
  "Closing the editor window".
- **Terminals, read once then on demand**: `listTerminals`, `openTerminal`,
  `getCommands`, `setGlobalCommands`, `setContainerCommands`.
- **Container processes, polled every 15s**: `containerActivity` — Claude Code
  presence and attached editors, from one `top` each.
- **The host's checkouts, polled every 30s**: `gitStatus`.
- **One checkout, on a click**: `listBranches`, `switchBranch`.
- **The release check, asked hourly and answered from GitHub once a day**:
  `updateStatus`, `dismissUpdate`, `setUpdateChecks`, `setUpdatePrereleases`.
- **Installing an update, on a click**: `downloadUpdate`, `installUpdate`.
  They fetch and run a file, which no combination of the other verbs can.

Prefer looping over the existing verbs (e.g. `Promise.allSettled` for a compose
group's "Start all") over adding new channels. The exceptions so far all earned
it: `selectEngine` changes main-process state that outlives the call; the
terminal verbs spawn a process no combination of the others can; and the
project verbs, `claudeStatus` and `gitStatus` are a _different cadence_ —
folding `scanProjects` into `DiscoverySnapshot` would make the 5s poll pay for
a filesystem walk sixty times an hour, folding in `claudeStatus` would multiply
its Docker traffic by the number of live containers, and folding in `gitStatus`
would put a `stat` per container — possibly over a network share — behind a
poll that runs seven hundred times an hour. The update verbs
clear two of the three between them: `updateStatus` is the slowest cadence in
the app (an HTTP request, daily), and `dismissUpdate`, `setUpdateChecks` and
`setUpdatePrereleases` write preferences that outlive the call. **A new verb has to clear one of those
three bars**, and clearing one is necessary, not sufficient. An earlier set of
download verbs cleared the third bar squarely and was still removed; see "The
release check" below for what was wrong with it and what replaced it. Lifecycle actions return failure as
`{ ok: false, message }` data rather than throwing — a thrown main-process
error crosses IPC as an opaque string with the real message buried.

Every verb that acts on a container or a project takes an **ID**, and — apart
from `updateStatus(force)`, `switchBranch`'s branch name and the command lists
the two command setters carry, all discussed below — nothing else. The main process resolves the id against its own copy
from the last scan and never acts on renderer-supplied data. `openInEditor`
briefly took a `mode` alongside its ids, and it is gone: not because it was
unsafe, but because the thing it selected does not exist (see "Attached
editors"). So: `openInEditor` will not take a host path,
`openProject` will not take a folder, `openTerminal` will not take a command's
text, only the id of one the main process already holds (see "Commands"), and
`claudeStatus` and `gitStatus` drop any id that is not in the last scan. `gitStatus` is the sharpest case of
the id rule: what an id resolves to there is a path on the user's disk that the
main process then opens.

`addProjectRoot` takes **no argument** on purpose: the renderer can ask for the
folder picker, and cannot say which folder the answer is. `dismissUpdate` is
the same shape — the renderer says the user dismissed something, and the main
process decides which version that was from its own last status. So are
`downloadUpdate` and `installUpdate`, and they are the sharpest case of the
rule: one fetches a file from the internet and one runs it, and neither takes a
URL, a filename or a version. `electron-updater` reads those from the release
manifest of the repository compiled into the app.

### Two path spaces — the most error-prone part of this app

- **Host paths** — what the developer's OS sees. `HostPath` in the models layer,
  with `posix` / `windows` / `wsl` arms.
- **Container paths** — what's inside the container. `ContainerPath`, a
  branded string.

The editor URI is `vscode-remote://dev-container+<hex of host path>/<container path>`.
As bare strings the two are interchangeable and a swap only misfires on
someone else's OS; the branded types make it a compile error instead.

**The raw label rule**: `devcontainer.local_folder` is parsed into a
`MaybeHostPath` _for display only_. The editor URI is always built from the
**raw label string, byte for byte** (`src/main/editor/uri.ts`) — the Dev
Containers extension only reattaches if the URI decodes to the exact string it
originally hex-encoded. Normalizing slashes, trimming, or case-folding a drive
letter produces a valid-looking URI pointing at a container that doesn't
exist, so VS Code offers to build a new one instead of reattaching. The
`does not normalise the host path` test in `uri.test.ts` pins this — don't
"fix" `authorityFor` to normalize.

### VS Code only

The editor table (`src/main/editor/targets.ts`) holds VS Code and VS Code
Insiders, and nothing else. Cursor and Windsurf were in it and were removed:
the owner could not prove either out, and Cursor in particular needed a second
spelling of the authority (the hex of a JSON blob rather than of the label), a
`devcontainer.config_file` requirement, and a nested `@wsl+<distro>` authority.
That was three code paths carried for an editor nobody here could test.

`KnownEditorId`, `devContainerSpec`, `cursorDevContainerUri`, the Simple Icons
marks and the fork rows in the tests went together. **Do not reintroduce a fork
piecemeal**, the same rule as the update-download verbs. A fork comes back as a
row in the table plus proof on a real install that it reattaches, and if its
authority differs from VS Code's, the divergence is a typed field on the target,
resolved BEFORE the URI is built.

Two things deliberately survived:

- **`remoteScheme` and `folderUriFlag` stay on `EditorTarget`.** They cost
  nothing and are where a fork's difference would go.
- **A fork's SERVER is still detected** (`/.cursor-server/`,
  `/.windsurf-server/` in `editor-session.ts`), reported as the `unknown`
  flavour, "An editor". Not supporting an editor is no reason to stop warning
  that stopping a container strands its window.

`scripts/devcontainer-open.mjs` still accepts `--editor cursor`. It is a dev
script for this repo's own container, not the app.

### Discovery

1. Build ordered candidate sockets (`endpoint.ts`): `DOCKER_HOST` first, then
   well-known sockets for Docker Desktop, OrbStack, Colima, Rancher Desktop,
   rootless Docker, Podman.
2. Probe each with `docker.version()`. Every attempt is kept (not just the
   winner) — `DockerEnvironment.attempts` **is** the diagnostics UI that names
   which socket failed and why, instead of a bare "couldn't connect".
3. `listContainers` filtered server-side on `devcontainer.local_folder`.
4. `inspect` each hit (list summary lacks `StartedAt`/`ExitCode`/`Health`).
5. Map to `DevContainer` via the pure `mapContainer`.

A container whose label can't be parsed is still shown — greyed, dashed
border, with the raw label and the reason — never silently dropped.

### Engine selection

Every engine that answers is connected to and their container lists are
unioned (deduplicated by container id). `EngineSelection` in
`src/models/engine.ts` narrows that to one engine; the picker appears in the
header once two are reachable.

- `EngineId` is **derived from the transport** (`unix:/var/run/docker.sock`,
  `wsl:dev:/run/podman.sock`), kept separate from the prose
  `describeTransport` because it is written to the preferences file — a
  reworded UI must not reset everyone's choice.
- The selection lives on the **backend**, so start/stop agree with the list.
- `probe()` still tries **every** candidate whatever the selection: the picker
  can only offer engines that were tried.
- A selection whose engine has gone away yields an **empty list**, never a
  silent fall back — `adviseEnvironment` emits `selected-engine-unreachable`.

Persisted by `src/main/preferences.ts` and applied before the window opens.

### Setup advice

`src/models/advice.ts` is a pure function from `DockerEnvironment` to
`Advice[]` (title, body, copyable commands, doc links), computed in the main
process at discover time and shipped in the snapshot. It covers missing WSL, a
WSL distro without socat, nothing installed (per-platform install menu),
`EACCES` on a socket, a socket that refuses, an engine too old, and — as
info-severity notes, once an engine is otherwise healthy — the `docker` and
`devcontainer` binaries that Build and Rebuild shell out to being missing.

Two rules when adding to it:

- **Every advisory names what is wrong AND what to type.** One that only
  describes the problem belongs in the diagnostics list instead.
- **A link's origin must also be added to `ALLOWED_EXTERNAL_ORIGINS`** in
  `src/main/index.ts`, which is a closed set on purpose. A link added without
  it renders and silently does nothing.

Commands are shown, never run — they reboot machines and use `sudo`.

### Hiding advice, and the setup page

An advisory panel that is always on screen is one nobody reads on the day it
matters, so a card can be **collapsed** (body folded away, per-run, default from
severity — `error`/`warning` open, `info` folded) and **hidden** (off the main
screen, persisted by `Advice.id` in `localStorage`). `src/renderer/advisories.ts`
is the pure half; `useAdvisories` is the state.

**Nothing is ever destroyed.** A hidden advisory is still computed, still
counted in the header tooltip, and still listed in full on the second screen —
`views/SetupView.tsx`, reachable from the sidebar whether or not anything
is wrong. Three rules keep that true:

- **`onHide` is only passed where the advisory survives it.** `<Advisories>`
  takes `onHide` on the main screen and `onRestore` on the setup page's hidden
  list; a Hide button on an already-hidden card would do nothing.
- **A hidden id is kept even when nothing matches it this scan.** The condition
  comes and goes (a distro is started, an engine restarted) and pruning on load
  would un-hide it the first time the machine was briefly healthy.
- **The sidebar counts ACTIVE advice; the tooltip says how many are hidden.** A
  count of zero on a tab holding four hidden warnings is the one lie available
  here.

`<EndpointAttempts>` is shared: in `<DockerUnavailable>` it is evidence for a
failure and only renders when nothing answered; on the setup page it is a
standing inventory shown while everything works, which is what answers "one of
my two engines is missing — which socket did boxwarden not find?"

Persisted in `localStorage`, not `preferences.json` — same reason as the layout:
the main process makes no decision from it.

### SSH agent forwarding

Two halves, both fed by data the app already has.

`src/models/ssh-agent.ts` folds `Config.Env` + mount destinations from the
inspect response into `DevContainer.sshAgent`: `forwarded`,
`declared-unmounted`, or `absent`. No extra Docker call, no new IPC verb.
`declared-unmounted` — the variable is set, the socket is not there — is the
one a user cannot diagnose alone; `absent` renders nothing at all.

**The environment rule:** `Config.Env` carries tokens and passwords. Exactly
one variable (`SSH_AUTH_SOCK`) is read out of it in `mapContainer` and the
array is never bound to a name that outlives that call. It must never reach
`DevContainer`, cross IPC, land in a snapshot, or hit a log line — the
`does not carry any environment variable other than SSH_AUTH_SOCK` test in
`mapping.test.ts` pins that over the serialised result. Don't relax it to
"the variables we need"; the next need will be someone's registry password.

`adviseSshAgent` in `advice.ts` handles the host side, from the probe in
`src/main/ssh-agent.ts` (cached 30s — discovery polls every 5s and Windows
spawns PowerShell). **Severity is never `error`**: plenty of dev containers
have no business talking to a remote. When boxwarden runs in its own dev
container, `process.env` describes the container, so the host branch is
suppressed rather than reported about the wrong machine.

### WSL on Windows

`DockerEnvironment.wsl` carries a `WslStatus` (`not-installed` → `no-distros`
→ `none-running` → `ready`, plus per-distro socat/podman/socket facts) because
on Windows WSL _is_ the setup: Linux containers need a Linux kernel and every
mainstream engine runs inside WSL2. The nastiest case it exists for is a distro
with an engine and no socat — 9P cannot carry unix sockets, so those containers
are invisible and the list looks complete while being short. That advisory
shows even when another engine is working.

### Unbuilt projects

`src/models/project.ts` (pure) plus `src/main/projects/scan.ts` (the walk) find
`devcontainer.json` files on disk, so "no dev containers found" is not the end
of the story on a machine where nothing has been built yet.

- **A project's id is its config path, not its folder.**
  `.devcontainer/<variant>/devcontainer.json` is the spec's way of shipping more
  than one dev container per repo; keying on the folder drops all but the first.
- **`devcontainer.json` is JSONC.** `stripJsonc` is a character scan, not a
  regex, because every image reference with a registry host in it contains `//`
  inside a string. Don't "simplify" it.
- **The walk is bounded three ways** — depth 3, 10s, 250 results — and a scan
  that hit a limit sets `truncated`, which the UI shows. Never report a short
  list as a complete one.
- **`comparableFolder` normalises paths; `authorityFor` must not.** Matching a
  project against a container's label folds case and separators on Windows. That
  is safe only because nothing is launched from the result — see the raw label
  rule above.
- **Roots** default to `$HOME` (+ `/workspaces` on Linux) and are persisted in
  `preferences.json`. `undefined` means "use the defaults"; `[]` means "the user
  removed them all" — `parseProjectRoots` keeps those distinct on purpose.
- **`devcontainer up` now RUNS from the Build button, and the posture change
  is deliberate.** The whole MVP copied the command instead, because it pulls
  images and executes `postCreateCommand` from the repo. What changed is not
  the risk but who elects it: Build runs on an explicit click on a named
  project, the same trust decision as the editor's own "Reopen in Container"
  prompt, with the destructive/expensive half stated in the button's title.
  Three things survived the change on purpose: the id resolves against the
  main process's own scan (a renderer-supplied path here would be EXECUTED,
  not just opened); the spawn is an argv with `shell: false`; and the Copy
  button remains — it is still the whole path for a WSL project, for a
  machine without the CLI, and for watching the build output. The setup
  advice's commands are still shown and never run; they reboot machines and
  use `sudo`, and no click elects that.

### Plain git repositories

**Off by default.** boxwarden is a list of dev containers, and a home
directory holds far more plain checkouts than containerised ones. Turned on in
Settings, the project scan also collects folders holding a `.git` entry and
no dev container config, and a fifth screen, Repositories, lists them.
`src/models/repository.ts` is the model, `scan.ts` the walk,
`src/main/terminal/host-command.ts` the pure argv, `useProjects` the state,
`components/Repositories.tsx` the list.

- **One folder, one row.** A checkout with a `devcontainer.json` is a project
  and is never also a repository. Decided per folder after every entry has been
  read, so `readdir` order cannot matter. A `.git` FILE counts: that is a
  worktree.
- **The opt-in lives in `preferences.json`**, not `localStorage`, because the
  main process decides from it what the walk collects. `ProjectScan` carries it
  back as `repositoriesEnabled`, and the switch follows the scan: nothing is
  painted optimistically.
- **What a row does happens ON THIS MACHINE**, and every row and tooltip says
  so. A row is tagged "Git repo"; with the feature on, a Not built yet row is
  tagged "Dev container". They are kept off the Containers screen so that
  "where will this run?" is never a per-row question.
- **Open reuses `openProject`.** It is the same action, a folder from the last
  scan opened locally, and the id spaces cannot collide: a `ProjectId` is a
  path to a file, a `RepositoryId` a path to a folder.
- **`openRepositoryTerminal` takes ids and nothing else.** The folder is the
  main process's own copy from its scan; the command is looked up by id in the
  stored GLOBAL list. This is the one place a stored command runs on the host
  instead of in a container, so an unknown id is refused, never a plain shell.
- **Global commands only.** A repository has no per-repository command list
  yet; that would be a third scope in `TerminalCommands` and another verb.
- **The command runs through the user's own shell, `$SHELL -i -c`.** A terminal
  started from a desktop app inherits launchd's bare PATH on macOS, and the rc
  files are what put `claude` on it. `-l` is added on macOS and under WSL.
- **The argv rule holds here too**: base64 for a POSIX shell, PowerShell's
  `-EncodedCommand` on Windows, `wsl.exe --exec` for a WSL folder, pinned by
  `host-command.property.test.ts`. A folder whose flavour is not this host's is
  refused.
- **The branch chip rides the existing 30s `gitStatus` poll**, which accepts a
  repository id on the same terms as a container id. It is read-only there:
  the branch MENU is still container-only.
- **Only the Linux path has been run for real**, and only the script, not a
  terminal window. macOS, native Windows and WSL are unit tested and unproven.

### Opening a terminal

`docker exec -it <id> sh -lc <script>` inside a terminal window, assembled
purely in `src/main/terminal/command.ts` and spawned by `launch.ts`.

- **The daemon is named explicitly** (`-H` for docker, `--url` for podman) from
  the endpoint the container was last seen on. This app connects to every engine
  that answers; the engine selection narrows what it LISTS but does not reach
  the CLI, so leaving the choice to the CLI's default means "no such container"
  for one that is on screen. A WSL socket runs `wsl.exe -d <distro> --exec` and
  names the CLI bare, on the Linux side — **`--exec` and not `--`**, because
  without it `wsl.exe` runs the command line through the distro's default
  shell, which parses the payload before `docker` ever sees it.
- **No argv element may contain a double quote, a newline or a semicolon.**
  This is the rule the whole module is shaped around, and it exists because an
  argv array is only inert if every layer between here and the container passes
  it along unchanged — which on Windows two layers do not. `wt new-tab a b c`
  JOINS its arguments back into one command line, wrapping a spaced argument in
  double quotes and doing nothing about the double quotes already inside it;
  and `wsl.exe` without `--exec` hands the line to the distro's default shell,
  which parses it a second time. `;` is `wt`'s own subcommand separator.
  Spaces are fine. The rule is kept by ENCODING (`encodeShellScript`, base64)
  rather than by escaping, because escaping means modelling three parsers
  correctly and encoding means modelling none — and it is pinned by a property
  test over the whole argv, on every transport.
- **Nothing is ever a LOGIN shell — the profile is sourced by the SCRIPT,
  quietly.** The exec is `sh -c <bootstrap> <base64 script>`; the bootstrap
  decodes the script into a file and runs `bash` on it, and the script's
  `PROFILE` block sources `/etc/profile` and the first of
  `~/.bash_profile`/`~/.bash_login`/`~/.profile` **with stdout to
  `/dev/null`**. This is `userEnvProbe` in one shell: the environment is kept,
  the chatter is not.

  That is the third fix for one symptom, and each round moved the cause:
  1. `sh -lc` made a login shell out of dash, which sourced bash's profile and
     mangled the prompt with its escape-interpreting `echo`.
  2. The fix for that put `"$0"` in the bootstrap, which Windows Terminal and
     `wsl.exe` chewed up — so the BOOTSTRAP arrived damaged and `sh` ran the
     profile anyway. Hence the encoding and a quote-free bootstrap.
  3. It still appeared **once, on the first load** — and "once" is the whole
     diagnosis. A mangled command line is wrong forever; a login file printing
     on the way past is wrong exactly once. Some profile script in the image
     ECHOES its `PS1` rather than assigning it, and `bash -l` put that on the
     developer's screen. **VS Code's terminal is not a login shell**, which is
     why nobody sees it there.

  **BOTH streams are discarded**, and that reverses a call made in round 3.
  Keeping stderr looked careful — the garbage is a successful `echo`, so why
  hide a real failure? — and it was wrong twice: the noise turned out to be on
  stderr, and a login file's stderr in a terminal window is not a diagnostic
  anybody acts on. It is the line VS Code draws too. The search order is bash's
  own, first match only — sourcing all three would run `~/.profile` on a
  machine where `~/.bash_profile` exists to replace it.

  **What this deliberately does NOT silence** is `~/.bashrc` under the final
  interactive shell. That is the one VS Code runs as well, so noise from there
  is a dotfile bug rather than something boxwarden should be hiding. `bash -lc
true` versus `bash -ic true`, run in the container, is how the two are told
  apart.
  The `sh` fallback survives only for an image with no bash, where dash IS the
  shell those files were written for.

- **The script owns removing the file the bootstrap wrote** (`rm -f -- "$0"`, its
  first line). Unlinking a script a shell is part-way through reading is safe —
  the descriptor keeps the inode alive — and it is what stops a long-lived
  container accumulating one file per terminal opened.
- **The last `exec` in the bootstrap is not in a subshell.** `exec` inside
  `( … )` replaces the subshell and leaves the parent `sh` waiting underneath,
  which is the "Ctrl-D twice to close the window" bug the script already avoids
  at its own end.
- **The handover is `exec "${BASH:-sh}" -i`, interactive rather than login.**
  The profile was sourced once by the bootstrap's `bash -lc`; asking for `-l`
  again is how PATH ends up with every entry twice. `$BASH` is set by bash and
  unset by dash, so it lands in whichever shell the bootstrap chose.
- **The shell enters as the container's `remoteUser`, not as the image's user.**
  `docker exec` without `-u` becomes whoever the IMAGE says, which for most dev
  container base images is root — while VS Code attaches as `remoteUser`. Same
  container, different world: nothing a dev container installs for its user is
  on root's PATH, so the tools are missing and the prompt is the giveaway
  (`root ➜ /workspaces/x`). `resolveRemoteUser` reads the same
  `devcontainer.metadata` field VS Code does, falls back to `containerUser`
  then the image's `User`, and answers `undefined` rather than guessing —
  a `-u` at a user that does not exist makes the daemon refuse the exec.
  LAST fragment wins, unlike `workspaceFolder`: the label is ordered image →
  features → devcontainer.json and the spec lets later entries override, so
  taking the first would let a feature's `root` beat the developer's own config.
- **The shell starts in the workspace folder.** `docker exec` starts in the
  image's `WorkingDir`, which is usually `/`, so the script `cd`s to
  `workspaceFolder` first and a command therefore runs from there.
  It is a `cd` and NOT `docker exec -w` on purpose: `workspaceFolder`'s third
  source is the `/workspaces/<basename>` convention, i.e. a guess, and a `-w`
  at a path that does not exist makes the daemon refuse the exec — most
  emulators then close the window instantly, so the button appears to do
  nothing. A failed `cd` leaves the developer where they were before, with one
  line on stderr saying so.
- **`terminal/targets.ts` is a data table** of twelve emulators with three
  invocation styles: `argv` (safe, the default), `command-string`, and
  `applescript` (Terminal.app and iTerm2, which have no CLI at all). iTerm2 3.x
  needs `create window with default profile command`, not `do script`.
- **The quoting is the security boundary.** `posixQuote` and
  `appleScriptString` are pure, wrap rather than escape a denylist, and are
  tested against a deliberately hostile command. `spawn` is never given
  `shell: true` — a command is user-authored shell code meant to run
  _inside_ the container. The workspace folder goes through the same quoting for
  a different reason: the user did not write it, a container label did.

### Commands

A card can carry buttons that each open a terminal and run one stored command
in it, then hand over the shell. It is the same launch as Terminal with one
more line in the script. `src/models/terminal.ts` holds the model and its
parsing, `useTerminals` the lists, `useCommandDraft` the add/edit form,
`components/CommandEditor.tsx` the editor, and `commandButtons` in
`presenters.ts` what a card draws.

- **Two scopes, and nothing by default.** A GLOBAL command is on every
  container and is edited on the Settings screen; a CONTAINER command is on
  one card and is edited from that card's `+` popover. Both are lists, so a
  container can have several. `COMMAND_PRESETS` (Claude Code, Codex, Gemini
  CLI, Copilot CLI) are one-click offers in the editor and are never added for
  the user. There was a single global command defaulting to `claude` and it was
  replaced: a default is a decision made for somebody.
- **There is no Startup field any more.** A per-container command that ran on
  every terminal open was the same thing as a container command with a button,
  minus the choice of when to run it. `startupCommands` in `preferences.json`
  is no longer read, and it was not migrated: nothing had shipped with it.
- **The renderer names a command by ID and never by its text.**
  `openTerminal(id, terminalId, commandId?)`: no id is the plain shell, and an
  id is resolved by `findCommand` against the main process's own stored lists,
  the container's own first and then the global ones. An id from another
  container's list finds nothing, and an unknown id is refused with a message
  rather than falling back to a bare shell.
- **A change sends the WHOLE next list for one scope**, and the main process
  parses it (`parseCommandList`) as it would a hand-edited file: commands
  normalised, labels defaulted to the program's name, icons checked against
  `COMMAND_ICONS`, and any missing, malformed or repeated id replaced.
  `setContainerCommands` takes a container id and derives the key itself.
- **State is the main process's answer, never the list that was sent.** A new
  command has no id until the main process assigns one, and a button with no
  id cannot run, so `useTerminals` applies nothing optimistically.
- **Container commands are keyed by `containerSettingsKey`**, i.e. the host
  folder (plus container name for compose members), not the container id. A
  rebuild changes the id, and a setting that evaporates on rebuild is worse
  than none. They live in `preferences.json` under `commands`.
- **A command is not `exec`ed.** When the program exits, or is not installed
  in the image, the window falls through to the interactive shell instead of
  closing on the line that said why.
- **`runCommand` lives in `useDiscovery`, with its own `command` busy verb**,
  for the reason `openTerminal` does: one busy set per card.
- **The buttons have a row of their own** (`.card-commands`), above the action
  bar, and that row wraps. The action bar still never does, which is why the
  commands are not in it: any number of them would push the menu button off.
- **Global commands carry a small globe**, on the card and in the Preferences
  list, and say so in the tooltip. The tooltip is always the whole command.
- **Icons are a closed set of ids** (`COMMAND_ICONS`), so the preferences file
  names an icon and never holds one. `CommandGlyph.tsx` is a
  `Record<CommandIconId, …>`, so an id without a mark is a compile error.
- **`useCommandDraft` is one form per editor, not a text box per command.**
  Always-live inputs would save a half-typed command onto every card. It is
  not composed into `useAppViewModel`: one instance lives with each editor.

### Compose grouping

`src/renderer/grouping.ts` folds the flat container list into `ContainerGroup`
(`single` | `compose`) so a workspace + its database render as one framed
group. It is a pure function, called by `useDiscovery` and exposed as
`groups` — the `ContainerList` view receives the folded list and never sees the
flat one. Known gap: grouping only sees containers carrying
`devcontainer.local_folder`, so an unlabeled compose sibling is invisible to
"Stop all" (see `docs/roadmap.md`).

### Claude Code presence

Each card says whether a `claude` process is running inside the container, so
Stop and "Stop all" are not blind to an agent mid-task. Same shell/core split
as everything else: `claudeStatus` in `docker/client.ts` calls
`Container.top()` and hands the raw rows to the pure `parseClaudeProcesses` in
`src/models/claude.ts`; `useClaudeStatus` polls, `claudeBadge` in
`presenters.ts` turns a status into a label and tone, and `ContainerCard` gets a
field rather than a `switch`.

Four things this feature will break on if they are forgotten:

- **`top`, never `exec`.** Read-only, no shell, runs nothing in the container.
  The process table is attacker-influenced data (anyone who can create
  containers on the daemon), so an `exec` would be a far larger surface for a
  strictly smaller answer.
- **Find the command column by _title_, never by index.** Docker's default is
  `ps -ef` (`UID PID PPID C STIME TTY TIME CMD`); Podman returns
  `USER PID PPID %CPU ELAPSED TTY TIME COMMAND`. The response carries `Titles`
  alongside `Processes` for exactly this.
- **`STIME` is not `ELAPSED`.** Docker gives a start time, Podman a duration.
  They live on separate `ClaudeSession` fields and the UI says "since" vs "up"
  accordingly — folding them together ages a ten-minute session by ten hours.
- **Match the package path, not the process name.** The CLI is a Node process
  (`node .../@anthropic-ai/claude-code/cli.js`), and a wrapper named `claude` is
  the other spelling. Matching any token containing "claude" false-positives on
  an ordinary checkout, which is worse than no badge — the badge only earns its
  place if it is believed.

**Other agents ride the same table.** `AGENTS` in `claude.ts` lists Claude
Code, GitHub Copilot CLI, Codex and Gemini CLI, each as npm package paths plus
executable names, and every session carries an `agent`. `agentBadges` draws one
badge per agent present (`AgentGlyph.tsx` has the marks), and `stopWarning`
names the agent, or lists them when they differ. The types keep their `Claude`
names; renaming them was churn with no behaviour behind it. Three rules:

- **A package is matched with its trailing slash where a longer one shares its
  prefix.** `@github/copilot` also begins `@github/copilot-language-server`,
  an editor's completion backend and not an agent session.
- **Only Claude Code's signature has been checked against a real process
  table.** The other three are from each CLI's published package and binary
  names. A missing badge for one of them is a row to fix in `AGENTS`.
- **An agent with no process of its own cannot be seen.** Copilot Chat inside
  VS Code runs in the extension host with every other extension, so `top`
  shows the same row whether a chat is working or was never opened. It shows
  as an attached editor and nothing more.

Three arms of `ClaudeStatus` render as nothing (`none`, `not-applicable`, and a
container not yet polled) and one renders as an uncertain badge (`unknown`).
Keep them distinct: **the absence of a badge is how a card says stopping is
safe**, and "we could not tell" must not borrow that meaning.

**Scope is presence, not activity.** Working vs. idle vs. waiting on a prompt
would mean parsing session transcripts or IDE lock files under the container's
`~/.claude`; neither is a versioned interface. Presence is cheap and stable,
activity is neither.

v1 **annotates** the Stop button rather than gating it; a confirm dialog is the
follow-up, once the detection has been seen to be reliable against a real
daemon.

### Attached editors

Each card also says whether an editor is attached, from the SAME `top`
response `claudeStatus` already fetched — `parseAttachedEditors` in
`src/models/editor-session.ts`, folded with `parseClaudeProcesses` into one
`ContainerActivity` per container. That is why the verb is `containerActivity`
and not two verbs: it is one reading of one process table, and asking twice
would double the poll's Docker traffic to learn nothing extra.

- **It detects the SERVER, not the window.** VS Code and its forks all
  run one under `~/.<flavour>-server/bin/<commit>/`. The server outlives the
  window it served by a few minutes, so the signal is a superset of "a window is
  open" — which is the right way round: warning about a window that just closed
  costs a moment's thought, failing to warn about an open one costs the work in
  it. The badge says "attached", never "open".
- **Matched as a PATH SEGMENT** (`/.vscode-server/`), never as a bare word —
  the lesson `looksLikeClaudeCode` learned. Insiders is listed before stable
  because `.vscode-server-insiders` has `.vscode-server` as a prefix.
- **The rows layout draws each editor's own mark** (`EditorGlyph.tsx`), not a
  generic one. It was `⧉` — the same two-window glyph whatever was attached, on
  a list whose entire job is telling containers apart. The marks come from
  `react-icons`, which carries each product's real logo including a distinct
  one for Insiders; the table is flavour → component, the same shape as
  `editor/targets.ts`. Three rules hold it together:
  - **`react-icons` is a devDependency, and that is not a filing error.** Vite
    inlines the icons at build time, while electron-builder copies every
    PRODUCTION dependency into `app.asar` verbatim — so in `dependencies` it
    would ship 85 MB inside every installer to deliver four path strings that
    were already in the bundle. `bunx asar list release/linux-unpacked/resources/app.asar`
    is how that was confirmed, and how to confirm it again.
  - **The codicons are CC BY 4.0, so attribution is required**, not courteous.
    It lives in `docs/supply-chain.md`, which is the closed set to update when
    an editor is added — same failure mode as `ALLOWED_EXTERNAL_ORIGINS`:
    nothing breaks, and the obligation is silently unmet.
  - **Colours stay in `styles.css`**, on a class per flavour, for the reason
    every colour here is: one picked against the dark surface is the one that
    vanishes on the light one.

  The presenter supplies `{ flavour, name }` pairs because a View may not call
  `editorDisplayName`; the lint rule enforces that.

- **Stop does not close the window.** Stopping a container strands the window
  attached to it, so Stop is ANNOTATED, the same as it is for a Claude session.
  `stopWarning` folds both, and words them differently on purpose: an agent is
  ENDED by stopping, a window is STRANDED by it. Closing the window is its own
  action in the card menu; see "Closing the editor window".
- **It renames the card's button, and does not add one.** With a window
  attached the primary action reads **Focus** instead of **Open in VS Code**
  (`editorAction` in `presenters.ts`); the click is identical, because the CLI's
  behaviour is identical — handed a folder URI it resolves it against the open
  windows and raises the match, or starts a window when nothing matches. No
  flag is passed to get that: `--reuse-window` is a different and worse thing,
  taking over whichever window was last active.
- **There was a second button, and it could never have worked.** A quieter
  **New window** (`+` in the rows layout) sat beside Focus and sent
  `mode: 'new-window'`, which put `--new-window` on the command line. **VS Code
  will not open one folder in two windows.** It resolves the folder against the
  windows already open BEFORE deciding where to put it, so an open folder
  focuses its window whatever the flag says — the same refusal the GUI's "Open
  Folder" makes, deliberately (microsoft/vscode#35207), and inherited by every
  fork. The button appeared ONLY when an editor was attached, i.e. only in the
  case that is refused, so it focused every time — which is what a user
  reported. `OpenInEditorMode`, `parseOpenInEditorMode`, `newWindowFlag`, the
  IPC argument and the button were removed together; **do not reintroduce them
  piecemeal**, the same rule as the update-download verbs. The way back is a
  CLI that can spawn the second window, and there is none: duplicating a
  workspace is `workbench.action.duplicateWorkspaceInNewWindow`, a command
  inside a window with no command-line spelling.

### Closing the editor window

After a force stop the VS Code window is still there, reporting that its
container is gone. The card menu's **Close VS Code window** deals with it.
`src/models/editor-window.ts` is the decision, `src/main/editor/window-command.ts`
the pure argv and parsing, `src/main/editor/window.ts` the spawn.

- **There is no API for this, so it is a title match.** The `code` CLI cannot
  enumerate or close windows, and killing the renderer process produces VS
  Code's crash dialog and loses unsaved buffers. What is left is what a person
  does: find the window whose title holds `<workspace basename> [Dev Container`
  and ask the OS to close it. Windows posts `WM_CLOSE` from PowerShell, macOS
  clicks the close button through System Events (JXA, needs the Accessibility
  permission), Linux uses `wmctrl -i -c`.
- **It is a close REQUEST.** VS Code still prompts about unsaved files, which
  is the whole reason for not killing a process.
- **Exactly one match, or nothing happens.** `planWindowClose` answers `close`,
  `none` or `ambiguous`, and two windows with the same folder name are refused
  with a message rather than guessed between. Closing the wrong window is the
  one failure worse than closing none.
- **The verb takes a container id.** The title needle is built in the main
  process from its own copy of the container, and the window id comes from the
  main process's own listing. Both reach the helper as environment variables
  beside a constant script, never spliced into one, and the spawn is an argv
  with `shell: false`.
- **Offered whether or not an editor is attached.** The moment it is wanted is
  after the container died, when the process table that fed the attached badge
  died with it.
- **Known limits, said in the tooltip:** a customised `window.title` is not
  matched, native Wayland windows are invisible to `wmctrl`, and a machine
  without `wmctrl` gets a message naming it. **None of the three platform paths
  has been exercised on a real desktop yet**; the parsing and the plan are unit
  tested, the OS calls are not.

### Folders that are gone, and Remove

Deleting a project's folder does not delete its container, so the container
stayed in the list looking like any other, and Refresh could not help because
Docker's answer had not changed.

- **`GitStatus` has a `missing` arm**, set when the workspace folder itself
  answers `ENOENT` or `ENOTDIR`. It rides the existing 30s host-folder poll, so
  it costs no new verb and no new `stat`. Only those two codes count: a
  permission error or a timeout is still `unknown`, because "we could not look"
  must not render as "it is gone".
- **The card says so and changes its primary action.** `folderMissing` in
  `presenters.ts` supplies the chip and the note; Open, Terminal and Start give
  way to Remove, since none of them can work without the folder.
- **`remove` is behind a confirmation, and never touches a running container.**
  The main process refuses on its own copy of the state, whatever the renderer
  shows. It is `docker rm -v`: anonymous volumes go, named volumes and the
  workspace folder stay, and the confirmation says exactly that.
- **Refresh re-reads everything** (`refreshAll` in `useAppViewModel`):
  discovery, the folder poll, container activity and the project scan. It used
  to re-run discovery alone, which is why a deleted folder took up to 30s to
  show, and a deleted unbuilt project never left the list until a rescan.
- **`useDiscovery` exposes `sections`** (Running, Stopped) via `sectionGroups`.
  A compose project stays whole, under Running while any member is up.

### The workspace branch

Each card says which branch its workspace folder is on, read from `.git/HEAD`
on the **host** — `src/models/git.ts` is the pure half (`parseGitHead`,
`parseGitDirPointer`, `readableHostFolder`), `src/main/git/status.ts` does the
file reads, `useGitStatus` polls, `branchChip` in `presenters.ts` turns a
status into a chip, and `ContainerCard` gets a field.

- **The host filesystem, never `docker exec`.** A dev container's workspace is
  a bind mount of `devcontainer.local_folder`, so the checkout the container
  sees is the one on disk beside it. Two file reads, no Docker call, and an
  answer for a container that is STOPPED — which is when "which branch was that
  one on?" is most often asked. `git rev-parse` inside the container works only
  while it is running, only if git is installed in the image, and runs a
  program in a container this app did not build.
- **`readableHostFolder` normalises; `authorityFor` still must not.** The WSL
  arm becomes `\\wsl.localhost\<distro>\…` so Windows can open it. Safe here
  for the same reason it is safe in `comparableFolder`: nothing is launched from
  the result. A folder whose flavour does not match the host answers `undefined`
  rather than a guess.
- **Follow the `.git` FILE, not just the directory.** One worktree per agent is
  a common way to run several Claude Code sessions over one repository, and
  those are exactly the containers whose branch nobody can keep in their head.
  The pointer may be relative to the folder holding it.
- **The read is bounded** — four levels up, two seconds — because a host path
  can be a network share, a spun-down disk, or a UNC into a WSL distro that has
  stopped answering, all of which make `stat` block rather than fail.
- **`unknown` renders NOTHING, unlike the Claude badge's `unknown`.** That badge
  guards a click, so "we could not tell" has to be visible. A branch guards
  nothing, and `unknown` is the ordinary state of every card on a machine where
  the folders are not visible (boxwarden in its own dev container, a WSL path
  seen from macOS, a daemon over SSH) — a chip on all of them forever is how a
  chip stops being read. `none` and `unknown` stay separate arms regardless:
  one is an answer, the other is the absence of one.
- **One read per FOLDER, not per container.** Every service in a compose project
  carries the same label, so a five-service workspace would otherwise stat one
  `.git` five times a poll.

### Switching the branch

The chip is also a menu. `src/models/git.ts` holds the whole decision —
`parseBranchRefs`, `parseWorkingTree`, `branchSwitchBlockedReason`,
`canSwitchTo`; `src/main/git/branches.ts` runs `git`; `useBranches` owns the
open menu; `branchMenu` in `presenters.ts` folds a listing into rows.

- **This half needs git; the chip does not.** Reading a branch is two file reads
  (above) and works on a machine with no git installed. Changing one rewrites
  the index and the working tree, and the only correct implementation of that is
  git's own — so `branches.ts` shells out, and `git` being absent degrades to a
  menu that says so rather than to a chip that stops working.
- **A WSL workspace runs the DISTRO's git, over the distro's own path.** This is
  the one place the two halves need different spellings of the same folder, and
  it is `gitInvocation`'s whole reason for existing. `readableHostFolder` gives
  `\\wsl.localhost\<distro>\…` because that is what Windows can OPEN, which is
  right for `status.ts` and wrong here: the files belong to the Linux user, so
  Windows git sees an owner that is not the account it is running as and
  `safe.directory` — added after CVE-2022-24765 — refuses the repository
  outright. The fix is not to disable that check but to stop asking the wrong
  git, so the WSL arm is `wsl.exe -d <distro> --exec git -C /home/…`. Ownership
  then matches, and it is faster besides: 9P is a network filesystem and
  `for-each-ref` over one is slow enough to feel. **`--exec` and not `--`**, the
  same trap `containerExecArgv` documents at length. The argv rule is easier
  here than in `terminal/command.ts` and it is worth knowing why before anyone
  reaches for base64: nothing on this path goes through `wt.exe`, which is the
  layer that re-joins an argv into a command line.
- **`safe.directory` still gets a legible answer when it does fire** — a native
  Windows repo owned by another account, say. `parseDubiousOwnership` lifts
  git's OWN suggested command out of stderr and the menu shows it with a Copy
  button. Parsed and not rebuilt, for the raw-label reason: git spells a UNC
  path there as `%(prefix)///wsl.localhost/…`, an escaping rule that exists
  because `//` is meaningful to the config parser, and reconstructing it means
  reimplementing that rule on every platform. **It is never run for the user.**
  Writing that exception disables a check about whether a repository can be
  trusted, which is not a thing to do on a click nobody read.
- **It REFUSES rather than forces, and that is the feature.** A dirty tree, a
  branch another worktree holds, and the branch already checked out are all
  `{ ok: false, message }` naming what to do instead. There is no `--force`, no
  `--merge` and no stash anywhere in it: a stash boxwarden created is one the
  user has to remember to pop, and a discarded change is one nobody can get
  back. Same call as copying `devcontainer up` instead of running it.
- **The renderer picks; it never names.** `switchBranch(id, branch)` carries the
  one free-form string in the whole IPC surface, and it is not escaped and not
  sanitised — the main process re-lists `refs/heads` itself and refuses anything
  that is not in its own answer, so the only strings reaching `git checkout` are
  ones git printed moments earlier. Escaping would be modelling a parser;
  matching is modelling none. Same shape of argument as `encodeShellScript`.
- **The tree is re-read immediately before the checkout, not trusted from the
  menu.** A person can save a file between opening a popover and clicking in it,
  so `canSwitchTo` runs twice: once in `branchMenu` to decide what is greyed
  out, and once in `switchBranch` to decide what happens. The disabled row was
  never the check.
- **A disabled row always says why.** The whole point of refusing was to be able
  to explain, so a greyed item with no `title` is the one bug this feature
  cannot afford. The dirty-tree reason blocks EVERY row, so it is hoisted into
  one warning above the list instead of repeated into eight identical tooltips.
- **`%(worktreepath)` is set for the current branch too**, naming the worktree
  being asked. Carrying it through would disable the branch the user is on with
  a sentence pointing at their own folder, so `current` clears it.
- **Untracked files are excluded from the dirty check** (`--untracked-files=no`).
  git carries them across a checkout without complaint, so counting them would
  block switching on a repo whose only "change" is a `node_modules` its
  `.gitignore` missed. What is counted is what git will actually refuse over.
- **One menu open at a time, and the listing is discarded on close.** A cached
  listing goes stale the moment the user runs git in a terminal — which is the
  machine this app is for. `useBranches` also keeps a `wanted` ref, because
  `listBranches` spawns a process: without it, opening card A then card B lets
  A's slower answer render under B's name, which is a wrong answer that looks
  exactly like a right one.

### The release check

Once a day the main process asks GitHub for `/releases/latest` and, if
something newer exists, says which file this machine needs and how to install
it. Same split as everything else: `src/models/update.ts` is pure and holds the
whole decision — semver precedence, the payload parser, install-kind detection,
the asset match, the per-platform instructions. `src/main/update/github.ts` is
the one module that reaches the network, and it is the only one that imports
Electron; `src/main/update/check.ts` holds the clock and the cache, takes the
fetch as a parameter, and therefore has tests.

**It always checks, and on two install kinds it also installs.** The split is
by what the operating system lets an unsigned application do, and
`canSelfUpdate` in `src/models/update.ts` is the whole of it:

- **Windows (NSIS) and an AppImage update in place**, through
  `electron-updater`. Neither needs a code-signing certificate: an installer is
  run, or one file replaces another. The banner has one button: Update, then a
  progress bar, then Restart to update. A finished download also installs on
  the next ordinary quit.
- **macOS and a deb get the link and the steps**, as before. Squirrel.Mac
  refuses to swap an application with no Developer ID signature, and a deb
  means a privilege prompt in the middle of a click. The day there is an Apple
  certificate, `dmg` joins `canSelfUpdate` and nothing else changes.

`src/main/update/install.ts` is the state machine (`idle`, `downloading`,
`ready`, `failed`) and imports neither Electron nor `electron-updater`: the
updater arrives as a parameter, so it has tests. Five rules:

- **Nothing is downloaded until the user clicks.** `autoDownload` is off.
- **The two install verbs take no argument.** `downloadUpdate` and
  `installUpdate` name no URL, file or version; `electron-updater` reads all
  three from the release manifest of the repository compiled into the app, and
  the handler starts a download only while the main process's own status says
  an update is on offer.
- **Progress is polled, not pushed.** It rides on `updateStatus` as an optional
  `install` field, asked for once a second and only while a download is in
  flight. The bridge stays request and response in one direction.
- **A failed install leaves the manual steps on screen.** They are folded under
  a disclosure while the button works and unfolded when it does not.
- **The integrity check is the SHA-512 in `latest*.yml`.** That proves the file
  is the one the release names, over HTTPS from GitHub, which is the position a
  browser download is in. It does not prove the release is genuine; cosign
  does, and that check is still manual.

`latest*.yml`, the `.blockmap` files and the macOS `.zip` builds on every
release are what the updater reads. **Do not prune them from `release.yml`.**

There was an earlier in-app download and it was removed: `cancelUpdateDownload`,
`src/models/download.ts`, `src/main/update/{download,trust,verify}.ts`,
`crypto-compat.ts` and `@sigstore/*`. It was hand-rolled, ended at an installer
the user still had to run, and verified through a Sigstore/TUF chain that made
`tuf-repo-cdn.sigstore.dev` a hard dependency: unreachable, the app REFUSED to
install in wording a user cannot tell apart from "this release is forged". **Do
not bring that chain back into the update path.**

Cosign verification is unchanged and stays out of the critical path. `release.yml` still cosign-signs every
artefact and still attaches `sha256sums.txt` and one `.sigstore.json` per file;
the commands to check them are in the release notes, where a network that blocks
Sigstore costs a user one manual step instead of the whole update path. See
`docs/supply-chain.md`.

**Prerelease versions are an opt-in, off by default**, switched on the Settings
screen and held in `preferences.json` as `updates.prereleases`.

- **Opted out, the question is `/releases/latest`**, which GitHub itself
  answers without prereleases. Opted in, it is the first page of `/releases`,
  and `parseReleaseList` picks the newest BY VERSION, not by position: the list
  is ordered by creation date, and a patch to an old line can be created after
  a candidate for the next one.
- **A prerelease is known by its version as well as GitHub's flag.**
  `v1.3.0-rc.1` published without the box ticked is still a candidate.
  A draft is refused whatever the setting.
- **`foldUpdateStatus` checks again.** The remembered release in
  `preferences.json` may be a candidate from before the user opted out, so a
  prerelease `Release` folds to `current` unless `allowPrerelease` is set.
- **Changing the switch forces a check**, because the question changed. It does
  not turn checks on: with checks off the answer is still `disabled`.
- **`electron-updater` is told separately**, on every fetch
  (`updater.allowPrerelease`). Left alone it decides from the RUNNING version,
  so a user on a candidate would be kept on candidates after opting out.
- **Not yet run against a real prerelease.** The app has never published one.

Five things the check breaks on if they are forgotten:

- **A prerelease sorts BELOW the release it leads to.** Backwards, and everyone
  on the final 1.2.0 is prompted to "update" to the candidate it replaced.
- **The install KIND decides the instructions, not the platform.** Linux is a
  deb apt replaces in place and an AppImage the user overwrites by hand.
  `detectInstallKind` reads the AppImage runtime's own `APPIMAGE` variable and
  the install prefix, and answers `linux-unknown` rather than guessing.
- **The x64 deb is `amd64`.** electron-builder follows dpkg's architecture
  names for the deb and omits the architecture entirely from the default x64
  dmg and AppImage. One token table covers all of it; a per-target regex is how
  the deb ends up unmatched. Those filenames are an interface — renaming an
  artefact in `release.yml` breaks the match.
- **URLs from the response are checked against
  `https://github.com/sethcarney/boxwarden/releases/`, not `github.com`.**
  `shell.openExternal` only checks the origin, so origin alone would accept a
  link to any other repository on the site. The same parser guards the copy
  remembered in `preferences.json`, which is a file anything can write.
- **A failed check is not "up to date".** Separate arms, rendered differently,
  for the reason `ClaudeStatus` keeps `unknown` apart from `none`.

The check is skipped entirely when `app.isPackaged` is false, so `bun run dev`
and CI never contact GitHub — which also means `BOXWARDEN_FAKE_UPDATE=1` is the
only way to see the banner until a release exists. The fixture folds a
fabricated release through the real `foldUpdateStatus`, so the version
comparison, the asset match and the install instructions on screen are the
production ones.

### Layout and theme

Three layouts (`grid`, the default, `list`, `rows`), three themes (`auto`, the
default, `dark`, `light`) and two button styles (`words`, the default, `icons`),
typed and parsed in `src/renderer/view.ts`.

- **The shell is a sidebar and a page.** `views/AppSidebar.tsx` holds the five
  screens (Containers, Not built yet, Setup, Preferences, Settings), a sixth
  (Repositories) once plain repositories are turned on, the engine picker,
  and what is true right now: the engine, the last scan, the update line. It
  replaced a header and a footer that split controls by position rather than
  meaning. `AppPage` in `useAdvisories` names the screen. Below 760px the rail
  folds into a bar across the top with the same markup.
- **Preferences and Settings are two screens, split by who reads the value.**
  Preferences (`views/PreferencesView.tsx`) is how the app looks and which
  tools it opens: theme, layout, button style, editor, terminal. Settings
  (`views/SettingsView.tsx`) is what the app does, all of it held by the main
  process in `preferences.json`: plain git repositories, the global commands,
  update checks and prerelease versions. A new option goes on Settings when
  the main process decides something from it. Neither adds state. Settings
  binds `useProjects`, `useTerminals` and `useUpdate`. Preferences binds `useTheme`, `useEditors` and `useTerminals`.
- **The button style changes what is drawn, never what a control is.**
  `components/ActionLabel.tsx` keeps the words in the DOM in both styles
  (visually hidden under `icons`), so the accessible name is identical and the
  tests find buttons the same way. Under `icons` every button carries its name
  in `title`. The marks are codicons; the attribution rule in "Attached
  editors" covers them.
- **Rare and destructive actions sit in the card's `•••` menu** (Rebuild, Close
  VS Code window, Force stop, Remove). The menu and the remove confirmation are
  the browser's own `popover` elements with CSS anchor positioning, opened by
  `popoverTarget`, which is what lets a View have a menu while holding no state.
  Force stop also appears inline while a stop is in flight, because that is the
  moment it exists for. In jsdom a closed popover is hidden, so tests query
  those items with `hidden: true`.
- **The card action bar never wraps.** A wrapped bar put the menu button on its
  own row; the primary label gives way with an ellipsis instead, and the grid
  tracks are wide enough that it does not need to at ordinary sizes.

- **The layout is an attribute, not a component fork**: `data-layout` on the
  list element selects grid tracks in `styles.css`; the cards are the same
  markup in all three. `ContainerCard`'s `dense` prop is the only exception,
  and it only ever shortens a label — the full text stays in the `title`.
- **Persisted in `localStorage`, not `preferences.ts`.** The engine selection
  lives in the preferences file because the main process must apply it before
  the window opens; a view preference is read only by the renderer, so putting
  it there would buy a seventh IPC verb nothing.
- `auto` is resolved in `useTheme` (via the pure `resolveTheme`) so the light
  palette is written once and `data-theme` always names a concrete theme. The
  attribute is written in a `useLayoutEffect`, not a `useEffect`: the passive
  one runs after the first paint, so a light-theme user would see one frame of
  the dark palette on every launch.
- **Colours go through variables, including the incidental ones.** The rules
  that broke first when a light theme arrived were the inline
  `rgba(255,255,255,…)` glazes — a white wash is invisible on a white surface.

### Electron security posture

`src/main/index.ts` centralizes the hardening: sandboxed + context-isolated
renderer, CSP, permission handlers that deny everything except
`clipboard-sanitized-write`, blocked navigation/new-windows, and
`shell.openExternal` restricted to a four-origin allow-list. Two invariants to
preserve when touching this code:

- **Sender validation is object identity, not URL matching**:
  `isTrustedSender: (contents) => contents === mainWindow?.webContents`. This
  is also why `openInEditor` takes a container **id**, not a `DevContainer` —
  the main process looks up its own copy rather than trusting a renderer-
  supplied host path.
- **Launching never goes through a shell**: `src/main/editor/launch.ts` and
  `src/main/terminal/launch.ts` use `spawn` with an argv array, never
  `shell: true`. The URI embeds a hex-encoded host path that originates from a
  container label (i.e. attacker-influenced by anyone who can create containers
  on the daemon), and the terminal command line embeds the user's startup
  command verbatim.

Full checklist and rationale: `docs/electron-security.md`. Read it before
changing `webPreferences`, adding an IPC channel, or loading new content into
the window.

## TypeScript / lint conventions

Two separate `tsconfig`s because the renderer has DOM and no Node, and
main/preload have the reverse — one config can't express both:

- `tsconfig.base.json` — shared strictness
- `tsconfig.node.json` — `src/main`, `src/preload`, `src/models`, `src/shared`
- `tsconfig.web.json` — `src/renderer`, plus shared code

`exactOptionalPropertyTypes` is on: an absent optional field must be an
_absent key_, not `undefined`. Use conditional spreads:
`...(health === undefined ? {} : { health })`.

ESLint (`eslint.config.js`) uses type-aware rules (`strictTypeChecked` +
`stylisticTypeChecked`), split by environment the same way the tsconfigs are.
`no-floating-promises`/`no-misused-promises` are the ones that matter most in
an app that's mostly async I/O — use `void somePromise()` for deliberate
fire-and-forget. Test files relax `no-unsafe-argument`,
`no-unnecessary-condition`, and `no-unnecessary-type-assertion` because
fixtures deliberately construct malformed inputs.

### The layering rule is linted, not just documented

`eslint-plugin-mvvm` enforces the three-part layering rule above. The layers
are named explicitly in `settings.mvvm` rather than left to the plugin's
generic conventions, so classification tracks this repo instead of guessing —
the defaults also read `services/`, `api/`, `stores/` and `domain/` as Model,
and a future `src/main/services/` would silently start being linted as a layer
it is not.

| Layer     | What matches                                                               |
| --------- | -------------------------------------------------------------------------- |
| Model     | `src/models/`                                                              |
| ViewModel | `src/renderer/viewmodels/`, plus the pure `.ts` directly under `renderer/` |
| View      | the `.tsx` under `src/renderer/`                                           |

`presenters.ts`, `format.ts`, `grouping.ts` and `view.ts` are ViewModel, not
unclassified: they are the derivations a View binds to, and naming them is what
makes the direction _checked_ — an unclassified module is exempt from the rule,
so leaving them out would let `presenters.ts` import a component with nothing
to say so.

`src/main` and `src/preload` are deliberately out of scope. They are the impure
shells behind the IPC boundary, not an MVVM layer.

Four things follow, and three of them are ordinary ESLint rules rather than the
plugin, because the plugin cannot see them:

- **`no-state-in-view` runs in `strict`, not the preset's `warn-business`.**
  That mode only fires when `useState` sits beside a `fetch`/axios/TanStack
  call, and this app reaches Docker over `window.boxwarden` — it would never
  fire at all.
- **A View may not import `renderer/api.ts`.** That is `no-api-in-view`
  expressed in this app's terms: the plugin knows fetch and axios, and the
  bridge here is `getApi()`.
- **`src/models/` may not import from `renderer/`, `main/` or `preload/`** —
  rule 1 above, as a lint error.
- **A ViewModel may not import a component.** The plugin classifies a View by
  file extension and resolves relative specifiers on disk; with
  `verbatimModuleSyntax` on, every import here is written `./Foo.js` while the
  file is `Foo.tsx`, which resolves to nothing, so `viewModelImportsView` and
  `modelImportsView` never fire. Model and ViewModel are directory-matched and
  survive it. The `no-restricted-imports` guard covers the gap by path.

Type-only imports from Model into a View stay legal
(`allowTypeImportsFromModel`). A View renders a `DevContainer`; banning the
type would only mean duplicating it.

## Testing conventions

- `vitest run` covers the pure layer (label parsing, inspect mapping, URI
  construction, endpoint ordering, display formatting) — no daemon, no display,
  runs anywhere. The one impure exception is `projects/scan.test.ts`, which
  builds a tree under `mkdtemp` and tears it down: the rule is "no daemon and no
  display", not "no filesystem", and a directory walk's bugs show up nowhere
  else.
- Functions that would read the clock take `now` as a parameter
  (`relativeTime`, `statusLabel`); platform-dependent functions take
  `platform`/`homedir` as parameters (`candidateEndpoints`) — this is how
  tests assert fixed values instead of freezing globals. Follow the same
  pattern for new code that needs the clock or platform.
- Component tests opt into jsdom **per file** with `// @vitest-environment
jsdom` (not a glob) — jsdom costs ~1s of setup and a glob would triple
  suite time for non-component tests.
- `src/renderer/test-fixtures.ts` builds `DevContainer` values directly rather
  than running `mapContainer` (which lives in `src/main`, outside the
  renderer's tsconfig) — don't reach across that boundary in renderer tests.

**Test each layer at its own level, and only there.** The MVVM split exists so
that a behaviour has exactly one natural home:

| Layer     | Tested with                         | Fixtures                                  |
| --------- | ----------------------------------- | ----------------------------------------- |
| Model     | plain `vitest`, no DOM              | inline                                    |
| Presenter | plain `vitest`, no DOM              | `viewmodels/test-api.ts`                  |
| ViewModel | `renderHook` + jsdom, a fake bridge | `test-api.ts`, `test-notices.ts`          |
| View      | `render` + jsdom, a hand-built VM   | a literal `ProjectsViewModel` and friends |

Two rules that follow from it:

- **A View test asserts only on what is rendered.** When partitioning moved into
  `useProjects`, its test moved too — asserting the same fold through a DOM in
  `UnbuiltProjects.test.tsx` would have been testing it twice, slower.
- **Build the stub ViewModel outside the render callback.** `renderHook(() =>
useDiscovery(api, stubNotices(), …))` makes a new object every render, which
  gives every callback a new identity and re-runs the poll effect — the test
  then sees four `discover` calls where the app makes one.

## Working without Docker

```bash
BOXWARDEN_FAKE_DOCKER=1 bun run dev    # or: bun run dev:fake
```

Swaps in `FakeDockerBackend`, serving eight fixture containers through the
**real** `mapContainer` (see the fixture table in `docs/development.md` for
what each one exercises — Windows paths, compose, unparseable labels, WSL,
etc.). The main process logs a loud warning when this is active; never let a
fake container list be mistaken for a real one.

It also swaps in `src/main/git/fake.ts`, so the branch chips have something to
render — the fixture folders do not exist on anyone's disk. Gated on the same
switch rather than one of its own, which is what stops a real container list
from ever picking up a fabricated branch.

`BOXWARDEN_FAKE_UPDATE=1` is the same bargain for the update banner
(`src/main/update/fake.ts`): a release one minor version above this build,
carrying every artefact the release workflow attaches, folded through the real
`foldUpdateStatus`. It touches neither the network nor `preferences.json`, and
warns just as loudly. It also swaps in a pretend installer that counts to a
hundred and downloads nothing, so the Update button, the progress bar and
Restart can be looked at. The real install path only runs in an installed
build against a newer published release, and has not been run there yet.

## Working in the repo's own dev container

`bun run devcontainer:open` (`scripts/devcontainer-open.mjs`) builds/starts
the container via `devcontainer up`, then attaches an editor via
`code --folder-uri vscode-remote://dev-container+<hex>/<remoteWorkspaceFolder>`.
It uses docker-outside-of-docker, so boxwarden running inside it talks to the
**host's** daemon and sees the developer's real containers — but two things
don't work from inside it:

- **The Electron GUI** (no X11/Wayland forwarding).
- **Opening an editor** — `editor/resolve.ts` looks for `code` on the
  container's PATH, not the host's.

So: checks and main-process/Docker work happen in the container; GUI and
editor-launch work happen on the host. On rootless Podman hosts, the socket
path needs `BOXWARDEN_DOCKER_SOCKET` — see
`docs/development.md#podman-and-rootless-docker-hosts` for the full
troubleshooting path (this is a common source of confusing dev-container
startup failures).

## Releasing

Merging a version bump is the release. `.github/workflows/tag-release.yml` runs
when `package.json` changes on `main`, and if that version has no tag yet it
creates `v<version>` at the pushed commit and starts
`.github/workflows/release.yml` on it: verify, then one build job per OS, then
a single job that collects all three platforms' installers into one **draft**
GitHub release. A tag pushed by hand still starts `release.yml` directly.
`docs/releasing.md` is the procedure; six invariants hold it together:

- **The trigger is the file, the decision is the tag.** A dependency bump
  changes `package.json` and not the version; the tag exists, the run is a
  green no-op. `scripts/release-tag.mjs` holds the decision and is tested. It
  refuses an invalid version or `0.0.0` BEFORE creating anything. It makes no
  network request: the workflow lists the existing tags with `gh api` and the
  script compares against that list, so nothing read from `package.json` is
  ever sent anywhere. A listing that failed fails the job, never reads as
  "no such tag".
- **The release is dispatched, not left to the tag.** A tag created with the
  workflow's `GITHUB_TOKEN` does not fire `on: push` in another workflow;
  GitHub suppresses that on purpose. `workflow_dispatch` is the exception, and
  `gh workflow run release.yml --ref <tag>` gives the run a tag ref, so
  `github.ref_type`, the cosign certificate identity
  (`release.yml@refs/tags/v…`) and `--verify-tag` all behave as for a pushed
  tag. **Do not swap this for a PAT that pushes the tag**: it adds a stored
  secret to a pipeline whose point is having none.

- **`package.json` is the only version.** electron-builder reads it and nothing
  else, so `scripts/check-release-version.mjs` fails the run unless the tag is
  exactly `v<that version>` — before three platforms spend ten minutes building
  a number nobody can correct, because a published tag cannot be moved. It also
  refuses `0.0.0`, the placeholder the whole MVP carried, which is a valid
  semver string and would otherwise sail through a tag-match check.
- **The build jobs never publish.** They run `bun run dist:<os> -- --publish
never` and upload workflow artefacts; one later job creates the release.
  Three parallel electron-builder publishers race to create "the" draft and the
  loser silently makes a second one.
- **`check:release-version` is not in `bun run check`.** Both of its assertions
  are false on an ordinary branch — no tag, and the placeholder version — so it
  would fail every PR. It runs once, on the tag.
- **CI CODE-signs nothing, and says so.** `CSC_IDENTITY_AUTO_DISCOVERY: false`
  is set deliberately: left unset, electron-builder searches an empty keychain
  and reports the failure as a warning inside a green log, so an unsigned
  release looks exactly like a signed one. The unsigned-install boilerplate in
  `releasing.md` goes into every release's notes until there is a certificate.
  This is a **different thing** from the cosign signatures below, and neither
  substitutes for the other.

`publish:` in `electron-builder.yml` describes where an update _would_ come
from, not how this repo publishes — it is what puts the right provider into the
`latest*.yml` manifests. Those are what the installed app reads to update
itself on Windows and from an AppImage, so a release without them cannot be
installed from in place.

### Signing and provenance

The `publish` job also signs, and the ordering is load-bearing: signatures are
produced **before** `gh release create` and attached in the same call, so there
is never a draft holding unsigned assets and no separate upload step that can
silently fail. Then a fourth job generates SLSA provenance.

- **One `<name>.sigstore.json` per artefact**, not the older `.sig` + `.pem`
  pair — cosign v3 removed `--output-signature` and `--output-certificate` from
  `sign-blob`. `.sigstore.json` is also one of the extensions Scorecard's
  `Signed-Releases` check recognises; `.bundle` is not.
- **`sha256sums.txt` is signed too**, and is generated before signing so it
  covers the installers rather than the signatures over them. It is also the
  subject list handed to the SLSA generator.
- **Provenance comes from a reusable workflow, not a step.** The guarantee is
  that it is produced somewhere the build cannot reach; a step in the build job
  could write its own.
- **That generator is the one action in this repo referenced by TAG, not SHA.**
  It reads `github.action_ref` at runtime to pick its own binary release, and a
  SHA resolves to nothing. It looks exactly like the mistake everything else
  here is guarding against, which is why the comment beside it is long.

### The application icon

One 1024px source (`resources/icon.png`) for macOS and Windows, and a committed
directory of eight sizes (`resources/icons/`) for Linux. The split is not
tidiness — `.icns` and `.ico` are containers that hold every size in one file,
and Linux has no equivalent.

**A Linux desktop resolves an icon by NAME, through a closed set of sizes.** The
installed `.desktop` entry says `Icon=boxwarden`, never a path, and the lookup
searches the subdirectories of `/usr/share/icons/hicolor/` **that hicolor's own
`index.theme` declares** — 16, 22, 24, 32, 36, 48, 64, 72, 96, 128, 192, 256,
512, and no more. electron-builder passes a single PNG through unresized, so
`icon: resources/icon.png` installed exactly one file, into `hicolor/1024x1024/`,
which is not on that list. The build succeeded, the deb installed, the PNG
landed on disk, and Linux Mint drew a generic gear in its menu while macOS and
Windows were correct. **This is the third closed set in this repo that fails
silently** — the other two are `ALLOWED_EXTERNAL_ORIGINS` and the release
workflow's artefact names — and it is the only one where the failure is a
picture rather than a missing feature, which is why it survived three releases.

Four things follow:

- **The sizes are committed, not built.** A CI runner has no image tooling, and
  the fallback for a missing icon is a placeholder rather than an error.
  `bun run icons:generate` needs ImageMagick and is run by a human;
  `bun run check:icons` is pure Node and runs in `bun run check`.
- **`check:icons` IS in `bun run check`**, unlike `check:release-version`, whose
  assertions are false on an ordinary branch. Every assertion here is true on
  every branch, and the thing it guards has no other symptom.
- **`manifest.json` records the source's SHA-256** because nothing else can
  notice that the artwork was replaced and the sizes were not: the stale PNGs
  are valid files at the right dimensions showing the previous icon.
- **`linuxWindowIcon()` is a separate surface from the launcher icon.** X11 and
  Wayland give a window its icon either from `_NET_WM_ICON`, which Electron only
  sets when handed an `icon`, or by matching WM_CLASS against an installed
  `.desktop` entry — and the second route does not exist for an AppImage run out
  of the downloads folder. So `extraResources` stages the 256px file beside the
  packaged app, outside the asar because the loader is native code that does not
  go through Electron's asar shim. 256 and not 1024: `_NET_WM_ICON` is
  uncompressed ARGB over the wire.

## Supply chain

`docs/supply-chain.md` is the full picture, including the GitHub-side settings
that are not in any file. Four rules that touch code review:

- **Every third-party action is pinned to a full commit SHA with a `# vX.Y.Z`
  comment** — a tag is a pointer its owner can move, i.e. a standing grant of
  code execution on a runner holding this repo's token. Dependabot rewrites the
  SHA and the comment together. The SLSA generator is the single documented
  exception above.
- **Every workflow declares a top-level `permissions:`**, read-only, with
  writes granted per job. `contents: write` lives only in the job that creates
  the release and the job in `tag-release.yml` that creates its tag.
- **`*.property.test.ts` files are fast-check property tests**, sitting beside
  the module they cover. They are not a second copy of the example tests: the
  example test names the attack, the property test finds the case nobody named.
  They already found one — `stripJsonc`'s trailing-comma pass was a regex over
  the whole document and rewrote a `,}` that was inside a string. Scorecard's
  `Fuzzing` check also detects them, by the `from 'fast-check'` import in any
  `.ts` file.
- **Adding a link to `advice.ts` still means adding its origin to
  `ALLOWED_EXTERNAL_ORIGINS`.** Unchanged, and unrelated to any of the above —
  it is listed here because it is the other closed set in this repo that fails
  silently.

## Docs

- `docs/architecture.md` — process model, path spaces, discovery, grouping (fuller version of the above)
- `docs/development.md` — Podman/rootless setup, fixtures, testing/lint rationale
- `docs/electron-security.md` — full security checklist and rationale
- `docs/supply-chain.md` — Scorecard, signed releases, and the GitHub settings that bind them
- `docs/running.md` — the three ways to run the app, troubleshooting table
- `docs/releasing.md` — cutting a version: the tag, the workflow, the draft
- `docs/roadmap.md` — what's still open, and what's next

The README's status line matters, and it has changed: every feature has now been
exercised on real machines — macOS, Linux and Windows, against real container
engines, real editor installs, real terminal emulators, and a real release coming
back from `/releases/latest`. **Do not reintroduce the "unverified against a real
daemon" framing** that the docs carried through the whole MVP; the current ledger
is `docs/roadmap.md#what-has-been-verified`.

Three things are still genuinely unproven, and they are the ones to keep saying
out loud: the macOS/Windows builds are **not code-signed or notarised**, **arm64
has never been launched** on any platform, and the **ASAR integrity fuse is off**.
That trio is why the app is still `0.x` — see `docs/releasing.md`.
