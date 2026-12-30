import { AlbumFailure } from './album.ts';
import { PageFailure } from './page.ts';
import { ServiceFailure, UnlockFailure } from './service.ts';

export const DownloadStatus = {
  // Taken from the clipboard, or added without starting (#757): it waits for the person's Start, never
  // for a free slot of the queue.
  Ready: 'ready',
  Queued: 'queued',
  Downloading: 'downloading',
  Paused: 'paused',
  Completed: 'completed',
  Failed: 'failed',
} as const;
export type DownloadStatus = (typeof DownloadStatus)[keyof typeof DownloadStatus];

// Why a download stopped on its own. The person reads the text the renderer maps the code to.
export const DownloadFailure = {
  // The connection dropped or the host never answered, after every retry.
  Network: 'NETWORK',
  // The host did not prove who it is: its certificate has expired, or nobody Scia knows signed it.
  Certificate: 'CERTIFICATE',
  // The host answered with a refusal (403, 404, 5xx).
  HttpStatus: 'HTTP_STATUS',
  // The host answered a web page where the link names a file (page-in-place.ts, #851).
  WebPage: 'WEB_PAGE',
  // The file could not be written: disk full, folder gone, no permission.
  Disk: 'DISK',
  // The host closed the transfer before the announced size, or sent other bytes than those asked.
  Incomplete: 'INCOMPLETE',
  // The link goes through a service, and the service refused or did not answer (service.ts).
  ...ServiceFailure,
  ...UnlockFailure,
  // The link is a page, and the video in it was not downloaded (page.ts).
  ...PageFailure,
  // The link is an album of a file host, or one of its files' pages, and gave no file (album.ts).
  ...AlbumFailure,
} as const;
export type DownloadFailure = (typeof DownloadFailure)[keyof typeof DownloadFailure];

// What Scia is at for a running download while no byte of it comes (#817).
export const DownloadWork = {
  // A connected service is asked for the direct link (#852).
  Unlocking: 'unlocking',
  // Of a video: which file or stream its page plays.
  ReadingPage: 'reading_page',
  // The pieces of a stream, or a picture and its sound, made into the file.
  MakingFile: 'making_file',
} as const;
export type DownloadWork = (typeof DownloadWork)[keyof typeof DownloadWork];

// Why a queued download is not started though there is room: whom it needs does not answer. Scia asks
// again by itself, until it does (#724).
export const WaitCause = {
  // The host of the link, or the line to it: they look the same from here.
  Host: 'host',
  // The service the link goes through (#726).
  Service: 'service',
} as const;
export type WaitCause = (typeof WaitCause)[keyof typeof WaitCause];

export function canPause(status: DownloadStatus): boolean {
  return status === DownloadStatus.Queued || status === DownloadStatus.Downloading;
}

export function canStart(status: DownloadStatus): boolean {
  return status === DownloadStatus.Ready;
}

export function canResume(status: DownloadStatus): boolean {
  return status === DownloadStatus.Paused || status === DownloadStatus.Failed;
}

// Running, or waiting in the queue for its turn: what keeps Scia from quitting at a close and an
// update from restarting over it (#133). Main counts the same (apps/desktop/src/engine/download-activity.ts).
export function isUnderWay(status: DownloadStatus): boolean {
  return status === DownloadStatus.Downloading || status === DownloadStatus.Queued;
}

// Neither completed nor ready: removing it throws its bytes away. What a row's × asks "Delete"
// for, and what a group's Remove counts.
export function isUnfinished(status: DownloadStatus): boolean {
  return status !== DownloadStatus.Completed && status !== DownloadStatus.Ready;
}
