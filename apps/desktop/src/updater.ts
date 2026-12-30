import {
  chmodSync,
  closeSync,
  copyFileSync,
  fsyncSync,
  openSync,
  renameSync,
  rmSync,
} from 'node:fs';
import { basename, dirname, isAbsolute, join } from 'node:path';
import { CancellationToken } from 'builder-util-runtime';
import { AppImageUpdater, type AppUpdater, DebUpdater, NsisUpdater } from 'electron-updater';
import type { AppAdapter } from 'electron-updater/out/AppAdapter';
import { cleaned } from './engine/cleaned.ts';
import { errorLine } from './engine/failure-code.ts';
import { UpdaterKind } from './engine/updater-kind.ts';
import {
  INSTALL_AND_RESTART,
  INSTALL_AT_QUIT,
  isNothingPublished,
  type UpdatesOptions,
} from './engine/updates.ts';

export interface UpdaterLog {
  info(message: string, details?: object): void;
  warn(message: string, details?: object): void;
}

// What an install is asked: whether Scia starts again after it.
interface InstallAsked {
  readonly isForceRunAfter: boolean;
}

// electron-updater makes a random id for each profile, keeps it in `.updaterId` and sends it with
// every request, for staged rollouts Scia does not use: GitHub could tell one Scia from another
// across its checks. Scia sends the same id for everyone, and the file is never made (the owner,
// #82). The id is read through `stagingUserIdPromise`, a lazy value that makes the file the
// first time it is read; given a value before that, it reads nothing and writes nothing.
const NO_STAGING_ID = '00000000-0000-0000-0000-000000000000';

class SciaNsisUpdater extends NsisUpdater {
  constructor(app?: AppAdapter) {
    super(undefined, app);
    this.stagingUserIdPromise.value = Promise.resolve(NO_STAGING_ID);
  }

  downloadedFile(): string | undefined {
    return this.downloadedUpdateHelper?.file ?? undefined;
  }
}

class SciaDebUpdater extends DebUpdater {
  readonly #relaunch: () => void;

  constructor(relaunch: () => void, app?: AppAdapter) {
    super(undefined, app);
    this.stagingUserIdPromise.value = Promise.resolve(NO_STAGING_ID);
    this.#relaunch = relaunch;
  }

  // Not `installerPath`, which LinuxUpdater escapes for a shell (#455).
  downloadedFile(): string | undefined {
    return this.downloadedUpdateHelper?.file ?? undefined;
  }

  // Replaces electron-updater's (6.8.11, out/DebUpdater.js:27-62): with no graphical prompt it
  // runs a `sudo` that waits for a password nobody can type, and after a failed `dpkg -i` — which
  // leaves the package half-installed — it runs `apt-get install -f`, which asks the password a
  // second time. Here the password is asked once, through the system's prompt, for one
  // `apt-get install` of the file, which resolves its dependencies before it unpacks anything (the
  // owner, #419), and removes none of the person's packages for it (`--no-remove`): a refusal, a
  // missing dependency or a removal it would need leaves Scia as it was. A post-install that fails
  // after the unpack is the package's, and leaves it half-configured (ADR 0029).
  protected override doInstall(options: InstallAsked): boolean {
    // BaseUpdater.install refuses a missing download before it asks for the install.
    const installerPath = this.installerPath ?? '';
    if (!this.isRunningAsRoot() && this.determineSudoCommand() === 'sudo') {
      this.dispatchError(new Error("No graphical prompt for the administrator's password"));
      return false;
    }
    try {
      this.runCommandWithSudoIfNeeded(['apt-get', 'install', '-y', '--no-remove', installerPath]);
    } catch (error) {
      this.dispatchError(error instanceof Error ? error : new Error(errorLine(error)));
      return false;
    }
    if (options.isForceRunAfter) this.#relaunch();
    return true;
  }
}

class SciaAppImageUpdater extends AppImageUpdater {
  readonly #relaunch: () => void;

  constructor(relaunch: () => void, app?: AppAdapter) {
    super(undefined, app);
    this.stagingUserIdPromise.value = Promise.resolve(NO_STAGING_ID);
    this.#relaunch = relaunch;
  }

  downloadedFile(): string | undefined {
    return this.downloadedUpdateHelper?.file ?? undefined;
  }

  // Replaces electron-updater's (6.8.11, out/AppImageUpdater.js:71-111): it deletes the running
  // file before it knows the new one can take its place — and its `mv`, across two filesystems,
  // removes the old file before it copies — and starts the new file at once, while this Scia still
  // holds the single-instance lock. Here the download is copied beside the old file, made
  // executable and written to the disk, then renamed onto the old one's name in one step (it has no
  // version, electron-builder.yml), so its launchers start it and the name is never empty; nothing
  // is touched until the copy is whole. It is started only once this process has ended.
  protected override doInstall(options: InstallAsked): boolean {
    // BaseUpdater.install refuses a missing download before it asks for the install.
    const installerPath = this.installerPath ?? '';
    const appImageFile = process.env.APPIMAGE;
    if (appImageFile === undefined || !isAbsolute(appImageFile)) {
      this.dispatchError(new Error('APPIMAGE is not the absolute path of an AppImage'));
      return false;
    }
    const beside = join(dirname(appImageFile), `.${basename(appImageFile)}.update`);
    try {
      copyFileSync(installerPath, beside);
      chmodSync(beside, 0o755);
      const written = openSync(beside, 'r');
      try {
        fsyncSync(written);
      } finally {
        closeSync(written);
      }
      renameSync(beside, appImageFile);
    } catch (error) {
      rmSync(beside, { force: true });
      this.dispatchError(error instanceof Error ? error : new Error(errorLine(error)));
      return false;
    }
    if (options.isForceRunAfter) this.#relaunch();
    return true;
  }
}

// Every Scia updater: electron-updater's of its kind, and the file it downloaded as it is on the
// disk.
type SciaUpdater = (NsisUpdater | DebUpdater | AppImageUpdater) & {
  downloadedFile(): string | undefined;
};

const UPDATER_OF_KIND: Readonly<Record<UpdaterKind, (deps: UpdaterDeps) => SciaUpdater>> = {
  [UpdaterKind.Nsis]: ({ app }) => new SciaNsisUpdater(app),
  [UpdaterKind.Deb]: ({ app, relaunch }) => new SciaDebUpdater(relaunch, app),
  [UpdaterKind.AppImage]: ({ app, relaunch }) => new SciaAppImageUpdater(relaunch, app),
};

export interface UpdaterDeps {
  // Electron's app, when left out (electron-updater's ElectronAppAdapter); a spec's own otherwise.
  readonly app?: AppAdapter;
  // Starts Scia once this process has ended: an AppImage from its own file, by a waiter outside its
  // mount (engine/relaunch.ts); anything else by Electron's app.relaunch.
  readonly relaunch: () => void;
}

// The updater of the package's kind, set up the same for every kind.
export function configuredUpdater(
  log: UpdaterLog,
  kind: UpdaterKind,
  deps: UpdaterDeps,
): AppUpdater & {
  install(isSilent?: boolean, isForceRunAfter?: boolean): boolean;
  downloadedFile(): string | undefined;
} {
  const updater = UPDATER_OF_KIND[kind](deps);
  // What it does goes to main's log, but for the paths and the links it names. Its errors go there through its `error` event, below, on
  // their first line: electron-updater writes an answer's headers and body into them.
  updater.logger = {
    info: (message: string) => {
      log.info(cleaned(message));
    },
    warn: (message: string) => {
      log.warn(cleaned(message));
    },
    error: () => undefined,
  };
  // Scia downloads only while it downloads nothing else, and installs on its own quit path.
  updater.autoDownload = false;
  updater.autoInstallOnAppQuit = false;
  updater.allowDowngrade = false;
  // The release carries the whole installer, not a web installer that fetches a package.
  if (updater instanceof NsisUpdater) updater.disableWebInstaller = true;
  // An updater with nobody listening for its errors throws them. Most are also the rejection of
  // the call that met them, which engine/updates.ts logs; some are not — an install that could not
  // be done at the quit — and are said only here. No published version is not an error.
  updater.on('error', (error) => {
    if (!isNothingPublished(error)) log.warn('updater_error', { error: errorLine(error) });
  });
  return updater;
}

// electron-updater for the package Scia was installed from, reading the releases named in
// app-update.yml (docs/adr/0007-automatic-updates.md, 0029). It decides nothing:
// engine/updates.ts says when to check, when to download and whether to install; this does what
// it is told.
export function createUpdater(
  log: UpdaterLog,
  kind: UpdaterKind,
  deps: UpdaterDeps,
): Pick<UpdatesOptions, 'check' | 'fetch' | 'install' | 'downloadedFile'> {
  const updater = configuredUpdater(log, kind, deps);
  return {
    check: async (betas) => {
      // Set before every check: electron-updater turns it on by itself for a beta. `channel` is
      // never set: its setter allows a downgrade.
      updater.allowPrerelease = betas;
      try {
        const result = await updater.checkForUpdates();
        return result?.isUpdateAvailable === true ? result.updateInfo.version : undefined;
      } catch (error) {
        if (!isNothingPublished(error)) throw error;
        log.info('update_nothing_published', {});
        return undefined;
      }
    },
    fetch: async (signal) => {
      const token = new CancellationToken();
      signal.addEventListener('abort', () => {
        token.cancel();
      });
      await updater.downloadUpdate(token);
    },
    install: (restart) => {
      const how = restart ? INSTALL_AND_RESTART : INSTALL_AT_QUIT;
      return updater.install(how.silent, how.runAfter);
    },
    downloadedFile: () => updater.downloadedFile(),
  };
}
