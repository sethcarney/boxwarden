# Releasing boxwarden

How a commit becomes something a person can download and install on macOS,
Linux, or Windows.

The short version: **bump the version, merge it, edit the draft, publish.**
Nobody pushes a tag. A version bump landing on `main` is tagged by
[`.github/workflows/tag-release.yml`](../.github/workflows/tag-release.yml),
which then starts
[`.github/workflows/release.yml`](../.github/workflows/release.yml) on that
tag.

```
  package.json version changes on main
        │
   tag-release:  no tag for it yet?  ─►  create v<version>  ─►  start release on the tag
                                                                   │
        verify  ─►  build ×3 (mac/linux/win)  ─►  draft release  ◄─┘
                                                      │
                                              you read it and publish
```

---

## Cutting a release

### 1. Decide the version

Semver, and the tag is the version with a `v` in front of it — `0.1.0` →
`v0.1.0`. A prerelease (`1.0.0-rc.1`) is marked as one on GitHub automatically,
so it does not become the "latest release" a download link resolves to. Use one
for anything you want people to try without treating it as the recommendation.

Stay in `0.x` while the builds are unsigned and arm64 has never been launched —
those are the
[two things still open](./roadmap.md#what-has-been-verified), and a `1.0` that
warns on first launch on two of three platforms is claiming something it has not
earned.

### 2. Bump `package.json`

```bash
# edit "version" in package.json, then:
bun run check:release-version     # sanity-check the number before it is merged
git commit -am "Release v0.1.0"
```

**`package.json` is the only version there is.** electron-builder reads it and
nothing else; it is what ends up in `boxwarden-0.1.0.dmg`, in the About box,
and in every bug report. The tag is just a name pointing at the commit that
produced it. `bun.lock` does not record the root version, so bumping it does
not touch the lockfile.

### 3. Merge it

Get that commit onto `main`, by pull request like any other change. That is the
whole step.

`tag-release.yml` runs on every push to `main` that touches `package.json`, and
asks one question: **is there a tag for this version yet?**

- **No.** It creates `v<version>` at the merged commit and starts `release.yml`
  on that tag.
- **Yes.** `package.json` changed for some other reason, a dependency bump most
  often, and the run ends green having done nothing.

That is why the trigger can be the file rather than a diff of the version
field: comparing against "the previous commit" is something a squash, a revert
and a force-push each get wrong differently, while "does the tag exist" has one
answer. The decision is `scripts/release-tag.mjs`, which is tested, and it
judges the version with the same checks `verify` runs, before a tag exists. An
invalid version or `0.0.0` fails the run with nothing created.

Two things about how it starts the release, because both look like mistakes:

- **It dispatches `release.yml` instead of relying on the tag.** A tag created
  with a workflow's own `GITHUB_TOKEN` does not trigger `on: push` in another
  workflow. GitHub suppresses that deliberately, so workflows cannot set each
  other off in a loop. `workflow_dispatch` is the documented exception. Run on
  the tag, it gives `release.yml` the same ref a pushed tag would: the
  signatures still name `release.yml@refs/tags/v…`, and the commands in
  SECURITY.md verify them unchanged.
- **It uses no stored secret.** A personal access token that pushed the tag
  would fire `on: push` and save the dispatch, at the price of a long-lived
  credential with write access in a pipeline that otherwise has none.

**Pushing a tag by hand still works** (`git tag v0.1.0 && git push origin
v0.1.0`) and starts `release.yml` directly. If you do, push the commit first:
a tag that arrives before its commit is on `main` documents itself with a diff
nobody can see.

### 4. Wait for the workflow

Four jobs, in this order:

| Job          | Runs on              | What it does                                                                                                                                   |
| ------------ | -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `verify`     | ubuntu               | `bun run check`, then `check:release-version` — the tag must equal `v<package.json version>`                                                   |
| `build`      | macos/ubuntu/windows | `bun run dist:<os> -- --publish never`, then uploads the installers as workflow artefacts                                                      |
| `publish`    | ubuntu               | Collects all three platforms' artefacts, writes `sha256sums.txt`, cosign-signs everything, creates **one draft release** with the lot attached |
| `provenance` | (reusable workflow)  | SLSA Build L3 provenance for the same set, attached to the draft as `multiple.intoto.jsonl`                                                    |

`verify` exists because a tag can point at any commit, including one that never
went through a pull request — `check.yml` gates `main`, it does not gate this.
`build` does not publish, because three jobs each creating "the" release race
each other and the loser quietly makes a second draft.

`publish` signs **before** it creates the release, in the same job, so the draft
never exists holding unsigned assets. `provenance` is a separate reusable
workflow rather than a step, because the point of provenance is that the build
cannot reach the thing attesting it. Both are covered in
[supply-chain.md](./supply-chain.md#releases).

`fail-fast` is off: if Windows breaks, macOS and Linux still finish, so you
learn "only Windows is broken" instead of "something is broken".

### 5. Edit the draft, then publish it

The draft has generated notes (the merged PRs since the last tag), every
installer, a `.sigstore.json` beside each one, `sha256sums.txt`, and
`multiple.intoto.jsonl`. Two things to add before pressing **Publish release**:

- **A sentence about what actually changed**, above the generated list. The
  generated list is a changelog, not a summary.
- **The install preamble below**, because the builds are not code-signed and
  every platform will interpose on first launch. Somebody who is not expecting
  that reads it as "this app is malware".

Check the `.sigstore.json` files are there before publishing. Their absence
means the signing step failed, and a release published without them cannot be
retro-signed — the certificate is bound to the workflow run.

```markdown
### Install

- **macOS** — open the `.dmg`, drag boxwarden to Applications. The build is
  unsigned and un-notarised, so Gatekeeper refuses it on first launch:
  right-click the app and choose _Open_.
- **Linux** — prefer the `.deb` (`sudo apt install ./boxwarden_<version>_amd64.deb`).
  It sets up `chrome-sandbox` and installs an AppArmor profile the AppImage
  cannot, which Ubuntu 24.04 needs. The `.AppImage` is for everywhere else:
  `chmod +x` and run it.
- **Windows** — run `boxwarden-setup-<v>-<arch>.exe`. Per-user, no admin rights. The build is
  not code-signed, so SmartScreen interposes: _More info_ → _Run anyway_.

boxwarden checks for a newer release once a day and, when there is one, names
the artefact for the machine it is running on, links to it, and lists the steps
above. On Windows and from an AppImage it also offers to install it in place;
see `docs/development.md#how-the-in-app-update-works-and-what-it-replaced`.
macOS and the deb keep the link, because swapping a macOS application needs a
CODE signature these builds do not have.

Which makes the release notes the place verification actually happens, for
anybody who wants it — so the section below is not boilerplate.

### Verify what you downloaded

Every artefact is signed with cosign and carries SLSA provenance. See
[SECURITY.md](https://github.com/sethcarney/boxwarden/blob/main/SECURITY.md#release-verification)
for the commands.
```

[running.md](./running.md#3-installing-it-on-your-computer) is the longer
version of that, including uninstalling.

---

## What gets attached

Per platform, from `release/`:

| Platform | Artefacts                                                                              |
| -------- | -------------------------------------------------------------------------------------- |
| macOS    | `boxwarden-<v>.dmg`, `boxwarden-<v>-arm64.dmg`, matching `-mac.zip`s, `latest-mac.yml` |
| Linux    | `boxwarden-<v>.AppImage`, `boxwarden_<v>_amd64.deb` (plus arm64), `latest-linux.yml`   |
| Windows  | `boxwarden-setup-<v>-<arch>.exe`, `latest.yml`                                         |

Plus a `.blockmap` beside each installer that has one.

The unpacked application directories electron-builder also leaves in `release/`
(`mac/`, `linux-unpacked/`, `win-unpacked/`) are deliberately **not** uploaded —
they are the same bytes as the installers, unzipped, and nobody installs from
them.

The `latest*.yml` manifests, the `.blockmap` files and the macOS `.zip` builds
look like clutter and are not. They are what `electron-updater` reads: the
installed app on Windows, and an AppImage, update themselves from
`latest*.yml`, and a release published without it cannot be installed from in
place. The blockmaps make that download differential. The macOS zips are
unread until there is an Apple certificate, and are kept for the same reason
the manifests were before this: the build that will need them is the one
already installed.

### Which architectures

macOS x64 and arm64 both come off the arm64 runner: electron-builder downloads
the other architecture's Electron distribution and packages it, which is the
one cross-build in this matrix that is genuinely reliable. Linux and Windows
build both arches on their own x64 runner the same way.

The x64 builds have been installed and run on all three platforms.
**arm64 on any platform has never been launched** — see
[roadmap.md](./roadmap.md#what-has-been-verified). It is packaged and attached to
every release regardless, which means the Apple Silicon dmg is the default
download for most current Macs and the one nobody has opened.

---

## Dry-running the pipeline

Run the workflow by hand from the Actions tab (**release** → _Run workflow_)
**on a branch**. It builds all three platforms and uploads the artefacts, and
creates **no** release — the `publish` job is gated on the ref being a tag.

The same button with a **tag** chosen is not a dry run: it is the real release
for that tag, which is how `tag-release.yml` starts one and how you restart one
that failed.

Use it for two things:

- Proving a change to the workflow or to `electron-builder.yml` before a tag
  exists to live with.
- Getting installers to try on a real machine. The artefacts are on the run's
  summary page for 7 days.

The version check still runs on a dry run, minus the tag comparison: it cannot
compare against a tag that does not exist, but it still refuses `0.0.0`.

Locally, the same builds are `bun run dist:mac` / `:linux` / `:win` — but
[cross-building mostly does not work](./running.md#3-installing-it-on-your-computer),
which is the reason this workflow exists.

---

## Why `check:release-version` is not part of `bun run check`

`bun run check` runs on every pull request. The version check's whole job is to
reject the placeholder `0.0.0` and to demand a tag that matches — neither of
which is true on an ordinary branch, and both of which would then fail every
PR. It runs where it means something: once, in `verify`, on the tag.

It is still worth running by hand at step 2. `tag-release.yml` applies the same
checks before it creates anything, so a bad version can no longer become a tag,
but finding out before the merge is cheaper than after it.

---

## What this process does not do

All three are tracked in
[roadmap.md](./roadmap.md#5-packaging--signing-notarisation-updates).

- **Signing and notarisation.** `CSC_IDENTITY_AUTO_DISCOVERY: false` is set on
  the macOS build deliberately: with it unset, electron-builder searches the
  runner's empty keychain, fails to sign, and reports it as a warning inside an
  otherwise green log — so an unsigned release looks exactly like a signed one
  from the outside. Saying it out loud is the honest version until there is a
  certificate.

  Adding one later means: a Developer ID Application certificate and an
  app-specific password in repository secrets, `CSC_LINK`/`CSC_KEY_PASSWORD`
  and the notarisation credentials in the build job's `env`, and dropping the
  line above. The Windows equivalent is a code-signing certificate through the
  same `CSC_LINK` pair.

- **Auto-update on macOS.** Windows and the AppImage install updates in place
  (`src/main/update/install.ts`). macOS cannot until the build is signed with a
  Developer ID and notarised, and a deb still installs by hand. With a
  certificate, the app-side change is one line in `canSelfUpdate`.

  Two things here DO depend on this workflow, and breaking either one breaks
  the update prompt rather than the release: the tag has to stay `v<version>`
  (the check compares it against `package.json`), and the artefact filenames
  have to keep their architecture spelling — `-arm64` on the dmg and the
  AppImage, `_amd64` and `_arm64` on the deb. `pickAsset` in
  `src/models/update.ts` matches on those, and a rename would leave users on a
  banner that offers the release page instead of a file.

- **ASAR integrity.** The fuse that would detect a tampered archive is off.

---

## If something goes wrong

| Symptom                                                     | What happened                                                                                                                                                                                                                       |
| ----------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A version bump merged and no release started                | Look at the `tag-release` run for that commit. "Nothing to release" means the tag already existed. A failure in _Decide_ means the version is invalid or GitHub could not be asked; nothing was created, so fix it and merge again. |
| `tag-release` created the tag and failed to start a release | The tag exists with nothing behind it, and re-running `tag-release` will skip. Start it by hand: **release** → _Run workflow_ → choose the tag.                                                                                     |
| `tag-release` cannot create the tag (403 or 422)            | A tag ruleset or tag protection is refusing the workflow's token. Allow GitHub Actions to create `v*` tags, or push that one tag by hand.                                                                                           |
| `verify` fails on `tag matches package.json`                | Only possible for a tag pushed by hand. Delete the tag (`git tag -d`, `git push --delete origin <tag>`), fix `package.json`, commit, re-tag. Nothing was published.                                                                 |
| `verify` fails on `bun run check`                           | The tagged commit does not pass the ordinary gate. Fix it on `main` first — the tag has to move to the fixed commit.                                                                                                                |
| One platform's `build` fails                                | The other two still finished. Fix, then re-run — but delete the draft first, or re-running creates artefacts for a release that already exists.                                                                                     |
| `publish` fails on `--verify-tag`                           | The tag is not on the remote any more. Nothing partial was created.                                                                                                                                                                 |
| The draft has only some platforms attached                  | A `build` job failed after `publish` had started, or you re-ran a subset. Delete the draft and re-run the whole workflow rather than patching it up.                                                                                |
| A release went out with the wrong version in the filenames  | Publish a corrected one. Do not retag: a tag people may already have fetched is not yours to move.                                                                                                                                  |

Re-running a release is safe up to the point where the draft is published,
because a draft is not visible and its assets are not addressable. After that,
the only correct fix is another version.
