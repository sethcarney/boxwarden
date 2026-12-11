import { describe, expect, it, vi } from 'vitest';
import { SelfUpdater } from './install.js';
import type { UpdaterLike } from './install.js';

type Listener = (payload?: unknown) => void;

function fakeUpdater(available = true) {
  const listeners = new Map<string, Listener>();
  let finishDownload: () => void = () => undefined;
  let failDownload: (error: Error) => void = () => undefined;

  const updater = {
    autoDownload: true,
    autoInstallOnAppQuit: false,
    on: vi.fn((event: string, listener: Listener) => {
      listeners.set(event, listener);
    }),
    checkForUpdates: vi.fn(() => Promise.resolve({ isUpdateAvailable: available })),
    downloadUpdate: vi.fn(
      () =>
        new Promise<void>((resolve, reject) => {
          finishDownload = resolve;
          failDownload = reject;
        }),
    ),
    quitAndInstall: vi.fn(),
  };

  return {
    updater: updater as unknown as UpdaterLike,
    spies: updater,
    emit: (event: string, payload?: unknown) => listeners.get(event)?.(payload),
    finish: () => {
      listeners.get('update-downloaded')?.();
      finishDownload();
    },
    fail: (error: Error) => {
      failDownload(error);
    },
  };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('SelfUpdater', () => {
  it('fetches nothing until asked', () => {
    const { updater, spies } = fakeUpdater();
    const installer = new SelfUpdater(updater);

    expect(updater.autoDownload).toBe(false);
    expect(updater.autoInstallOnAppQuit).toBe(true);
    expect(installer.state()).toEqual({ kind: 'idle' });
    expect(spies.checkForUpdates).not.toHaveBeenCalled();
  });

  it('reports progress, then ready', async () => {
    const fake = fakeUpdater();
    const installer = new SelfUpdater(fake.updater);

    installer.download();
    expect(installer.state()).toEqual({ kind: 'downloading', percent: 0 });
    await settle();

    fake.emit('download-progress', { percent: 41.6 });
    expect(installer.state()).toEqual({ kind: 'downloading', percent: 42 });

    fake.finish();
    await settle();
    expect(installer.state()).toEqual({ kind: 'ready' });
  });

  it('does not let a late progress event undo a finished download', async () => {
    const fake = fakeUpdater();
    const installer = new SelfUpdater(fake.updater);
    installer.download();
    await settle();
    fake.finish();

    fake.emit('download-progress', { percent: 99 });
    expect(installer.state()).toEqual({ kind: 'ready' });
  });

  it('starts one download however many times it is asked', async () => {
    const fake = fakeUpdater();
    const installer = new SelfUpdater(fake.updater);

    installer.download();
    installer.download();
    await settle();
    fake.finish();
    await settle();
    installer.download();

    expect(fake.spies.checkForUpdates).toHaveBeenCalledTimes(1);
    expect(fake.spies.downloadUpdate).toHaveBeenCalledTimes(1);
  });

  it('fails when the release has no manifest to install from', async () => {
    const fake = fakeUpdater(false);
    const installer = new SelfUpdater(fake.updater);

    installer.download();
    await settle();

    expect(installer.state().kind).toBe('failed');
    expect(fake.spies.downloadUpdate).not.toHaveBeenCalled();
  });

  it('reports a failed download as one line, and can be asked again', async () => {
    const fake = fakeUpdater();
    const installer = new SelfUpdater(fake.updater);

    installer.download();
    await settle();
    fake.fail(new Error('sha512 checksum mismatch\n    at stack frame'));
    await settle();
    expect(installer.state()).toEqual({ kind: 'failed', message: 'sha512 checksum mismatch' });

    installer.download();
    expect(installer.state()).toEqual({ kind: 'downloading', percent: 0 });
  });

  it('takes a failure from the error event too, once', async () => {
    const fake = fakeUpdater();
    const installer = new SelfUpdater(fake.updater);
    installer.download();
    await settle();

    fake.emit('error', new Error('net::ERR_INTERNET_DISCONNECTED'));
    fake.fail(new Error('a second report of the same failure'));
    await settle();

    expect(installer.state()).toEqual({
      kind: 'failed',
      message: 'net::ERR_INTERNET_DISCONNECTED',
    });
  });

  it('installs only once a download has finished', async () => {
    const fake = fakeUpdater();
    const installer = new SelfUpdater(fake.updater);

    installer.install();
    installer.download();
    await settle();
    installer.install();
    expect(fake.spies.quitAndInstall).not.toHaveBeenCalled();

    fake.finish();
    installer.install();
    expect(fake.spies.quitAndInstall).toHaveBeenCalledWith(true, true);
  });

  /** The updater's own default follows the running version, not the user's choice. */
  it('tells the updater whether prereleases count, on every fetch', async () => {
    let allowed = true;
    const fake = fakeUpdater();
    const installer = new SelfUpdater(fake.updater, () => allowed);

    installer.download();
    await settle();
    expect(fake.updater.allowPrerelease).toBe(true);

    fake.fail(new Error('offline'));
    await settle();
    allowed = false;
    installer.download();
    await settle();
    expect(fake.updater.allowPrerelease).toBe(false);
  });

  it('leaves prereleases out unless told otherwise', async () => {
    const fake = fakeUpdater();
    new SelfUpdater(fake.updater).download();
    await settle();
    expect(fake.updater.allowPrerelease).toBe(false);
  });
});
