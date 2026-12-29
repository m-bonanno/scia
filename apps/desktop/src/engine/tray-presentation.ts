import { LOCALE } from '@scia/contracts/locale';
import { AllCommand } from '@scia/core';
import { type AskedActivity, type DownloadActivity, unfinished } from './download-activity.ts';

export const TrayCommand = { Open: 'open', Quit: 'quit' } as const;
export type TrayCommand = (typeof TrayCommand)[keyof typeof TrayCommand];

export interface TrayMenuEntry {
  readonly command: TrayCommand | AllCommand;
  readonly label: string;
}

const ALL_LABEL: Readonly<Record<AllCommand, string>> = {
  [AllCommand.Pause]: 'Pause all',
  [AllCommand.Resume]: 'Resume all',
};

// The frequent thing to do from the tray first. Between it and "Quit", what the window's own button
// would do to every download now, or nothing when it is not there either (#649).
export function trayMenu(all: AllCommand | undefined): readonly (TrayMenuEntry | 'separator')[] {
  return [
    { command: TrayCommand.Open, label: 'Open Scia' },
    'separator',
    ...(all === undefined ? [] : [{ command: all, label: ALL_LABEL[all] }, 'separator' as const]),
    { command: TrayCommand.Quit, label: 'Quit' },
  ];
}

const APP_NAME = 'Scia';
// The separator of a download's status line in the list: one way to string facts together.
const SEPARATOR = ' · ';

// The app's name, and what it is doing when that is known. Undefined, or nothing going on, is
// the plain name: a count that may be stale is worse than none.
export function trayTooltip(activity: DownloadActivity | undefined, paused = false): string {
  return [
    APP_NAME,
    ...(paused && activity !== undefined ? ['Paused'] : []),
    ...(activity !== undefined && activity.downloading > 0
      ? [`${String(activity.downloading)} downloading`]
      : []),
    ...(activity !== undefined && activity.queued > 0
      ? [`${activity.queued.toLocaleString(LOCALE)} queued`]
      : []),
  ].join(SEPARATOR);
}

export const HIDDEN_TO_TRAY_NOTICE = {
  id: 'hidden-to-tray',
  title: 'Scia is still downloading',
  body: 'Click its icon in the system tray to open it, right-click to quit.',
} as const;
const HIDDEN_PAUSED_NOTICE = {
  id: 'hidden-to-tray-paused',
  title: 'Scia is paused',
  body: 'Click its icon in the system tray to open it, right-click to resume or quit.',
} as const;
const HIDDEN_IDLE_NOTICE = {
  id: 'hidden-to-tray-idle',
  title: 'Scia is in the system tray',
  body: 'Click its icon to open it, right-click to quit.',
} as const;

// Each said once, the first time the window goes away while Scia stays: a window that vanishes with
// no word looks like a crash, and a download that goes on unseen looks like a leak. With nothing
// running or waiting, Scia stays because everything is paused, or because the person chose so (#740).
export function hiddenNotice(activity: AskedActivity) {
  if (unfinished(activity) > 0) return HIDDEN_TO_TRAY_NOTICE;
  return activity.awaitsResume ? HIDDEN_PAUSED_NOTICE : HIDDEN_IDLE_NOTICE;
}
