import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { release } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  BridgeChannel,
  type CloseChoice,
  isCloseChoice,
  type RowAsked,
  UpdateCheck,
  UpdateRestart,
  type UpdateState,
  WindowClose,
  type FolderForLinks,
} from '@scia/contracts/bridge';
import {
  DEFAULT_API_PORT,
  type Download,
  EVENTS_SILENCE_LIMIT_MS,
  type CodeConnectFailed,
  type IntegrationId,
  TORRENT_MOST_BYTES,
} from '@scia/contracts';
import { allCommand } from '@scia/core';
import { app, BrowserWindow, clipboard, dialog, Notification, shell } from 'electron';
import log from 'electron-log/main';
import { windowsAppId } from './engine/app-identity.ts';
import { ClipboardWatch } from './engine/clipboard-watch.ts';
import { CloseOutcome, type CloseResult, WindowCloser } from './engine/close-policy.ts';
import { CloseQuestions } from './engine/close-question.ts';
import {
  codeFailedNotice,
  connectedNotice,
  NewCodeFailure,
  NewlyConnected,
} from './engine/connected-services.ts';
import { activityOf, downloadActivity, unfinished } from './engine/download-activity.ts';
import {
  chooseDownloadFolder,
  chooseFolderForLinks,
  chooseFolderOf,
  oneAtATime,
} from './engine/download-folder.ts';
import {
  completedDownloadPath,
  groupFolderPath,
  isFile,
  isFolder,
  openIfThere,
  downloadOf,
} from './engine/download-location.ts';
import { trashDownloads } from './engine/trash.ts';
import { codePageAddress } from './engine/integration-code.ts';
import { EndedBatch } from './engine/ended-batch.ts';
import { type Ended, EndedDownloads, Ending } from './engine/ended-downloads.ts';
import { endedNotice, rowOfEnded, STILL_IN_TRAY } from './engine/ended-notice.ts';
import type { EngineAccess } from './engine/engine-access.ts';
import { Kept } from './engine/kept.ts';
import { lastAsked } from './engine/last-asked.ts';
import { followDownloads } from './engine/engine-events.ts';
import {
  type EngineFailure,
  engineFailureNotice,
  failureOfRestarts,
  failureOfStart,
} from './engine/engine-failure.ts';
import { betasOfEngine, keepWindowClose, windowCloseOfEngine } from './engine/engine-settings.ts';
import { errorLine, uncaughtDetails } from './engine/failure-code.ts';
import { KeyVault } from './engine/key-vault.ts';
import { parseLaunchOptions } from './engine/launch-options.ts';
import {
  offeredNotice,
  offerMagnetsToEngine,
  offerToEngine,
  sentNotice,
} from './engine/offered-links.ts';
import { argumentsAfter, finishWithOpened, openedIn, readOpened } from './engine/opened.ts';
import { actOnAll } from './engine/pause-all.ts';
import { Quit } from './engine/quit.ts';
import { RememberedTheme } from './engine/remembered-theme.ts';
import { RestartPolicy } from './engine/restart-policy.ts';
import { isAppImage, sandboxRefusal } from './engine/sandbox-guard.ts';
import { resolveRuntimeLayout } from './engine/runtime-layout.ts';
import { buildServerEnv } from './engine/server-env.ts';
import { ServerSupervisor } from './engine/server-supervisor.ts';
import { ShownNotices } from './engine/shown-notices.ts';
import { dropOldDays, readLog } from './engine/log-days.ts';
import { reportProblem } from './engine/problem-report.ts';
import { supportPageOpener } from './engine/support-page.ts';
import { trayShown } from './engine/tray-host.ts';
import { hiddenNotice, trayTooltip } from './engine/tray-presentation.ts';
import { RelaunchBy, relaunchOf } from './engine/relaunch.ts';
import { keepNotInstalled, oneWriteAtATime, readNotInstalled } from './engine/update-record.ts';
import { updaterKind } from './engine/updater-kind.ts';
import { Updates, updatesApply } from './engine/updates.ts';
import { opensUnlessQuitting, STILL_CLOSING_NOTICE } from './engine/window-opener.ts';
import { themeOfEngine } from './engine/window-theme.ts';
import { loadForeground } from './foreground-window.ts';
import { JsonFile } from './json-file.ts';
import { KeyFolder } from './key-folder.ts';
import { systemCipher } from './key-store.ts';
import { startDetached } from './relaunch.ts';
import { startServer } from './server-process.ts';
import { askTrayHost } from './tray-host.ts';
import { createSystemTray } from './tray.ts';
import { createUpdater } from './updater.ts';
import { namespacesRefused } from './user-namespaces.ts';
import { type Clipboard, waylandClipboard } from './wayland-clipboard.ts';
import { appOrigin, MainWindow } from './window.ts';

// How long main waits for the engine to answer a question of its own. The engine is on this
// computer: one that has not answered by then is not going to.
const ENGINE_ANSWER_LIMIT_MS = 2000;
// How long the page may take to take the question of a close: it is loaded, and on this computer.
const PAGE_ANSWER_LIMIT_MS = 2000;
// How long main waits for the engine to take the links read on the clipboard: the engine may ask
// AllDebrid which hosts it knows first, within limits of its own.
const OFFER_ANSWER_LIMIT_MS = 10_000;
// How long main waits before it opens the engine's events again, when they end or are refused.
const EVENTS_RETRY_MS = 1000;
// How many notifications — of ended downloads, of links taken from the clipboard, of a service
// connected, of a window put away — are held so that a click on them still opens the window: the
// ones on screen and the last ones in the system's list of notifications.
const HELD_NOTICES = 20;

// What electron-builder wrote into the package to say which it is (`deb`), or nothing.
function packageType(): string | undefined {
  try {
    return readFileSync(join(process.resourcesPath, 'package-type'), 'utf8').trim();
  } catch {
    return undefined;
  }
}

const launch = parseLaunchOptions(process.argv, process.cwd());
if (launch.userDataDir !== undefined) {
  // Before anything reads userData, the single-instance lock included.
  app.setPath('userData', launch.userDataDir);
}

// What a person opened with Scia from the system, .torrent files (docs/adr/0033) and magnets
// (docs/adr/0041), until the page takes it.
const opened = openedIn(process.argv.slice(1), process.cwd());

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  // Heard from here, not from boot, which waits before it listens: Electron tells it once.
  app.on('second-instance', (_event, argv, folder) => {
    opened.push(...openedIn(argv.slice(1), folder));
  });
  void app.whenReady().then(boot);
}

async function boot(): Promise<void> {
  const layout = resolveRuntimeLayout({
    isPackaged: app.isPackaged,
    resourcesPath: process.resourcesPath,
    appRoot: app.getAppPath(),
    userDataDir: app.getPath('userData'),
    downloadsDir: app.getPath('downloads'),
    scratchProfile: launch.userDataDir !== undefined,
    platform: process.platform,
  });

  const logPath = join(layout.logsDir, 'main.log');
  const olderLogPath = join(layout.logsDir, 'main.old.log');
  dropOldDays([olderLogPath, logPath], new Date());
  log.transports.file.resolvePathFn = () => logPath;
  // electron-log's default shows a modal for an uncaught error, which blocks main until someone
  // presses OK: after a close nobody sees it and the app stays alive. The log is enough.
  log.errorHandler.startCatching({
    showDialog: false,
    onError: ({ error }) => {
      log.error('uncaught', uncaughtDetails(error));
      return false;
    },
  });
  log.info('boot', { version: app.getVersion(), packaged: app.isPackaged, pid: process.pid });
  const appImage = isAppImage({ appDir: process.env.APPDIR, execPath: process.execPath });
  const refusal = await sandboxRefusal(
    {
      packaged: app.isPackaged,
      noSandbox: app.commandLine.hasSwitch('no-sandbox'),
      appImage,
    },
    () => namespacesRefused(),
  );
  if (refusal !== undefined) {
    // Logged before the box: on Linux the box is a modal that blocks main until it is pressed.
    log.error('sandbox_refused', { appImage, cause: refusal.cause });
    dialog.showErrorBox(refusal.title, refusal.body);
    app.exit(1);
    return;
  }
  // Asked only when a notification is decided (ADR 0020); loaded now, in milliseconds.
  void loadForeground().then((load) => {
    if (load === undefined) return;
    if (load.loaded) log.info('foreground_ready');
    else log.warn('foreground_unavailable', { error: load.error });
  });

  // Windows shows a notification only for an app that says who it is.
  if (process.platform === 'win32') {
    const id = windowsAppId({ packaged: app.isPackaged });
    app.setAppUserModelId(id);
    log.info('app_id', { id });
  }

  // A new token at every launch: nothing that read an old one can call this engine.
  const apiToken = randomBytes(32).toString('hex');
  // The port the engine is asked to listen on; `port`, below, is the one it says it took.
  const enginePort = launch.port ?? DEFAULT_API_PORT;
  const env = buildServerEnv({
    layout,
    apiToken,
    port: enginePort,
    version: app.getVersion(),
    systemRoot: process.env.SystemRoot,
    tempDir: app.getPath('temp'),
    alldebridApi: launch.alldebridApi,
    ytDlpReleases: launch.ytDlpReleases,
    bunkr: launch.bunkr,
  });
  // The keys of the services the engine is connected to: the engine asks, main keeps them
  // sealed by the system (engine/key-vault.ts).
  const keys = new KeyVault({
    cipher: systemCipher(app.getPath('userData')),
    files: new KeyFolder(layout.keysDir),
    log,
  });
  // What opens a key is made now, before the engine starts, rather than when a service is
  // connected: it is on disk by the time a person connects one (docs/adr/0023).
  void keys.prepare();

  // The theme the engine said last time: the window shows before the engine can say it. Read
  // before anything exists that could ask for a quit.
  const theme = new RememberedTheme(new JsonFile(layout.themePath), log);
  const startingTheme = await theme.read();
  // The update a quit before could not install (#455): said in the window of this start. Read here
  // for the same reason; clearing it is not waited for.
  const updateRecord = oneWriteAtATime(new JsonFile(layout.updateRecordPath));
  const notInstalled = await readNotInstalled(updateRecord, app.getVersion(), log);

  let port = 0;
  // A quit the person asked for — the tray's Quit, or a close that quits —
  // is the only one that installs an update (docs/adr/0007-automatic-updates.md).
  let quitAskedByPerson = false;
  const quitAsAsked = () => {
    quitAskedByPerson = true;
    app.quit();
  };
  // Read anew after every wait: a quit may have begun meanwhile.
  const isQuitting = () => quit.begun();
  const engine = (): EngineAccess => ({ origin: appOrigin(port), apiToken, fetch });
  const activity = () => downloadActivity(engine(), ENGINE_ANSWER_LIMIT_MS);
  // Kept only by a start that succeeds: one that fails ends Scia.
  const engineStarted = Promise.withResolvers<undefined>();

  // Shown at once, saying that Scia is starting: it follows the engine once the engine is ready.
  const window = new MainWindow({
    apiToken,
    version: app.getVersion(),
    platform: process.platform,
    devTools: !app.isPackaged,
    log,
    theme: startingTheme,
    onCloseRequested: () => {
      void closeRequested();
    },
    // Electron ends the process the moment this returns, the engine with it, unless its own quit
    // has begun (`TerminateCurrentProcessImmediately` unless `is_quitting()`,
    // shell/browser/native_window_views_win.cc, v44): begun here, before returning, and let stand.
    // Windows is not asked to wait.
    onSessionEnd: (reasons) => {
      quit.sessionEnded(reasons);
      app.quit();
    },
  });
  log.info('window_starting', { theme: startingTheme, visible: window.isVisible() });
  const openWindow = opensUnlessQuitting(isQuitting, () => {
    window.focus();
  });

  // Whether everything is paused, as the engine last said.
  let paused = false;
  const tray = createSystemTray({
    iconPath: join(__dirname, 'assets', 'tray.png'),
    onOpen: openWindow,
    onQuit: quitAsAsked,
    onAll: (command) => {
      actOnAll(command, engine(), ENGINE_ANSWER_LIMIT_MS).then(
        (count) => {
          log.info('tray_all', { command, count });
        },
        (error: unknown) => {
          log.warn('tray_all_not_answered', { command, error: errorLine(error) });
        },
      );
    },
    tooltip: async () => trayTooltip(await activity().catch(() => undefined), paused),
    log,
  });
  const notices = new ShownNotices(new JsonFile(layout.noticesPath), log);

  const trayAvailable = async () => {
    const shown = await trayShown({
      trayMade: tray !== undefined,
      platform: process.platform,
      askHost: () => askTrayHost(),
    });
    log.info('tray_host', shown);
    return shown.shown;
  };
  // What closing does, as the engine last said the person chose (#740).
  let windowClose: WindowClose | undefined;
  const closeQuestions = new CloseQuestions({
    tell: () => window.tell(BridgeChannel.CloseAsked),
    trayShown: trayAvailable,
    wait: (run) => {
      const timer = setTimeout(run, PAGE_ANSWER_LIMIT_MS);
      return () => {
        clearTimeout(timer);
      };
    },
  });
  // The window does what the person chose, or the page asks them; where it cannot, it goes at once
  // and Scia stays in the tray while it has downloads to finish, or all of them paused at once, and
  // a tray is shown, and quits otherwise (engine/close-policy.ts, engine/tray-host.ts).
  const closer = new WindowCloser({
    chosen: () => windowClose,
    ask: () => {
      // One closed from the taskbar may be minimized: the question is to be seen.
      openWindow();
      return closeQuestions.ask();
    },
    minimize: () => {
      window.minimize();
    },
    trayAvailable,
    quitting: isQuitting,
    visible: () => window.isVisible(),
    hide: () => {
      window.hide();
    },
    quit: quitAsAsked,
    activity: async () => {
      await engineStarted.promise;
      windowClose ??= await windowCloseOfEngine(engine(), ENGINE_ANSWER_LIMIT_MS).catch(
        () => undefined,
      );
      try {
        return await activity();
      } catch (error) {
        log.warn('activity_unknown', { error: errorLine(error) });
        throw error;
      }
    },
  });
  // A notification nobody holds is collected, and its click is lost. Every one of them is held, not
  // the last: an earlier notification is still on screen, or in the system's list, and a click on it
  // has to open the window too. Not let go when the system says it closed — it says so as soon as it
  // has shown it, while the person can still click.
  const heldNotices = new Kept<Notification>(HELD_NOTICES);

  // The row of the last notification clicked, until the page takes it: one still loading asks later.
  let rowAsked: RowAsked | null = null;

  // Every notification but the one a window put away shows once: only while nobody looks at the
  // window and no quit has begun — but for the one that says it goes on —, held while it can still
  // be clicked, and a click opens the window.
  // `name` names its lines in the log; `asked` is what the log says of what was handed to the
  // system — never a file, a link or a key.
  function showNotice(
    text: { readonly title: string; readonly body: string },
    inFront: boolean,
    name: string,
    asked?: Record<string, unknown>,
    leadsTo?: RowAsked | null,
  ): void {
    if (isQuitting() || inFront) return;
    present(text, name, asked, leadsTo);
  }

  function present(
    text: { readonly title: string; readonly body: string },
    name: string,
    asked: Record<string, unknown> = { title: text.title },
    leadsTo: RowAsked | null = null,
  ): void {
    if (!Notification.isSupported()) return;
    const shown = new Notification(text);
    heldNotices.keep(shown);
    shown.on('click', () => {
      log.info(`${name}_notice_clicked`, {});
      heldNotices.release(shown);
      rowAsked = leadsTo;
      openWindow();
      window.tell(BridgeChannel.RowAsked);
    });
    shown.on('show', () => {
      log.info(`${name}_notice_shown`, {});
    });
    shown.on('failed', (_event, error) => {
      heldNotices.release(shown);
      log.warn(`${name}_notice_failed`, { error });
    });
    log.info(`${name}_notice_asked`, asked);
    shown.show();
  }

  // What ended while Scia ran is said by the system when the person is not looking at the list
  // (engine/ended-downloads.ts, ended-batch.ts, ended-notice.ts). Main hears it from the
  // engine's own events, not from the page, which may be hidden.
  const ended = new EndedDownloads();
  let latest: readonly Download[] = [];
  const listening = new AbortController();
  const endedBatch = new EndedBatch({
    wait: (ms, run) => {
      const timer = setTimeout(run, ms);
      return () => {
        clearTimeout(timer);
      };
    },
    deliver: notifyEnded,
  });

  function notifyEnded(downloads: readonly Ended[]): void {
    const { inFront, asked } = window.isInFront();
    // Idle in the tray: the window was put away and nothing is running or waiting any more.
    const lastOfHiddenScia = window.isPutAway() && unfinished(activityOf(latest)) === 0;
    const completed = downloads.filter((download) => download.ending === Ending.Completed).length;
    log.info('downloads_ended', {
      completed,
      failed: downloads.length - completed,
      inFront,
      asked,
      lastOfHiddenScia,
    });
    // A person looking at the list sees its rows change.
    const text = endedNotice(downloads, { lastOfHiddenScia });
    // The title names no file: it is what was handed to the system, for whoever reads the log.
    const handed = {
      title: text.title,
      bodyLines: text.body.split('\n').length,
      saysStillInTray: text.body.includes(STILL_IN_TRAY),
    };
    showNotice(text, inFront, 'ended', handed, rowOfEnded(downloads));
  }

  const electronClipboard: Clipboard = {
    read: () => clipboard.readText(),
    // Electron 44 lists the standard formats from Windows' `IsClipboardFormatAvailable`, which
    // answers without opening the clipboard.
    holdsText: () => clipboard.has('text/plain'),
    every: (ms, run) => {
      const timer = setInterval(run, ms);
      return () => {
        clearInterval(timer);
      };
    },
  };
  // The links copied while the switch is on (engine/clipboard-watch.ts, docs/adr/0012): main
  // reads the clipboard, the engine keeps what it knows, ready. Said by the system when the
  // person is not looking at the list.
  let newestOffered: string | undefined;
  const clipboardWatch = new ClipboardWatch({
    ...(process.platform === 'linux' && process.env.WAYLAND_DISPLAY
      ? waylandClipboard({
          electron: electronClipboard,
          hasKeyboard: () => BrowserWindow.getFocusedWindow() !== null,
          log,
        })
      : electronClipboard),
    offer: async (links) => {
      const added = await offerToEngine(links, engine(), OFFER_ANSWER_LIMIT_MS);
      newestOffered = added.at(-1) ?? newestOffered;
      return added.length;
    },
    added: (added) => {
      // The filter in use may hide them: a ready row is under "All" alone (#788).
      const leadsTo: RowAsked | null =
        newestOffered === undefined ? null : { kind: 'download', id: newestOffered };
      notifyOffered('clipboard_links_added', added, offeredNotice, leadsTo);
    },
    offerMagnets: (magnets) => offerMagnetsToEngine(magnets, engine(), OFFER_ANSWER_LIMIT_MS),
    sent: (sent) => {
      notifyOffered('clipboard_magnets_sent', sent, sentNotice);
    },
    log,
  });

  function notifyOffered(
    event: string,
    added: number,
    noticeOf: (count: number) => { title: string; body: string },
    leadsTo: RowAsked | null = null,
  ): void {
    const { inFront, asked } = window.isInFront();
    log.info(event, { added, inFront, asked });
    // What is handed to the system is a count: no link, no magnet.
    const text = noticeOf(added);
    if (added > 0) showNotice(text, inFront, 'offered', { title: text.title }, leadsTo);
  }

  // Every connection of a service while nobody looks at the window — a code confirmed on the
  // service's site, Settings open or closed — is said by the system, and so is a confirmed code
  // whose key connected nothing (the owner, #146; docs/adr/0013). A person looking at the window sees
  // Settings, or the account's button, change.
  const newlyConnected = new NewlyConnected();
  const newCodeFailure = new NewCodeFailure();

  function notifyConnected(id: IntegrationId): void {
    const { inFront, asked } = window.isInFront();
    log.info('service_connected_heard', { service: id, inFront, asked });
    showNotice(connectedNotice(id), inFront, 'connected');
  }

  function notifyCodeFailed(failed: CodeConnectFailed): void {
    const { inFront, asked } = window.isInFront();
    log.info('code_failure_heard', {
      service: failed.service,
      failure: failed.failure,
      inFront,
      asked,
    });
    showNotice(codeFailedNotice(failed), inFront, 'code_failed');
  }

  async function closeRequested(): Promise<void> {
    await sayWhereItWent(await closer.close());
  }

  // The person's answer to the question. What is remembered is written before a quit stops the engine;
  // what could not be is said to the page, which tells the person, once the window did as asked.
  async function closeAnswered(choice: CloseChoice, remember: boolean): Promise<void> {
    log.info('close_answered', { choice, remember });
    const kept = remember
      ? keepWindowClose(choice, engine(), ENGINE_ANSWER_LIMIT_MS).then(
          () => {
            // Before the engine's next event, which says it too.
            windowClose = choice;
            return true;
          },
          (error: unknown) => {
            log.warn('close_choice_not_kept', { error: errorLine(error) });
            return false;
          },
        )
      : Promise.resolve(true);
    if (choice === WindowClose.Quit) {
      window.hide();
      await kept;
    }
    await sayWhereItWent(await closer.closeAs(choice));
    if (!(await kept)) throw new Error('The choice was not remembered.');
  }

  async function sayWhereItWent(result: CloseResult): Promise<void> {
    if (result.outcome !== CloseOutcome.Hidden) return;
    log.info('window_hidden_to_tray', { ...result.activity });
    // Asked in this order: a notice is recorded as shown only where it can be shown.
    const { id, title, body } = hiddenNotice(result.activity);
    const stillHidden = () => !window.isVisible();
    if (Notification.isSupported() && (await notices.firstTime(id, stillHidden))) {
      const notice = new Notification({ title, body });
      heldNotices.keep(notice);
      notice.on('click', openWindow);
      notice.show();
    }
  }

  // The window's own colours are the theme's, which the engine keeps: asked before the page
  // loads, whenever the page says the theme changed, and once the page has learned the settings
  // after reaching the engine. An engine that does not say leaves
  // the window as it is. Main keeps what it said, for the window of the next start.
  // An answer that comes back after a later ask — a restart, a change in Settings — is dropped.
  const askTheme = lastAsked(() => themeOfEngine(engine(), ENGINE_ANSWER_LIMIT_MS));
  const wearTheme = async () => {
    try {
      const chosen = await askTheme();
      if (chosen === undefined) return;
      window.wear(chosen);
      // Never waited for: the page loads without it. It rejects only for a line of the log that
      // throws, which electron-log does not, and its error handler would catch.
      void theme.keep(chosen);
    } catch (error) {
      log.warn('theme_unknown', { error: errorLine(error) });
    }
  };
  const followEngine = async () => {
    await wearTheme();
    window.followServer(port);
  };

  const giveUp = (failure: EngineFailure, reason: string) => {
    log.error('engine_gave_up', { failure, reason });
    // A window that says Scia is starting has no place beside a box that says it did not.
    window.hide();
    tray?.destroy();
    const box = engineFailureNotice(failure, { port: enginePort, logPath });
    dialog.showErrorBox(box.title, box.body);
    app.exit(1);
  };

  // Where a release carries an installer for this system, the packaged app looks for new versions
  // and installs one at a quit the person asks for (engine/updates.ts).
  const updating = {
    packaged: app.isPackaged,
    platform: process.platform,
    version: app.getVersion(),
  };
  // An updater that cannot be made leaves Scia as it is, and a line in the log: nothing in the
  // start depends on it.
  // Every start of Scia after this one ends, owed or asked (engine/relaunch.ts).
  const relaunch = () => {
    const start = relaunchOf({
      appImage,
      appImageFile: process.env.APPIMAGE,
      args: argumentsAfter(process.argv.slice(1), process.cwd(), opened),
      pid: process.pid,
    });
    log.info('relaunch_asked', { by: start.by });
    if (start.by === RelaunchBy.Electron) {
      app.relaunch(start.options);
    } else if (!startDetached(start.command, start.args)) {
      // Scia quits all the same: it was asked to, and the person starts it again by hand.
      log.warn('relaunch_failed', { by: start.by });
    }
  };
  const makeUpdates = (): Updates | undefined => {
    if (!updatesApply(updating)) {
      log.info('updates_off', updating);
      return undefined;
    }
    // The package Scia was installed from decides its updater (engine/updater-kind.ts, ADR 0029).
    const kind = updaterKind({ platform: process.platform, appImage, packageType: packageType() });
    if (kind === undefined) {
      log.info('updates_off', { ...updating, kind: 'none' });
      return undefined;
    }
    const wait = (ms: number, run: () => void) => {
      const timer = setTimeout(run, ms);
      return () => {
        clearTimeout(timer);
      };
    };
    const tellUpdateChanged = () => {
      window.tell(BridgeChannel.UpdateChanged);
    };
    try {
      return new Updates({
        version: updating.version,
        isFile,
        ...(notInstalled === undefined ? {} : { notInstalled }),
        // Waited for by the quit whose install failed, within its bound.
        keep: (record) => keepNotInstalled(updateRecord, record, { wait, log }),
        betas: () => betasOfEngine(engine(), ENGINE_ANSWER_LIMIT_MS),
        // The AppImage replaced in place is started once this process has ended: started now,
        // it would meet this Scia's single-instance lock.
        ...createUpdater(log.scope('updater'), kind, { relaunch, wait }),
        // The page asks what is true of the update; main only says that it changed.
        onOffer: tellUpdateChanged,
        onComing: tellUpdateChanged,
        wait,
        log,
      });
    } catch (error) {
      log.warn('updates_off', { ...updating, error: errorLine(error) });
      return undefined;
    }
  };
  const updates = makeUpdates();

  const supervisor = new ServerSupervisor({
    start: () =>
      startServer({
        entry: layout.serverEntry,
        env,
        log,
        answer: (message) => keys.answer(message),
      }),
    policy: new RestartPolicy(),
    now: Date.now,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    onRestarted: (restartedOn) => {
      port = restartedOn;
      log.info('engine_restarted', { port });
      void followEngine();
    },
    onGaveUp: (last) => {
      giveUp(failureOfRestarts(last), 'too many restarts');
    },
    log,
  });

  // Everything that can ask for a quit, or bring the window back, is wired before the first
  // wait once the window exists: the tray exists from this moment, and the engine can take a
  // minute to start.

  // Quitting never hangs and never goes through the window: the window hides at once, the
  // engine is asked to stop and write its state (engine/engine-process.ts bounds the wait), then the
  // process ends (engine/quit.ts). Whether to install is decided while the engine still runs (it
  // keeps the betas switch), and the installer starts once the engine has stopped and written its
  // state: the installer ends whatever still runs of Scia. The end of the session takes the same
  // road, the engine asked at once and nothing installed.
  let openedAtQuit = false;
  // A quit after which Scia starts by itself, the person having asked for it (#133).
  let startsAgain = false;
  let saidStillClosing = false;
  const quit = new Quit({
    settle: () => {
      listening.abort();
      endedBatch.stop();
      clipboardWatch.watch(false);
      window.hide();
      tray?.destroy();
    },
    installs: (askedByPerson) => updates?.atQuit({ askedByPerson }) ?? Promise.resolve(false),
    stopEngine: () => supervisor.stop(),
    // A restart the person was granted starts Scia again, by the installer or by itself, and so does
    // something opened while Scia quits.
    finish: (install) =>
      finishWithOpened(
        install,
        () => openedAtQuit,
        async (toInstall) => (await updates?.finish(toInstall)) === true,
      ),
    relaunch,
    exit: () => {
      app.exit(0);
    },
    log,
  });
  // Electron's own quit — closing every window — is refused every time, or the close handler,
  // which prevents a close, would cancel the quit and be asked again. But at the end of the
  // session: Electron ends the process the moment the window's `session-end` returns unless its
  // own quit has begun, so the session's end begins it and lets it stand (`onSessionEnd`).
  app.on('before-quit', (event) => {
    if (quit.sessionHasEnded()) return;
    event.preventDefault();
    quit.asked(quitAskedByPerson);
  });
  // Reached only by the session's end, once the window has closed: held until Quit has seen the
  // engine stop and ends the process itself, with `app.exit`.
  app.on('will-quit', (event) => {
    event.preventDefault();
    log.info('electron_quit_held');
  });

  // Starting Scia again brings the window back, also while it starts, when the window says so. The
  // page asks for what it was started with, that of this start as it loads.
  app.on('second-instance', () => {
    log.info('second_instance', { opened: opened.length });
    // Not one opened before, which no page took: a Scia that cannot start would start for ever.
    openedAtQuit ||= isQuitting() && opened.length > 0;
    // Nobody is to open again a Scia that starts by itself, nor one the end of the session closed.
    const byItself = openedAtQuit || startsAgain || quit.sessionHasEnded();
    if (isQuitting() && !byItself && !saidStillClosing) {
      saidStillClosing = true;
      present(STILL_CLOSING_NOTICE, 'still_closing');
    }
    openWindow();
    window.tell(BridgeChannel.Opened);
  });
  window.answer(BridgeChannel.TakeOpened, async () => {
    const next = isQuitting() ? undefined : opened.shift();
    if (next === undefined) return null;
    return 'magnet' in next ? next.magnet : readOpened(next.path, TORRENT_MOST_BYTES);
  });

  window.answer(BridgeChannel.TakeCloseQuestion, () => closeQuestions.take());
  window.answer(BridgeChannel.CloseWindow, async (choice, remember) => {
    if (!isCloseChoice(choice)) throw new Error('Not a way to close the window.');
    await closeAnswered(choice, remember === true);
  });
  window.answer(BridgeChannel.TakeRowAsked, () => {
    const taken = rowAsked;
    rowAsked = null;
    return Promise.resolve(taken);
  });

  window.answer(BridgeChannel.RevealDownload, async (id) => {
    return openIfThere(
      await completedDownloadPath(id, engine(), ENGINE_ANSWER_LIMIT_MS),
      isFile,
      (path) => {
        shell.showItemInFolder(path);
        return Promise.resolve('');
      },
      log,
    );
  });
  window.answer(BridgeChannel.OpenDownload, async (id) => {
    return openIfThere(
      await completedDownloadPath(id, engine(), ENGINE_ANSWER_LIMIT_MS),
      isFile,
      (path) => shell.openPath(path),
      log,
    );
  });
  // The page names downloads by id; main moves only the files the engine names (#491).
  window.answer(BridgeChannel.TrashDownloads, async (ids) => {
    const answer = await trashDownloads(ids, engine(), ENGINE_ANSWER_LIMIT_MS, (path) =>
      shell.trashItem(path),
    );
    if (answer.refused > 0) log.warn('files_not_trashed', { refused: answer.refused });
    return answer;
  });
  window.answer(BridgeChannel.OpenGroupFolder, async (id) => {
    return openIfThere(
      await groupFolderPath(id, engine(), ENGINE_ANSWER_LIMIT_MS),
      isFolder,
      (path) => shell.openPath(path),
      log,
    );
  });

  const oneFolderDialog = oneAtATime<FolderForLinks>();
  const pickFolder = (current: string) => window.pickFolder(current);
  window.answer(BridgeChannel.ChooseDownloadFolder, () =>
    oneFolderDialog(undefined, () =>
      chooseDownloadFolder(pickFolder, engine(), ENGINE_ANSWER_LIMIT_MS, isQuitting),
    ),
  );
  window.answer(BridgeChannel.ChooseFolderOf, (id) =>
    oneFolderDialog(id, () =>
      chooseFolderOf(id, pickFolder, engine(), ENGINE_ANSWER_LIMIT_MS, isQuitting),
    ),
  );
  window.answer(BridgeChannel.ChooseFolderForLinks, () =>
    oneFolderDialog(BridgeChannel.ChooseFolderForLinks, () =>
      chooseFolderForLinks(pickFolder, engine(), ENGINE_ANSWER_LIMIT_MS, isQuitting),
    ),
  );

  window.answer(BridgeChannel.ThemeChanged, wearTheme);

  // The version a quit would install, for the page to offer beside the name (#133), the one a quit
  // before could not install (#455), and the one on its way, for Settings (#916).
  window.answer(BridgeChannel.UpdateOffered, async (): Promise<UpdateState> => ({
    selfUpdating: updates !== undefined,
    notInstalled: notInstalled ?? null,
    ...((await updates?.state()) ?? { offered: null, coming: null }),
  }));
  window.answer(BridgeChannel.CheckForUpdates, async (): Promise<UpdateCheck> => {
    const answer = (await updates?.check()) ?? UpdateCheck.Nothing;
    log.info('update_check_asked', { answer });
    return answer;
  });
  // The person installs by hand what a quit could not: main shows the updater's own file, never a
  // path from the page. True once the file manager was asked; it says nothing of what it then did.
  window.answer(BridgeChannel.UpdateShowFile, async () => {
    const file = await updates?.fileToShow();
    if (file === undefined) {
      log.info('update_file_not_shown', {});
      return false;
    }
    shell.showItemInFolder(file);
    log.info('update_file_shown', {});
    return true;
  });
  // A restart the person asked for goes the way of any quit they ask for: the engine stops and
  // writes its state, then the installer starts — and starts Scia again after it.
  window.answer(BridgeChannel.RestartToUpdate, async () => {
    if (updates === undefined || isQuitting()) return UpdateRestart.Nothing;
    const answer = await updates.restart(async () => unfinished(await activity()));
    // The session ended while the engine was asked: that quit starts nothing.
    if (isQuitting()) return UpdateRestart.Nothing;
    if (answer === UpdateRestart.Restarting) {
      startsAgain = true;
      quitAsAsked();
    }
    return answer;
  });

  window.answer(BridgeChannel.OpenCodePage, async (id) => {
    await shell.openExternal(await codePageAddress(id, engine(), ENGINE_ANSWER_LIMIT_MS));
  });
  window.answer(
    BridgeChannel.OpenSupportPage,
    supportPageOpener((url) => shell.openExternal(url)),
  );
  window.answer(BridgeChannel.ReportProblem, async (id) => {
    const answer = await reportProblem(id, {
      version: app.getVersion(),
      platform: process.platform,
      system: `${process.platform} ${release()} ${process.arch}`,
      now: () => new Date(),
      log: () => readLog(olderLogPath) + readLog(logPath),
      addressOf: async (asked) => (await downloadOf(asked, engine(), ENGINE_ANSWER_LIMIT_MS)).url,
      copy: (text) => clipboard.writeText(text),
      open: (url) => shell.openExternal(url),
    });
    log.info('problem_reported', { answer });
    return answer;
  });

  try {
    port = await supervisor.start();
  } catch (error) {
    if (isQuitting()) return;
    giveUp(failureOfStart(error), errorLine(error));
    return;
  }
  log.info('engine_ready', { port });
  engineStarted.resolve(undefined);
  // The ear first: it reads the engine, not the theme or the page, and what ends before it
  // listens is taken for what had already ended — never said.
  void followDownloads({
    engine,
    onSnapshot: (snapshot) => {
      const { downloads, groups, watchClipboard, connectedServices, codeConnectFailed } = snapshot;
      latest = downloads;
      windowClose = snapshot.windowClose;
      paused = snapshot.paused;
      tray?.offer(allCommand(snapshot));
      updates?.engineSays({ idle: unfinished(activityOf(downloads)) === 0 });
      endedBatch.add(ended.seen(downloads, groups));
      for (const id of newlyConnected.seen(connectedServices)) notifyConnected(id);
      const failed = newCodeFailure.seen(codeConnectFailed);
      if (failed !== undefined) notifyCodeFailed(failed);
      // Heard here the moment it changes, whoever changed it; never after a quit has begun.
      clipboardWatch.watch(watchClipboard && !isQuitting());
    },
    signal: listening.signal,
    answerLimitMs: ENGINE_ANSWER_LIMIT_MS,
    silenceLimitMs: EVENTS_SILENCE_LIMIT_MS,
    retryMs: EVENTS_RETRY_MS,
    sleep: (ms, signal) => sleep(ms, undefined, { signal }),
    log,
  });
  updates?.start();
  await followEngine();
}
