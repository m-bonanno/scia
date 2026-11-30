import { execFileSync } from 'node:child_process';
import { accessSync, constants } from 'node:fs';
import { dirname, isAbsolute } from 'node:path';
import { CancellationToken } from 'builder-util-runtime';
import { AppImageUpdater, type AppUpdater, DebUpdater, NsisUpdater } from 'electron-updater';
import type { AppAdapter } from 'electron-updater/out/AppAdapter';
import { UpdaterKind } from './engine/updater-kind.ts';
import {
  firstLine,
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
}

class SciaDebUpdater extends DebUpdater {
  constructor(app?: AppAdapter) {
    super(undefined, app);
    this.stagingUserIdPromise.value = Promise.resolve(NO_STAGING_ID);
  }

  // Replaces electron-updater's (6.8.11, out/DebUpdater.js:27-62): with no graphical prompt it
  // runs a `sudo` that waits for a password nobody can type, and after a failed `dpkg -i` it runs
  // `apt-get install -f`, which asks the password a second time. Here the password is asked once,
  // through the system's prompt, and a refusal or a failure leaves Scia as it was (ADR 0029).
  protected override doInstall(options: InstallAsked): boolean {
    const installerPath = this.installerPath;
    if (installerPath === null) {
      this.dispatchError(new Error("No update filepath provided, can't quit and install"));
      return false;
    }
    if (!this.isRunningAsRoot() && this.determineSudoCommand() === 'sudo') {
      this.dispatchError(new Error("No graphical prompt for the administrator's password"));
      return false;
    }
    try {
      this.runCommandWithSudoIfNeeded(['dpkg', '-i', installerPath]);
    } catch (error) {
      this.dispatchError(error instanceof Error ? error : new Error(String(error)));
      return false;
    }
    if (options.isForceRunAfter) this.app.relaunch();
    return true;
  }
}

class SciaAppImageUpdater extends AppImageUpdater {
  readonly #relaunchFrom: (path: string) => void;

  constructor(relaunchFrom: (path: string) => void, app?: AppAdapter) {
    super(undefined, app);
    this.stagingUserIdPromise.value = Promise.resolve(NO_STAGING_ID);
    this.#relaunchFrom = relaunchFrom;
  }

  // Replaces electron-updater's (6.8.11, out/AppImageUpdater.js:71-111): it deletes the running
  // file before it knows the new one can take its place, and starts the new file at once, while
  // this Scia still holds the single-instance lock. Here the file and its folder must be writable
  // first; the new file takes the old one's name (it has no version, electron-builder.yml), so its
  // launchers start it; and it is started only once this process has ended.
  protected override doInstall(options: InstallAsked): boolean {
    const installerPath = this.installerPath;
    const appImageFile = process.env.APPIMAGE;
    if (installerPath === null) {
      this.dispatchError(new Error("No update filepath provided, can't quit and install"));
      return false;
    }
    if (appImageFile === undefined || !isAbsolute(appImageFile) || appImageFile.includes('\0')) {
      this.dispatchError(new Error('APPIMAGE is not the absolute path of an AppImage'));
      return false;
    }
    try {
      accessSync(appImageFile, constants.W_OK);
      accessSync(dirname(appImageFile), constants.W_OK);
    } catch (error) {
      this.dispatchError(error instanceof Error ? error : new Error(String(error)));
      return false;
    }
    execFileSync('mv', ['-f', installerPath, appImageFile]);
    if (options.isForceRunAfter) this.#relaunchFrom(appImageFile);
    return true;
  }
}

const UPDATER_OF_KIND: Readonly<
  Record<UpdaterKind, (deps: UpdaterDeps) => NsisUpdater | DebUpdater | AppImageUpdater>
> = {
  [UpdaterKind.Nsis]: ({ app }) => new SciaNsisUpdater(app),
  [UpdaterKind.Deb]: ({ app }) => new SciaDebUpdater(app),
  [UpdaterKind.AppImage]: ({ app, relaunchFrom }) => new SciaAppImageUpdater(relaunchFrom, app),
};

export interface UpdaterDeps {
  // Electron's app, when left out (electron-updater's ElectronAppAdapter); a spec's own otherwise.
  readonly app?: AppAdapter;
  // Starts the given file once this process has ended: Electron's app.relaunch({ execPath }).
  readonly relaunchFrom: (path: string) => void;
}

// The updater of the package's kind, set up the same for every kind.
export function configuredUpdater(
  log: UpdaterLog,
  kind: UpdaterKind,
  deps: UpdaterDeps,
): AppUpdater & { install(isSilent?: boolean, isForceRunAfter?: boolean): boolean } {
  const updater = UPDATER_OF_KIND[kind](deps);
  // What it does goes to main's log. Its errors go there through its `error` event, below, on
  // their first line: electron-updater writes an answer's headers and body into them.
  updater.logger = {
    info: (message: string) => {
      log.info(message);
    },
    warn: (message: string) => {
      log.warn(message);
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
    if (!isNothingPublished(error)) log.warn('updater_error', { error: firstLine(error) });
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
): Pick<UpdatesOptions, 'check' | 'fetch' | 'install'> {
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
  };
}
