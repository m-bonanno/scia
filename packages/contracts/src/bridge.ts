// The named requests of `window.scia` (apps/desktop/CLAUDE.md). No Zod here: the preload bundles
// this file.
export const BridgeChannel = {
  RevealDownload: 'downloads.reveal',
  OpenDownload: 'downloads.open',
  OpenGroupFolder: 'groups.openFolder',
  // Sends the finished files of the rows the page names to the system's trash, and removes the rows
  // whose file left: `TrashAnswer`. The page names downloads by id, never a path (#491).
  TrashDownloads: 'downloads.trash',
  ChooseDownloadFolder: 'settings.chooseDownloadFolder',
  // The folder of one download that has not begun, named by its id (#39): `FolderChange`.
  ChooseFolderOf: 'downloads.chooseFolder',
  // A folder for links not added yet (#757): `FolderForLinks`, or a `FolderChange` that is not Changed.
  ChooseFolderForLinks: 'links.chooseFolder',
  ThemeChanged: 'settings.themeChanged',
  // What main says of the update: `UpdateState`.
  UpdateOffered: 'updates.offered',
  // Sent by main to the page, with nothing in it: what it says of the update changed; the page asks.
  UpdateChanged: 'updates.changed',
  // Looks for a new version now: `UpdateCheck`. The page names nothing.
  CheckForUpdates: 'updates.check',
  RestartToUpdate: 'updates.restart',
  // Shows the downloaded file of an update that was not installed in the system's file manager;
  // the page names nothing. Answers true when main asked the file manager to show it.
  UpdateShowFile: 'updates.showFile',
  OpenCodePage: 'integrations.openCodePage',
  OpenSupportPage: 'support.openPage',
  // Copies a report of a problem and opens GitHub's form for it: `ProblemReport`. The page names a
  // failed download by id, or nothing (#679).
  ReportProblem: 'support.reportProblem',
  // The next thing a person opened with Scia from the system: the bytes of a .torrent file (#598), a
  // magnet as its text (#777), or null when nothing waits. The page names nothing.
  TakeOpened: 'opened.take',
  // Sent by main to the page, with nothing in it: something was opened; the page asks.
  Opened: 'opened.arrived',
  // Sent by main to the page, with nothing in it: the window was asked to close, and the person is to
  // say what that does (#740); the page asks.
  CloseAsked: 'window.closeAsked',
  // The question the page is to show, or null when none waits: `CloseQuestion`.
  TakeCloseQuestion: 'window.takeCloseQuestion',
  // The person's answer, a `WindowClose` but Ask, and whether to remember it.
  CloseWindow: 'window.close',
  TakeRowAsked: 'downloads.takeRowAsked',
  RowAsked: 'downloads.rowAsked',
} as const;
export type BridgeChannel = (typeof BridgeChannel)[keyof typeof BridgeChannel];

// What closing the window does (#740): a setting, and, but for Ask, the answer to the question.
export const WindowClose = {
  Ask: 'ask',
  Minimize: 'minimize',
  Tray: 'tray',
  Quit: 'quit',
} as const;
export type WindowClose = (typeof WindowClose)[keyof typeof WindowClose];
export type CloseChoice = Exclude<WindowClose, typeof WindowClose.Ask>;

export function isCloseChoice(value: unknown): value is CloseChoice {
  return value !== WindowClose.Ask && Object.values(WindowClose).some((close) => close === value);
}

// What main answers to `takeCloseQuestion`: whether a tray is shown, for the tray to be offered.
export interface CloseQuestion {
  readonly tray: boolean;
}

export function isCloseQuestion(value: unknown): value is CloseQuestion {
  return typeof value === 'object' && value !== null && 'tray' in value
    ? typeof value.tray === 'boolean'
    : false;
}

// Where a person can support Scia (#271). The page asks main to open it and names nothing: main
// opens this address alone, in the person's browser.
export const SUPPORT_PAGE = 'https://ko-fi.com/notsosnake';

// Where a problem is reported (#679): GitHub's form of a bug.
export const REPORT_PAGE = 'https://github.com/m-bonanno/scia/issues/new?template=bug.yml';

// What main answers to `reportProblem`.
export const ProblemReport = {
  Opened: 'opened',
  // No browser took the page: the report is on the clipboard all the same.
  Copied: 'copied',
} as const;
export type ProblemReport = (typeof ProblemReport)[keyof typeof ProblemReport];

// Where every release of Scia is, its packages with it: an update a quit could not install is
// downloaded from there by hand when main cannot show its file (#455).
export const RELEASES_PAGE = 'https://github.com/m-bonanno/scia/releases';

// What main answers to `openDownload`, `revealDownload` and `openGroupFolder`. An engine that
// fails, or says nothing in time, is a rejection.
export const OpenAnswer = {
  Opened: 'opened',
  // The file, or the folder, is not where it was downloaded.
  Gone: 'gone',
  // It is there, and the system did not open it. Linux does not say it: `xdg-open` is not waited
  // for, and one that found no program counts as opened.
  Refused: 'refused',
} as const;
export type OpenAnswer = (typeof OpenAnswer)[keyof typeof OpenAnswer];

// What main answers to `trashDownloads` (#491): the rows taken off the list, and the files the
// system's trash refused, whose rows stay.
export interface TrashAnswer {
  readonly removed: number;
  readonly refused: number;
}

export function isTrashAnswer(value: unknown): value is TrashAnswer {
  if (typeof value !== 'object' || value === null) return false;
  const answer = value as Record<string, unknown>;
  return (
    Number.isInteger(answer.removed) &&
    Number.isInteger(answer.refused) &&
    (answer.removed as number) >= 0 &&
    (answer.refused as number) >= 0
  );
}

// What main answers to `chooseDownloadFolder` and `chooseFolderOf`: what became of the folder. Anything that is not
// about the folder — the system's dialog failing, an engine that fails or is silent — is a
// rejection, not one of these.
export const FolderChange = {
  Changed: 'changed',
  // The person closed the dialog without choosing.
  Kept: 'kept',
  // The engine cannot make the folder that was chosen, or cannot write to it.
  Refused: 'refused',
  // The one download began, or left the list, while the person chose.
  TooLate: 'too-late',
} as const;
export type FolderChange = (typeof FolderChange)[keyof typeof FolderChange];

// The folder chosen, by the id the engine gave it: the page is told no path.
export interface FolderForLinks {
  readonly folder: string;
}

export function isFolderForLinks(value: unknown): value is FolderForLinks {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as Record<string, unknown>).folder === 'string'
  );
}

// What main answers to `restartToUpdate`. Main decides, not the page: an update never installs
// while a download runs or waits (docs/adr/0007-automatic-updates.md).
export const UpdateRestart = {
  // Scia quits, installs and starts again.
  Restarting: 'restarting',
  // A download runs or waits, or the engine did not say: the update installs at the next quit.
  Busy: 'busy',
  // No update is offered any more.
  Nothing: 'nothing',
} as const;
export type UpdateRestart = (typeof UpdateRestart)[keyof typeof UpdateRestart];

// What main answers to a check for a new version the person asked for (#916). What was found is in
// `UpdateState`.
export const UpdateCheck = {
  // There is no version to take.
  UpToDate: 'up-to-date',
  Found: 'found',
  // It is tried again later by itself.
  Failed: 'failed',
  // Nothing was asked: a quit has begun, or this Scia does not update itself.
  Nothing: 'nothing',
} as const;
export type UpdateCheck = (typeof UpdateCheck)[keyof typeof UpdateCheck];

export function isUpdateCheck(value: unknown): value is UpdateCheck {
  return Object.values(UpdateCheck).some((answer) => answer === value);
}

// Where a version Scia found, and has not downloaded yet, stands.
export const UpdateStage = {
  // Downloads of the person's run or wait: it is downloaded once they end.
  Waiting: 'waiting',
  Downloading: 'downloading',
  // Its download failed: the next check finds it again.
  Failed: 'failed',
} as const;
export type UpdateStage = (typeof UpdateStage)[keyof typeof UpdateStage];

export interface ComingUpdate {
  readonly version: string;
  readonly stage: UpdateStage;
}

function isComingUpdate(value: unknown): value is ComingUpdate {
  if (typeof value !== 'object' || value === null) return false;
  const { version, stage } = value as Record<string, unknown>;
  return (
    typeof version === 'string' &&
    version !== '' &&
    Object.values(UpdateStage).some((each) => each === stage)
  );
}

// What main answers to `updateOffered`.
export interface UpdateState {
  // Whether this Scia updates itself: an installed release does, and no other build.
  readonly selfUpdating: boolean;
  // The version the next quit would install.
  readonly offered: string | null;
  // The version whose install failed at the last quit (#455).
  readonly notInstalled: string | null;
  // The version found and not downloaded yet, also while an older one is offered (#916).
  readonly coming: ComingUpdate | null;
}

function isVersionOrNull(value: unknown): value is string | null {
  return value === null || (typeof value === 'string' && value !== '');
}

export function isUpdateState(value: unknown): value is UpdateState {
  if (typeof value !== 'object' || value === null) return false;
  const state = value as Record<string, unknown>;
  return (
    typeof state.selfUpdating === 'boolean' &&
    isVersionOrNull(state.offered) &&
    isVersionOrNull(state.notInstalled) &&
    (state.coming === null || isComingUpdate(state.coming))
  );
}

export function isFolderChange(value: unknown): value is FolderChange {
  return Object.values(FolderChange).some((change) => change === value);
}

// The systems whose releases carry a package an installed Scia updates itself from — Windows'
// installer, Linux's AppImage and .deb (docs/adr/0007-automatic-updates.md, 0029): main updates only
// there, and Settings offers the betas only there. Electron's names, as `window.scia.platform`
// says them.
export const SELF_UPDATING_PLATFORMS = ['win32', 'linux'] as const;

// The row a clicked notification leads to: a download's, or its group's (#57).
export interface RowAsked {
  readonly kind: 'download' | 'group';
  readonly id: string;
}

export function isRowAsked(value: unknown): value is RowAsked {
  if (typeof value !== 'object' || value === null) return false;
  const row = value as Record<string, unknown>;
  return (row.kind === 'download' || row.kind === 'group') && typeof row.id === 'string';
}
