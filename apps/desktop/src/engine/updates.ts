import {
  type ComingUpdate,
  SELF_UPDATING_PLATFORMS,
  UpdateCheck,
  UpdateRestart,
  UpdateStage,
} from '@scia/contracts/bridge';
import { errorLine } from './failure-code.ts';
import type { NotInstalled } from './update-record.ts';

// How often a running Scia looks for a new version, and how soon again after a look that failed
// (docs/adr/0007-automatic-updates.md).
export const UPDATE_CHECK_EVERY_MS = 6 * 60 * 60 * 1000;
export const UPDATE_RETRY_MS = 60 * 60 * 1000;
// How long a check waits for GitHub. electron-updater's own limit of a minute never comes: it is
// armed by a `socket` event, which Electron's requests do not send.
export const UPDATE_CHECK_LIMIT_MS = 30_000;

// The version of a package no release made (apps/desktop/package.json): any release is newer, and
// a build made here to try something would be replaced by one at its quit.
const UNRELEASED_VERSION = '0.0.0';

// Only a packaged release updates itself, and only where a release carries an installer for its
// system.
export function updatesApply(app: {
  readonly packaged: boolean;
  readonly platform: string;
  readonly version: string;
}): boolean {
  return (
    app.packaged &&
    app.version !== UNRELEASED_VERSION &&
    (SELF_UPDATING_PLATFORMS as readonly string[]).includes(app.platform)
  );
}

// How the installer of an update is started at the quit: in silence, and Scia is not started again
// after it — the person asked to quit (the owner, #82). electron-updater passes `--updated /S`.
export const INSTALL_AT_QUIT = { silent: true, runAfter: false } as const;
// How it is started at a restart the person asked for: in silence, and Scia is started again after
// it (the owner, #133; docs/adr/0015-a-restart-to-install-an-update.md). electron-updater adds
// `--force-run`.
export const INSTALL_AND_RESTART = { silent: true, runAfter: true } as const;

// What electron-updater says when the releases it may read hold no version for it — until the
// first stable release, for a Scia whose betas are off. Nothing to take, not a failure: a quiet
// line, and the next check six hours later.
const NOTHING_PUBLISHED = 'ERR_UPDATER_NO_PUBLISHED_VERSIONS';

export function isNothingPublished(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === NOTHING_PUBLISHED;
}

// A pre-release is a beta: semantic-release makes no other kind.
export function isBeta(version: string): boolean {
  return version.includes('-');
}

export interface UpdatesLog {
  readonly info: (event: string, data: object) => void;
  readonly warn: (event: string, data: object) => void;
}

export interface UpdatesOptions {
  // The version Scia is.
  readonly version: string;
  // The version a quit before could not install, read at the start (engine/update-record.ts).
  readonly notInstalled?: string;
  // Keeps what a quit could not install, for the next start to say; resolves within its bound,
  // whatever became of it.
  readonly keep: (record: NotInstalled) => Promise<void>;
  // The file electron-updater downloaded, as it is on the disk; none before a download.
  readonly downloadedFile: () => string | undefined;
  // Whether a path is a file on the disk: only one is shown to the person.
  readonly isFile: (path: string) => Promise<boolean>;
  // Whether the person follows the betas, as the engine keeps it. Rejects when the engine does
  // not say within its bound.
  readonly betas: () => Promise<boolean>;
  // A version newer than this one, from the stables alone or from the betas too; none when
  // there is nothing to take.
  readonly check: (betas: boolean) => Promise<string | undefined>;
  // Downloads the version last found by a check, and keeps it once its SHA-512 matches. Rejects
  // when it fails or is given up through the signal.
  readonly fetch: (signal: AbortSignal) => Promise<void>;
  // Asks for the installer of what was downloaded to start, silent and detached, and Scia to be
  // started after it for a restart; true if it was asked — whether it then ran, electron-updater
  // says only as an error. On Linux the install itself has ended by then: false is an update not
  // installed (ADR 0029).
  readonly install: (restart: boolean) => boolean;
  // What may be offered to the person changed: a version was downloaded, or is no longer what a
  // quit would install.
  readonly onOffer?: () => void;
  // The version on its way changed, or how far it is: found, waiting, being downloaded, failed.
  readonly onComing?: () => void;
  // Runs `run` after `ms`, and answers how to call it off.
  readonly wait: (ms: number, run: () => void) => () => void;
  readonly log: UpdatesLog;
}

// When Scia looks for a new version, when it downloads one, and whether it installs it at the
// quit: the owner's decisions of #82. Nothing here waits on the person, and nothing stops Scia.
export class Updates {
  readonly #options: UpdatesOptions;
  #stopped = false;
  #callOff: (() => void) | undefined;
  // Unknown until the engine first says: a Scia just started may be resuming downloads.
  #idle = false;
  // Found by a check, not downloaded yet.
  #found: string | undefined;
  #fetching: { readonly version: string; readonly controller: AbortController } | undefined;
  // The version whose download failed, until a check answers or a download begins.
  #failed: string | undefined;
  // Downloaded and checked, waiting for the quit.
  #ready: string | undefined;
  // What the last check that answered offered: nothing is downloaded that it no longer offers —
  // a beta, once the switch is off.
  #offered: string | undefined;
  // The version the person was granted a restart for: the quit installs it — the betas switch
  // was asked when it was offered — and the installer starts Scia again after it. Nothing
  // downloaded later replaces it.
  #restartFor: string | undefined;
  // The check under way: whoever asks meanwhile gets its answer.
  #checking: Promise<UpdateCheck> | undefined;
  // What was last told of the version on its way.
  #toldComing: ComingUpdate | undefined;

  constructor(options: UpdatesOptions) {
    this.#options = options;
  }

  start(): void {
    void this.check();
  }

  // Looks for a new version now, for Scia itself or for a person who asked (#916): one check at a
  // time.
  check(): Promise<UpdateCheck> {
    if (this.#isStopped()) return Promise.resolve(UpdateCheck.Nothing);
    this.#checking ??= this.#look().finally(() => {
      this.#checking = undefined;
    });
    return this.#checking;
  }

  // Every list the engine sends: the update is downloaded only while nothing runs or waits.
  engineSays(state: { readonly idle: boolean }): void {
    this.#idle = state.idle;
    if (state.idle) this.#fetchIfIdle();
    else this.#fetching?.controller.abort();
    this.#tellComing();
  }

  // The quit has begun: nothing is checked or downloaded any more. Answers whether to install
  // what was downloaded, once the engine has stopped. A beta is installed only if the switch is
  // still on; an engine that does not say leaves it as it is.
  async atQuit(quit: { readonly askedByPerson: boolean }): Promise<boolean> {
    this.#stopped = true;
    this.#callOff?.();
    this.#callOff = undefined;
    this.#fetching?.controller.abort();
    const ready = this.#ready;
    if (ready === undefined) return false;
    if (!quit.askedByPerson) {
      this.#options.log.info('update_not_installed', { version: ready, reason: 'system_quit' });
      return false;
    }
    if (!isBeta(ready) || ready === this.#restartFor) return true;
    try {
      const betas = await this.#options.betas();
      if (!betas) {
        this.#options.log.info('update_not_installed', { version: ready, reason: 'betas_off' });
      }
      return betas;
    } catch (error) {
      this.#options.log.warn('update_not_installed', {
        version: ready,
        reason: 'betas_unknown',
        error: errorLine(error),
      });
      return false;
    }
  }

  // The quit's last step, once the engine has stopped: starts the installer when the quit installs,
  // and answers whether Scia still has to be started again — a restart was granted and no
  // installer was asked to run it. An install that could not be asked is kept for the next start
  // to say (#455), before Scia ends or starts again.
  async finish(install: boolean): Promise<boolean> {
    const restart = this.#restartFor !== undefined;
    const version = this.#ready;
    if (!install) {
      if (restart) this.#options.log.warn('update_restart_without_install', { version });
      return restart;
    }
    const asked = this.#options.install(restart);
    if (asked) {
      this.#options.log.info('update_installing', {
        version,
        asked,
        ...(restart ? { restart: true } : {}),
      });
      return false;
    }
    this.#options.log.warn('update_not_installed', {
      version,
      reason: 'installer_failed',
      restart,
    });
    if (version !== undefined) {
      await this.#options.keep({ version, from: this.#options.version });
    }
    return restart;
  }

  // The version a quit before could not install, for the whole of this run.
  notInstalled(): string | undefined {
    return this.#options.notInstalled;
  }

  // The downloaded file of that version, while it is what a quit would install: the person
  // installs it by hand.
  async fileToShow(): Promise<string | undefined> {
    const offered = await this.offered();
    // Read again after the wait: a newer version may have been downloaded meanwhile.
    if (offered === undefined || offered !== this.#options.notInstalled) return undefined;
    if (this.#ready !== offered) return undefined;
    const file = this.#options.downloadedFile();
    if (file === undefined || !(await this.#options.isFile(file).catch(() => false)))
      return undefined;
    return file;
  }

  // The version the next quit the person asks for would install: downloaded and checked, and a
  // beta only while the switch is on — asked of the engine, as at the quit. None once the quit
  // has begun, or when the engine does not say.
  async offered(): Promise<string | undefined> {
    return (await this.state()).offered ?? undefined;
  }

  // What is true of the update: what is offered, and the version on its way — a beta, in either,
  // only while the switch is on.
  async state(): Promise<{
    readonly offered: string | null;
    readonly coming: ComingUpdate | null;
  }> {
    let betas = false;
    if ([this.#ready, this.#coming()?.version].some((version) => version && isBeta(version))) {
      try {
        betas = await this.#options.betas();
      } catch {
        // An engine that does not say: no beta is named.
      }
    }
    // Read after the wait: a download may have ended meanwhile.
    if (this.#isStopped()) return { offered: null, coming: null };
    const ready = this.#ready;
    const coming = this.#coming();
    return {
      offered: ready !== undefined && (betas || !isBeta(ready)) ? ready : null,
      coming: coming !== undefined && (betas || !isBeta(coming.version)) ? coming : null,
    };
  }

  // The person asked to restart now to install what is offered. Refused while a download of
  // theirs runs or waits — asked of the engine now, not taken from the last list — and when the
  // engine does not say: the update then installs at the next quit, as ever.
  async restart(unfinished: () => Promise<number>): Promise<UpdateRestart> {
    const version = await this.offered();
    // A restart could not install it before: the page offers none, and none is granted (#455).
    if (version === undefined || version === this.#options.notInstalled) {
      return UpdateRestart.Nothing;
    }
    let running: number;
    try {
      running = await unfinished();
    } catch (error) {
      this.#options.log.info('update_restart_refused', {
        version,
        reason: 'activity_unknown',
        error: errorLine(error),
      });
      return UpdateRestart.Busy;
    }
    if (running > 0) {
      this.#options.log.info('update_restart_refused', { version, reason: 'busy' });
      return UpdateRestart.Busy;
    }
    // A quit that began while the engine was asked is the quit; it installs at no restart. And
    // what was offered may have been replaced meanwhile by a newer version on its way.
    if (this.#isStopped() || this.#ready !== version) return UpdateRestart.Nothing;
    this.#restartFor = version;
    this.#options.log.info('update_restart', { version });
    return UpdateRestart.Restarting;
  }

  // Whoever listens cannot stop the updater by failing.
  #tell(listener: (() => void) | undefined): void {
    try {
      listener?.();
    } catch (error) {
      this.#options.log.warn('update_offer_not_told', { error: errorLine(error) });
    }
  }

  #coming(): ComingUpdate | undefined {
    const fetching = this.#fetching;
    const givenUp = fetching?.controller.signal.aborted === true;
    if (fetching !== undefined && !givenUp) {
      return { version: fetching.version, stage: UpdateStage.Downloading };
    }
    // One given up is taken up again only while it is still offered (#putOff).
    const waits =
      this.#found ?? (fetching?.version === this.#offered ? fetching?.version : undefined);
    if (waits !== undefined) return { version: waits, stage: UpdateStage.Waiting };
    if (this.#failed !== undefined) return { version: this.#failed, stage: UpdateStage.Failed };
    return undefined;
  }

  // Called once every field is set: whoever is told asks at once.
  #tellComing(): void {
    if (this.#isStopped()) return;
    const coming = this.#coming();
    const told = this.#toldComing;
    if (coming?.version === told?.version && coming?.stage === told?.stage) return;
    this.#toldComing = coming;
    this.#tell(this.#options.onComing);
  }

  #isStopped(): boolean {
    return this.#stopped;
  }

  #schedule(ms: number): void {
    if (this.#isStopped()) return;
    this.#callOff = this.#options.wait(ms, () => {
      this.#callOff = undefined;
      void this.check();
    });
  }

  async #look(): Promise<UpdateCheck> {
    const { log } = this.#options;
    // The check that waited: this one sets the time of the next.
    this.#callOff?.();
    this.#callOff = undefined;
    let betas: boolean;
    try {
      betas = await this.#options.betas();
    } catch (error) {
      log.warn('update_check_put_off', { error: errorLine(error) });
      return this.#checkFailed();
    }
    if (this.#isStopped()) return UpdateCheck.Nothing;
    let found: string | undefined;
    try {
      found = await this.#options.check(betas);
    } catch (error) {
      log.warn('update_check_failed', { error: errorLine(error) });
      return this.#checkFailed();
    }
    this.#schedule(UPDATE_CHECK_EVERY_MS);
    log.info('update_checked', { betas, found: found ?? null });
    this.#offered = found;
    this.#failed = undefined;
    if (found === undefined || found !== this.#fetching?.version) {
      // What is being downloaded is no longer offered, or a newer version replaces it.
      this.#fetching?.controller.abort();
      this.#found = found === this.#ready ? undefined : found;
      this.#fetchIfIdle();
    }
    this.#tellComing();
    if (this.#isStopped()) return UpdateCheck.Nothing;
    return found === undefined ? UpdateCheck.UpToDate : UpdateCheck.Found;
  }

  #checkFailed(): UpdateCheck {
    this.#schedule(UPDATE_RETRY_MS);
    return this.#isStopped() ? UpdateCheck.Nothing : UpdateCheck.Failed;
  }

  #fetchIfIdle(): void {
    if (this.#isStopped() || this.#restartFor !== undefined) return;
    if (!this.#idle || this.#fetching !== undefined) return;
    const version = this.#found;
    if (version === undefined) return;
    this.#found = undefined;
    this.#failed = undefined;
    // Whatever was downloaded before is replaced by this one, and is no longer to install.
    if (this.#ready !== undefined) {
      this.#ready = undefined;
      this.#tell(this.#options.onOffer);
    }
    const controller = new AbortController();
    this.#fetching = { version, controller };
    this.#options.log.info('update_fetching', { version });
    this.#options.fetch(controller.signal).then(
      () => {
        this.#fetching = undefined;
        if (controller.signal.aborted) {
          this.#putOff(version);
          return;
        }
        this.#ready = version;
        this.#options.log.info('update_ready', { version });
        this.#tell(this.#options.onOffer);
        this.#tellComing();
      },
      (error: unknown) => {
        this.#fetching = undefined;
        if (controller.signal.aborted) {
          this.#putOff(version);
          return;
        }
        this.#failed = version;
        this.#options.log.warn('update_fetch_failed', { version, error: errorLine(error) });
        this.#tellComing();
      },
    );
  }

  // Given up for a download of the person's, a check that no longer offers it or offers a newer
  // one, or the quit: taken up again when the engine is idle only if it is still what is offered.
  #putOff(version: string): void {
    if (version === this.#offered) this.#found = version;
    this.#options.log.info('update_fetch_put_off', { version });
    this.#fetchIfIdle();
    this.#tellComing();
  }
}
