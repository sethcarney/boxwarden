import type { UpdateInstall } from '../../models/index.js';
import { clampPercent } from '../../models/index.js';

/**
 * Installing a release in place, on the install kinds that allow it.
 *
 * `electron-updater` does the work: it reads the release's `latest*.yml`,
 * downloads the file that manifest names, checks it against the manifest's
 * SHA-512, and swaps it in on quit. What is here is the small state machine
 * the banner renders, and the three rules that keep it honest:
 *
 *   - **Nothing is fetched until the user clicks.** `autoDownload` is off. A
 *     release check is one small request a day; a hundred-megabyte download
 *     nobody asked for is a different thing to do on someone's connection.
 *   - **A failure is a state, not a throw.** The banner keeps the manual steps
 *     on screen under a failed install, which only works if the failure
 *     arrives as data.
 *   - **One download at a time.** A second click while one is in flight does
 *     nothing, rather than starting a second copy of the same file.
 *
 * This module imports neither Electron nor `electron-updater`. The updater
 * arrives as a parameter, cut down to the handful of members used here, which
 * is what lets the state machine be tested with a fake one. `index.ts` passes
 * the real `autoUpdater`.
 */

/** The slice of `electron-updater`'s `autoUpdater` this module touches. */
export interface UpdaterLike {
  autoDownload: boolean;
  autoInstallOnAppQuit: boolean;
  allowPrerelease: boolean;
  on(event: 'download-progress', listener: (progress: { percent: number }) => void): unknown;
  on(event: 'update-downloaded', listener: () => void): unknown;
  on(event: 'error', listener: (error: Error) => void): unknown;
  checkForUpdates(): Promise<{ readonly isUpdateAvailable: boolean } | null>;
  downloadUpdate(): Promise<unknown>;
  quitAndInstall(isSilent?: boolean, isForceRunAfter?: boolean): void;
}

/** What the IPC layer sees. `update/fake.ts` stands in for it wholesale. */
export interface UpdateInstaller {
  state(): UpdateInstall;
  /** Start fetching. A no-op while a download is in flight or already done. */
  download(): void;
  /** Quit and install. A no-op unless a download has finished. */
  install(): void;
}

export class SelfUpdater implements UpdateInstaller {
  readonly #updater: UpdaterLike;
  #state: UpdateInstall = { kind: 'idle' };

  readonly #allowPrerelease: () => boolean;

  constructor(updater: UpdaterLike, allowPrerelease: () => boolean = () => false) {
    this.#updater = updater;
    this.#allowPrerelease = allowPrerelease;
    updater.autoDownload = false;
    // Once a download has finished, quitting the app installs it. That is the
    // behaviour the Restart button merely brings forward.
    updater.autoInstallOnAppQuit = true;

    updater.on('download-progress', (progress) => {
      // A progress event can trail the finished one. It must not walk a
      // `ready` back to `downloading`.
      if (this.#state.kind !== 'downloading') return;
      this.#state = { kind: 'downloading', percent: clampPercent(progress.percent) };
    });
    updater.on('update-downloaded', () => {
      this.#state = { kind: 'ready' };
    });
    updater.on('error', (error) => {
      this.#fail(error);
    });
  }

  state(): UpdateInstall {
    return this.#state;
  }

  download(): void {
    if (this.#state.kind === 'downloading' || this.#state.kind === 'ready') return;
    this.#state = { kind: 'downloading', percent: 0 };
    void this.#fetch();
  }

  install(): void {
    if (this.#state.kind !== 'ready') return;
    // Silent, and relaunch afterwards: the user already said yes by clicking,
    // and an installer wizard asking again is the opposite of an update.
    this.#updater.quitAndInstall(true, true);
  }

  async #fetch(): Promise<void> {
    try {
      // The updater makes its own check, against the release manifest rather
      // than the API the banner was built from. They can disagree: a release
      // published without its `latest*.yml` is one the banner announces and
      // the updater cannot see.
      //
      // Set on every fetch, both ways. The updater's own default is "on if
      // the running version is a prerelease", which would keep somebody on a
      // release candidate receiving candidates after they opted out.
      this.#updater.allowPrerelease = this.#allowPrerelease();
      const result = await this.#updater.checkForUpdates();
      if (result?.isUpdateAvailable !== true) {
        this.#fail(
          new Error('The release does not carry an update manifest this copy can install from.'),
        );
        return;
      }
      await this.#updater.downloadUpdate();
    } catch (error) {
      this.#fail(error);
    }
  }

  #fail(error: unknown): void {
    // Reported by both the rejected promise and the `error` event. The first
    // one in wins, and a failure never overwrites a finished download.
    if (this.#state.kind !== 'downloading') return;
    const message = error instanceof Error ? error.message : String(error);
    // The updater's messages can run to a stack trace. One line is what fits
    // in a banner, and the rest is in the log.
    this.#state = { kind: 'failed', message: message.split('\n')[0] ?? message };
  }
}
