# Development

How the pieces fit and why they are the way they are. For getting the thing
_running_ — opening the dev container from a terminal, developing on the host,
building and installing it — see [running.md](./running.md).

## Prerequisites

Node 22 and Bun. Both are provided by the dev container
(`.devcontainer/devcontainer.json`); on the host, match the versions pinned
there.

Bun is the package manager and script runner **only** — it is never the
runtime. Electron ships its own Node inside Chromium and executes main and
renderer code in _that_ interpreter; `bun run dev` merely spawns the electron
binary. See the long comment in `devcontainer.json` for why this is not a
preference that can be revisited.

## Podman and rootless Docker hosts

The dev container bind-mounts the host's container-runtime socket in
(docker-outside-of-docker — see `devcontainer.json` for why it is not
docker-in-docker). The feature hardcodes the **host** side of that mount to
`/var/run/docker.sock`, which does not exist when the runtime is rootless:

| Host runtime                   | Socket                                |
| ------------------------------ | ------------------------------------- |
| Docker Engine (rootful)        | `/var/run/docker.sock` — the default  |
| Docker Desktop (incl. Windows) | `/var/run/docker.sock` via its shim   |
| Podman (rootless, the default) | `$XDG_RUNTIME_DIR/podman/podman.sock` |
| Docker rootless mode           | `$XDG_RUNTIME_DIR/docker.sock`        |

`devcontainer.json` restates the mount so the host path can be redirected with
`BOXWARDEN_DOCKER_SOCKET`. For rootless Podman on WSL or Linux:

```bash
systemctl --user enable --now podman.socket        # creates the socket
ls -l "${XDG_RUNTIME_DIR}/podman/podman.sock"      # confirm it exists

echo 'export BOXWARDEN_DOCKER_SOCKET="${XDG_RUNTIME_DIR}/podman/podman.sock"' >> ~/.bashrc
```

The variable is read from the environment of whatever launched the editor, not
from inside the container, so it has to be exported **before** the editor's
server starts. Reopening the window is usually enough; if the variable is still
unset, the WSL server is holding the old environment — `wsl --shutdown` from
Windows (or restarting VS Code entirely) picks it up. `env | grep BOXWARDEN` in
a VS Code terminal on the host side is the quick way to tell.

Unset it to go back to Docker; do not set it to the empty string. The CLI's
default only applies when the variable is _absent_, and an empty value expands
to an empty mount source.

Podman also needs, in VS Code settings:

```json
"dev.containers.dockerPath": "podman",
"dev.containers.dockerComposePath": "podman-compose"
```

`--userns=keep-id` and `--security-opt label=disable` are added by the Dev
Containers extension itself when the runtime is Podman on Linux; they do not
belong in this repo's config.

**What the failure looks like if the socket is wrong.** The image builds fine
and then the container exits during startup, so the error arrives at the very
end of a run that looked healthy:

```
Error: Command failed: podman run ... --entrypoint /bin/sh <image> -c echo Container started
Exit code 1
```

The feature's entrypoint (`/usr/local/share/docker-init.sh`) runs
`stat -c '%g' /var/run/docker-host.sock` under `set -e` to find the socket's
group, and nothing at that path kills the entrypoint before it ever reaches
`exec "$@"` — which is why the message names the container command rather than
the socket. Scroll **up** in the Dev Containers log for the real line: either a
`stat` error, or a mount error from Podman about the missing source.

Two related notes for Podman specifically. Under `--userns=keep-id` a
newly-created named volume can come up root-owned, which is what the
writability reclaim at the top of `post-create.sh` is for. And whichever socket
gets mounted is the one the app itself talks to, so on a Podman host boxwarden
is exercising Podman's Docker-compatible API — `endpoint.ts` already probes
`$XDG_RUNTIME_DIR/podman/podman.sock`, so this is a supported configuration
rather than a workaround.

`bun run check:devcontainer` asserts the mount is still present and still
parameterized.

## Commands

```bash
bun install          # electron's postinstall downloads a ~100MB binary
bun run dev          # electron-vite dev server, HMR on the renderer
bun run dev:fake     # same, against fixtures instead of a real daemon
bun run build        # bundles main, preload, renderer into out/
bun run start        # preview the production build
bun run test         # vitest, no Docker or display required
bun run typecheck    # both halves — node and web configs
bun run lint         # eslint, type-aware
bun run format       # prettier --write
bun run check        # typecheck + lint + format + test + devcontainer assertions

bun run package      # build + electron-builder --dir: an unpacked app, no installer
bun run dist         # build + installers for the host OS, into release/
bun run dist:mac     # ...or :linux, or :win

bun run devcontainer:open   # devcontainer up, then attach an editor to it
```

The last four are covered in [running.md](./running.md); `electron-builder.yml`
is where the packaging decisions live.

`trustedDependencies` in `package.json` lists `electron` and `esbuild` because
Bun blocks dependency lifecycle scripts by default, and Electron's postinstall
is what fetches its binary. Without it the install "succeeds" and the app then
refuses to launch.

## CI

`.github/workflows/check.yml` runs `bun run check` and `bun run build` on every
pull request, and on every push to `main`.

Both triggers matter. The pull request run is what stops a mistake reaching
`main`; the `main` run catches the case a per-PR check cannot see, where two
branches are each green on their own and red once both have landed. That is not
hypothetical here — the `mvvm/no-state-in-view` rule and a View holding three
`useState` calls arrived in separate pull requests, and `main` failed its own
lint for two merges afterwards.

CI runs the same `check` script a developer runs, rather than listing the steps
again in YAML, so the two cannot drift.

It installs with `ELECTRON_SKIP_BINARY_DOWNLOAD=1`, which saves a ~100MB
download per run. Nothing in the job launches Electron: typecheck, lint and the
tests never touch the binary, and `electron-vite build` only bundles. The binary
is what `bun run dev`, `start` and `dist` need — see the note above about
`trustedDependencies`, which is the same fact from the other side.

## Working without Docker

```bash
BOXWARDEN_FAKE_DOCKER=1 bun run dev
```

This swaps `DockerodeBackend` for `FakeDockerBackend`, which serves eight fixture
containers through the **real** `mapContainer`. The fixtures deliberately cover
the cases least likely to exist on your own machine and most likely to render
badly:

| Fixture          | What it exercises                                                               |
| ---------------- | ------------------------------------------------------------------------------- |
| `webapp`         | Running, healthy, one published and one unpublished port; a forwarded SSH agent |
| `api-service`    | Cleanly exited                                                                  |
| `platform`       | Compose-managed — the `compose` tag; SSH agent declared and **not** mounted     |
| `reporting-tool` | Windows host path, no `WorkingDir` → `/workspaces/<basename>` fallback          |
| `legacy-thing`   | Unparseable label → degraded row, exit code 137                                 |
| `infra-scripts`  | Paused, WSL UNC path                                                            |
| `old-prototype`  | Exited, and its folder reads as missing: the Folder not found card, and Remove  |

`webapp`'s fixture carries decoy environment variables — a `DATABASE_URL`, a
`NODE_ENV` — beside its `SSH_AUTH_SOCK`. They are as much the point of that
fixture as the socket is: that is the shape of a real environment block, and
only `SSH_AUTH_SOCK` may survive `mapContainer`. `platform` is the silent
failure, left inside the compose group because that is where the mistake is
easiest to make and hardest to spot.

The fake also serves fixture `top` responses through the **real**
`parseClaudeProcesses`, so the Claude Code badge is exercised without an agent
running anywhere. Between them they cover every arm of `ClaudeStatus`:

| Fixture          | Claude Code status                                                   |
| ---------------- | -------------------------------------------------------------------- |
| `webapp`         | One session, Docker's `ps -ef` column layout (`STIME`, no `ELAPSED`) |
| `platform` (app) | Two sessions, Podman's layout — one of them via the wrapper script   |
| `reporting-tool` | Node processes that are **not** Claude Code → no badge               |
| `infra-scripts`  | A response the parser cannot read → the "could not tell" badge       |
| everything else  | An ordinary process table → no badge                                 |

It also answers the branch reads, since the fixture folders exist on nobody's
disk (`src/main/git/fake.ts`). `webapp` is on `main`, `api-service` on
`feature/rate-limiting`, both `platform` services on `release/2026.08` — one
folder, two cards, which is what proves the batch reads a folder once —
`infra-scripts` has a detached HEAD, and the rest answer `none`.
`reporting-tool`'s Windows path never reaches the seam at all on a Linux or
macOS host: `readableHostFolder` refuses it, which is the "could not look" arm
rendering as no chip.

The fake also reports **three** reachable engines (a Docker socket, a podman
machine pipe, and a podman inside a WSL distro) and a WSL status with one distro
missing socat. The fixtures round-robin across those engines, so the engine
picker visibly filters the list rather than being a setting with no observable
effect.

That is deliberately the awkward arrangement rather than the tidy one: the
engine picker and every WSL advisory were otherwise unreachable without owning a
Windows machine in a particular state of disrepair, and those are exactly the
screens that have to be right for a user whose setup does not work.

The main process logs a loud warning when this is on. A fake container list the
user believes is real is the worst possible failure for this app. The fake's
socket paths say `(fake)` out loud for the same reason — that string reaches
the `docker exec` command line the terminal shows, where a plausible-looking
`/var/run/docker.sock` would be an invitation to believe the fixtures.

Everything the UI does works against the fixtures except the two things that
leave the app: opening an editor, and opening a terminal. The Terminal button
resolves a real emulator and builds a real exec line, then fails at the daemon
that is not there — which is the correct outcome, and still exercises emulator
resolution, quoting, and the startup-command round trip. Because the fixtures
round-robin across the three fake engines, one in three of them produces a
`wsl.exe -d dev --exec` command line, which is the arm of `containerExecArgv` least
likely to be looked at otherwise.

## Working on the update banner

```bash
BOXWARDEN_FAKE_UPDATE=1 bun run dev
```

Same bargain as the fake Docker backend, and needed for a subtler reason now that
releases exist: the banner only appears on a machine running an **older**
boxwarden than the newest published one, so anyone working on the current version
cannot see it — and `bun run dev` never asks GitHub at all, because
`app.isPackaged` is false.

`src/main/update/fake.ts` announces a release one minor version above this build,
carrying **every** artefact `.github/workflows/release.yml` attaches — both dmgs,
both AppImages, both debs and the NSIS installer — and folds it through the real
`foldUpdateStatus`. So the version comparison, the per-platform asset match and
the install instructions on screen are the production ones; only the release is
invented.

It never touches the network and it never writes to `preferences.json` — "Not
now" and "Stop checking" work, in memory, for as long as the window is open.
Like the Docker fake, it logs a loud warning: a fabricated update that somebody
believes is real sends them looking for a download that does not exist.

Without it, `bun run dev` reports `development build` in the sidebar and makes no
request — there is nothing to compare a development build against, and nothing to
advise.

## Why there is no in-app download

boxwarden checks for a new release and links to it. It does not fetch the
artefact and does not run the installer, and that is deliberate — if you are
here because you expected a progress bar, this is the note that explains where
it went.

It used to be there: the app downloaded the artefact, checked it against
`sha256sums.txt`, and verified a Sigstore bundle chained to a TUF-fetched trust
root with the certificate pinned to this repository's release workflow. It was
removed in favour of the link, for three reasons that compound:

1. **The app cannot swap its own bundle** without a code-signing certificate,
   which this project does not have. So the in-app download ended at exactly
   the installer a browser download ends at, with the same Gatekeeper or
   SmartScreen warning after it. The saving was one download.
2. **`tuf-repo-cdn.sigstore.dev` is a different host from GitHub**, and the
   TUF refresh went through `tuf-js` → the global `fetch` — Node's, which uses
   neither the system proxy nor the OS certificate store — while the release
   check went through Electron's `net.fetch`, which uses both. A corporate
   network where GitHub worked and Sigstore did not was the ordinary case, not
   the exotic one.
3. **The failure mode read as an accusation.** Unable to reach the trust root,
   the app refused to install and said so in wording no user can distinguish
   from "this release is forged". An updater that works on some networks and
   cries tampering on others is worse than one that hands you a link.

There was also a runtime bug worth recording, because it is the kind of thing
that will bite anything else in this app that verifies a signature: Electron
links BoringSSL, which — unlike Node's OpenSSL — will not infer a digest for an
EC key, and `@tufjs/models` and `@sigstore/core` both call
`crypto.verify(undefined, …)`. Both read the throw as "this key did not sign
it", so the symptom was `root was signed by 0/3 keys` four layers up, which
reads like a tampered release rather than a missing default. Signature
verification could never have succeeded in ANY packaged build, on any platform,
until a compatibility shim was added — and it was not discoverable until a
release existed to download.

Releases are still signed. `release.yml` cosign-signs every artefact and
attaches `sha256sums.txt` plus one `.sigstore.json` per file; the release notes
carry the commands to verify them by hand. See `docs/supply-chain.md`.

The way back, if it ever comes back, is a code-signing certificate plus
`electron-updater` — which does the download, the verification and the bundle
swap as one thing. Re-adding a hand-rolled fetch would be rebuilding a worse
version of what the certificate buys outright.

## Two TypeScript projects

The renderer has DOM and no Node; main and preload have the reverse. One config
cannot express that, so:

- `tsconfig.base.json` — strictness settings, shared
- `tsconfig.node.json` — `src/main`, `src/preload`, `src/models`, `src/shared`
- `tsconfig.web.json` — `src/renderer`, plus the shared code
- `tsconfig.json` — solution file, references both

`exactOptionalPropertyTypes` is on, so an absent optional field must be an
_absent key_, not `undefined`. Hence the conditional spreads throughout
`mapping.ts` and `endpoint.ts`:

```ts
...(health === undefined ? {} : { health }),
```

## Testing

`vitest run`. The suite covers the pure layer — label parsing, inspect
mapping, URI construction, terminal command assembly, preference parsing,
endpoint ordering, display formatting — so it needs neither a daemon nor a
display and runs anywhere.

`src/main/terminal/command.test.ts` is worth reading before touching anything
it covers. The quoting functions are the only thing standing between a
user-authored startup command and the host shell, so the tests feed them a
deliberately hostile command and assert on containment rather than on output
formatting.

The one impure exception is `src/main/projects/scan.test.ts`, which builds a
tree of `.devcontainer` directories under `mkdtemp` and removes it afterwards.
The rule the suite keeps is "no daemon and no display", not "no filesystem",
and a directory walk is precisely the code whose bugs — a depth limit off by
one, a `.devcontainer/<variant>/` silently dropped, `node_modules` walked into
— appear nowhere but against a real filesystem.

Functions that would otherwise read the clock take `now` as a parameter
(`relativeTime`, `statusLabel`), and platform-dependent functions take
`platform`/`homedir` as parameters (`candidateEndpoints`). Both are so that
tests assert on fixed values instead of freezing globals.

Component tests opt into jsdom per file with a docblock:

```ts
// @vitest-environment jsdom
```

Per-file rather than a glob because jsdom costs about a second of setup, and
paying it on every mapping test would triple the suite's runtime for nothing.

ViewModel tests get two fixtures of their own: `viewmodels/test-api.ts` (a
`BoxwardenApi` whose every method is a `vi.fn`, plus snapshot and scan builders)
and `viewmodels/test-notices.ts` (a recording `NoticesViewModel`). Build the
stub **outside** the `renderHook` callback — a new object per render gives every
callback a new identity and re-runs the poll effect, so the test sees four
`discover` calls where the app makes one.

`src/renderer/test-fixtures.ts` builds `DevContainer` values directly rather
than running `mapContainer` over inspect JSON. That is deliberate: the mapper
lives in `src/main`, which the renderer's tsconfig does not include, and
reaching across that boundary in a test would quietly undo the separation the
two TypeScript projects exist to enforce.

## Verifying the UI headlessly

The app was smoke-tested in CI-like conditions with `xvfb-run` plus a
screenshot capture. Three gotchas if you repeat it:

- `app.enableSandbox()` means `--no-sandbox` is refused, so the app **cannot
  run as root**. Run as an unprivileged user and ensure
  `node_modules/electron/dist/chrome-sandbox` is `root:root` mode `4755`.
  Passing `--no-sandbox` anyway does not degrade gracefully: every child
  process aborts and respawns in a loop, and the app hangs without a window.
- Electron needs a D-Bus session for some subsystems; the errors it logs
  without one are noise, not failures.
- Driving the IPC surface from the harness is more informative than a
  screenshot. `BrowserWindow.getAllWindows()[0].webContents.executeJavaScript`
  can call `window.boxwarden` directly, which is how the terminal path was
  checked end to end: `listTerminals` against an installed `xterm`,
  `setStartupCommand` through to `preferences.json`, and `openTerminal`
  returning the exec line. Feeding that line back through `sh -c` with a script
  that prints its argv is the cheapest proof the quoting holds.

## Linting

ESLint runs with type-aware rules (`strictTypeChecked` +
`stylisticTypeChecked`). The rules that earn their keep in an app that is
mostly async I/O are `no-floating-promises` and `no-misused-promises`;
`void somePromise()` is the intended way to say "fire and forget on purpose".

Config splits by environment the same way the tsconfigs do, so a stray
`document` in main-process code is an error rather than something that
typechecks and crashes at runtime.

Four rules are deliberately relaxed, each with the reason inline in
`eslint.config.js`: `restrict-template-expressions` allows numbers,
`no-confusing-void-expression` allows arrow shorthand, `dot-notation` allows
index-signature access (`process.env['FOO']`), and
`switch-exhaustiveness-check` accepts a `default` as covering a union.

## Before committing

```bash
bun run check
```
