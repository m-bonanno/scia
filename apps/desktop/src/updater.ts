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
import { CancellationToken, type HttpExecutor } from 'builder-util-runtime';
import { AppImageUpdater, type AppUpdater, DebUpdater, NsisUpdater } from 'electron-updater';
import type { AppAdapter } from 'electron-updater/out/AppAdapter';
import { cleaned } from './engine/cleaned.ts';
import { errorLine } from './engine/failure-code.ts';
import { UpdaterKind } from './engine/updater-kind.ts';
import {
  INSTALL_AND_RESTART,
  INSTALL_AT_QUIT,
  isNothingPublished,
  UPDATE_CHECK_LIMIT_MS,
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

type ConfiguredUpdater = AppUpdater & {
  install(isSilent?: boolean, isForceRunAfter?: boolean): boolean;
  downloadedFile(): string | undefined;
};

// The updater of the package's kind, set up the same for every kind.
export function configuredUpdater(
  log: UpdaterLog,
  kind: UpdaterKind,
  deps: UpdaterDeps,
): ConfiguredUpdater {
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

interface UpdateRequest {
  abort(): void;
  end(data?: Buffer): void;
}

// What makes an updater's requests. electron-updater keeps it out of its types.
type Executor = HttpExecutor<UpdateRequest>;

// Keeps the requests an updater makes from now on, for a check with no answer to end them. One that
// closed is kept too: Electron says `close` of a request before its answer has come.
function requestsOf(updater: ConfiguredUpdater): {
  readonly abort: () => void;
  readonly letGo: () => void;
} {
  const { httpExecutor } = updater as unknown as { httpExecutor: Executor };
  const create = httpExecutor.createRequest.bind(httpExecutor);
  const requests: UpdateRequest[] = [];
  httpExecutor.createRequest = (options, callback) => {
    const request = create(options, callback);
    requests.push(request);
    return request;
  };
  return {
    abort: () => {
      for (const request of requests) request.abort();
    },
    letGo: () => {
      httpExecutor.createRequest = create;
    },
  };
}

export interface CheckingDeps extends UpdaterDeps {
  // Bounds a check.
  readonly wait: UpdatesOptions['wait'];
  // Electron's requests, when left out; a spec's own otherwise.
  readonly http?: () => Executor;
}

// electron-updater for the package Scia was installed from, reading the releases named in
// app-update.yml (docs/adr/0007-automatic-updates.md, 0029). It decides nothing:
// engine/updates.ts says when to check, when to download and whether to install; this does what
// it is told, and gives up a check that has no answer (#916).
export function createUpdater(
  log: UpdaterLog,
  kind: UpdaterKind,
  deps: CheckingDeps,
): Pick<UpdatesOptions, 'check' | 'fetch' | 'install' | 'downloadedFile'> {
  const made = (): ConfiguredUpdater => {
    const updater = configuredUpdater(log, kind, deps);
    if (deps.http !== undefined) Object.assign(updater, { httpExecutor: deps.http() });
    return updater;
  };
  // Each check has an updater of its own: electron-updater joins a check to the one under way on
  // the same updater, which may never end, and a late answer sets what that updater downloads.
  // The first is made now: one that cannot be made turns the updates off at the start.
  let first: ConfiguredUpdater | undefined = made();
  // The one that found the version to download, and the one that downloaded it.
  let found: ConfiguredUpdater | undefined;
  let downloaded: ConfiguredUpdater | undefined;
  return {
    check: async (betas) => {
      const updater = first ?? made();
      first = undefined;
      // Set before the check: electron-updater turns it on by itself for a beta. `channel` is
      // never set: its setter allows a downgrade.
      updater.allowPrerelease = betas;
      const requests = requestsOf(updater);
      let callOff: () => void = () => undefined;
      // An aborted request ends without a word: the library's own promise would wait for ever.
      const givenUp = new Promise<never>((_resolve, reject) => {
        callOff = deps.wait(UPDATE_CHECK_LIMIT_MS, () => {
          requests.abort();
          reject(new Error('No answer in time'));
        });
      });
      try {
        const result = await Promise.race([updater.checkForUpdates(), givenUp]);
        if (result?.isUpdateAvailable !== true) return undefined;
        found = updater;
        return result.updateInfo.version;
      } catch (error) {
        if (!isNothingPublished(error)) throw error;
        log.info('update_nothing_published', {});
        return undefined;
      } finally {
        callOff();
        requests.letGo();
      }
    },
    fetch: async (signal) => {
      // Kept for the whole download: a check meanwhile may find with another.
      const updater = found;
      if (updater === undefined) throw new Error('No version was found');
      downloaded = undefined;
      const token = new CancellationToken();
      signal.addEventListener('abort', () => {
        token.cancel();
      });
      await updater.downloadUpdate(token);
      downloaded = updater;
    },
    install: (restart) => {
      const how = restart ? INSTALL_AND_RESTART : INSTALL_AT_QUIT;
      return downloaded?.install(how.silent, how.runAfter) ?? false;
    },
    downloadedFile: () => downloaded?.downloadedFile(),
  };
}
