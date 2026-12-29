import type { Download } from '@scia/contracts';
import { AlbumFailure, DownloadFailure, DownloadStatus, PageFailure, WaitCause } from '@scia/core';
import {
  formatBytes,
  formatDuration,
  formatPercent,
  formatSpeed,
  NBSP,
  SEPARATOR,
} from '@/lib/format.ts';
import {
  CAUSE_NOT_KNOWN,
  directLinkFailedMessage,
  linkNotUnlockedMessage,
  SERVICE_NAME,
} from '@/lib/messages.ts';
import { siteOf } from './shown-name.ts';

// Said of a link that was a page, when its site's video was not downloaded. Each sentence is
// true of every cause its code covers: "does not show this to Scia" is a private, removed or
// country-limited video, a post's picture (#451), or an item gone from a post (#208), alike.
const PAGE_NOT_DOWNLOADED: Readonly<Record<PageFailure, string>> = {
  [PageFailure.Drm]:
    'The video on this page is protected. Scia does not download protected videos.',
  [PageFailure.VideoUnavailable]:
    'The site does not show this to Scia. It may be private, removed, or not available in your country.',
  // The owner's words (#639). A VPN is the one cause a person can mend: its address is shared with
  // many, programs among them.
  [PageFailure.Robot]: 'The site took Scia for a robot. If you use a VPN, turn it off and retry.',
  // A login wall, an age check: Scia signs in to none, and
  // offers no remedy until the person can hand their own session over (#210).
  [PageFailure.SignIn]:
    'The site shows this only to people signed in to it. Scia does not sign in.',
  // The session ended, or the account may not see the page: looking tells which. A link sent renews
  // the session, which Retry does not (docs/adr/0034).
  [PageFailure.SessionRefused]:
    'Scia could not see this with your account. If you see it in your browser, download it again from there with Scia’s extension.',
  // DASH, picture and sound apart in a form Scia does not join (docs/adr/0021), or a stream that
  // changes partway — the page may offer another form beside it: the sentence is true of all.
  [PageFailure.FormatUnsupported]: 'The site offers this in a form Scia cannot download yet.',
  // Any refusal of the join — a layout Scia does not join, boxes that do not hold together — and
  // whether or not the page offers another version: Retry looks, and says what it finds (#241).
  // "Best version", not "best quality": best by Scia's rank, where an mp4 stands above more lines
  // in another container, so what Retry takes may have more lines than the pair it replaces.
  [PageFailure.NotJoined]:
    'Scia could not join the picture and sound of the best version of this video. Try again: Scia looks for another version on the page.',
  // A list of videos, of tracks, of episodes, or a list of a site's pages that is no post (#208):
  // the sentence names none of them, and no remedy.
  [PageFailure.Playlist]:
    'This page holds several items, not one. Scia cannot download them from this link yet.',
  // Recording a live stream comes later (#121).
  [PageFailure.Live]: 'This video is a live stream. Scia does not record live streams yet.',
  // Busy, in maintenance, too many requests, or no answer in time: waiting mends all of them.
  [PageFailure.SiteBusy]: 'The site did not answer properly. Try again later.',
  // An error Scia does not know, a reader that could not start or said nothing it understands:
  // none is mended by waiting, so no remedy is offered.
  [PageFailure.Unreadable]: 'Scia could not read what is on this page.',
};

// Said of an album of a file host, and of one of its files' pages (docs/adr/0024): each sentence
// is true of the album's row and of a file's alike. The link the site gave says its status.
const ALBUM_NOT_READ: Readonly<
  Record<Exclude<AlbumFailure, typeof AlbumFailure.LinkFailed>, string>
> = {
  [AlbumFailure.Gone]: 'The site no longer has this, or the link is wrong.',
  // A check Scia does not pass, among them: it gets around none.
  [AlbumFailure.Refused]: 'The site refuses to show this to Scia.',
  // Not mended by waiting: the site changed how it writes its pages, and Scia reads them anew.
  [AlbumFailure.Unrecognised]:
    'Scia could not read this page of the site. A later version of Scia may read it.',
  [AlbumFailure.Empty]: 'This album has no files.',
};

function isAlbumFailure(failure: DownloadFailure): failure is keyof typeof ALBUM_NOT_READ {
  return Object.hasOwn(ALBUM_NOT_READ, failure);
}

// The address a site gave a file at this run, not the link that was pasted: a file host's
// (docs/adr/0024), or that of a page's video or a post's picture (#451; docs/adr/0009, point 6).
function siteLinkFailedMessage(status: number | null, retry: string): string {
  const code = status === null ? '' : ` (${String(status)})`;
  return `The link the site gave for this file no longer works${code}. Try again: ${retry} for a new one.`;
}

// A refusal says that the link is no good. Anything else is a server too busy to give the file, or
// one that gave what was not asked for, and the link may be as good as before.
const refusesTheLink = (status: number): boolean =>
  status >= 400 && status < 500 && status !== 408 && status !== 429;

function isPageFailure(failure: DownloadFailure): failure is PageFailure {
  return Object.hasOwn(PAGE_NOT_DOWNLOADED, failure);
}

// "MP4 1080p": the container, then the lines of picture when the site says them.
function mediaText(media: NonNullable<Download['media']>): string {
  const container = media.ext.toUpperCase();
  // Held together: "MP4" alone at the end of a line and "1080p" at the start of the next say less.
  return media.height === null ? container : `${container}${NBSP}${String(media.height)}p`;
}

// The fact, then the remedy where there is one: trying again does not bring back a deleted file.
function failureText(download: Download): string {
  // The host a service or a page's site sent Scia to: the address is theirs, and so is the
  // remedy.
  const { via } = download;
  const atAnAddressGiven =
    download.failure === DownloadFailure.HttpStatus ||
    download.failure === DownloadFailure.Network ||
    download.failure === DownloadFailure.Incomplete;
  const status = download.failure === DownloadFailure.HttpStatus ? download.failureStatus : null;
  if (atAnAddressGiven && (via !== null || download.media !== null)) {
    if (status !== null && !refusesTheLink(status)) {
      return `The server that has this file did not answer properly (${String(status)}). Try again later.`;
    }
    return via === null
      ? siteLinkFailedMessage(status, 'Scia reads the page')
      : directLinkFailedMessage(status, via);
  }
  switch (download.failure) {
    case DownloadFailure.HttpStatus:
      if (download.failureStatus === 404) return 'The file is no longer at this address.';
      if (download.failureStatus === 401 || download.failureStatus === 403) {
        return 'The server denies access to this file.';
      }
      return download.failureStatus === null
        ? 'The server refused the request. Try again later.'
        : `The server answered with an error (${String(download.failureStatus)}). Try again later.`;
    case DownloadFailure.Disk:
      return 'The file could not be written. Check the free space and the folder, then try again.';
    case DownloadFailure.Incomplete:
      return 'The server closed the transfer before the end. Try again.';
    case DownloadFailure.Network:
      return 'Connection interrupted. Try again.';
    case null:
      return CAUSE_NOT_KNOWN;
  }
  if (isPageFailure(download.failure)) return PAGE_NOT_DOWNLOADED[download.failure];
  if (download.failure === AlbumFailure.LinkFailed) {
    return siteLinkFailedMessage(download.failureStatus, 'Scia asks the site');
  }
  // A file of an album: its link is Scia's own making.
  if (download.failure === AlbumFailure.Gone && download.group !== null) {
    return 'The site no longer has this file.';
  }
  if (isAlbumFailure(download.failure)) return ALBUM_NOT_READ[download.failure];
  // What is left is a service's: it did not give a link for this one.
  return linkNotUnlockedMessage(download.failure, download.via);
}

// How far it is: by its bytes, or — a stream, whose size is not known before — by its pieces.
function percentText(download: Download): string[] {
  const { timeline } = download;
  if (timeline !== null) {
    const doneMs = timeline.segments.reduce((sum, piece) => sum + piece.downloaded, 0);
    return [formatPercent(doneMs, timeline.totalMs)];
  }
  return download.totalBytes === null
    ? []
    : [formatPercent(download.downloadedBytes, download.totalBytes)];
}

function progressText(download: Download): string {
  const done = formatBytes(download.downloadedBytes);
  return download.totalBytes === null ? done : `${done} of ${formatBytes(download.totalBytes)}`;
}

const restartsOnResume = (download: Download): boolean =>
  download.status === DownloadStatus.Paused && !download.resumable && download.downloadedBytes > 0;

// A line that must not lose its end wraps: a failure's, which ends with its remedy, and the one
// that says a resume loses the bytes. Any other is cut where the row ends: it changes while a
// download runs, and one that wrapped and unwrapped would move the list.
export const statusLineWraps = (download: Download): boolean =>
  download.status === DownloadStatus.Failed || restartsOnResume(download);

// The one line under a file's name: where it is, how fast, how long. Facts first; that it
// goes through a service comes last, and stays when the file is there.
export function statusLine(download: Download): string {
  const service = download.via === null ? undefined : SERVICE_NAME[download.via];
  // Which video of a page, then the service: both say where the bytes come from.
  const origin = [
    ...(download.media === null ? [] : [mediaText(download.media)]),
    ...(service === undefined ? [] : [`via ${service}`]),
  ];
  switch (download.status) {
    // Not started yet: nothing is known of the file before its Start. A video's title
    // takes the place of its address, so its site is said here (#701).
    case DownloadStatus.Ready:
      return download.title === null ? 'Ready' : ['Ready', siteOf(download.url)].join(SEPARATOR);
    case DownloadStatus.Queued:
      if (download.waiting === null) return 'Queued';
      return [
        download.waiting === WaitCause.Service && service !== undefined
          ? `${service} is not available`
          : 'No answer from the server',
        'Scia keeps trying',
      ].join(SEPARATOR);
    case DownloadStatus.Completed:
      return [
        formatBytes(download.totalBytes ?? download.downloadedBytes),
        'Completed',
        ...origin,
        // Only Windows' engine marks, so only there can a disk refuse it (docs/adr/0003).
        ...(download.unmarked ? ['Windows will not warn about this file'] : []),
      ].join(SEPARATOR);
    case DownloadStatus.Failed:
      return failureText(download);
    case DownloadStatus.Paused:
      return [
        'Paused',
        ...percentText(download),
        // Nothing is known of one that never started: it says no "0 B" (#648).
        ...(download.totalBytes === null && download.downloadedBytes === 0
          ? []
          : [progressText(download)]),
        ...(restartsOnResume(download) ? ['will restart from the beginning'] : []),
        ...origin,
      ].join(SEPARATOR);
    case DownloadStatus.Downloading: {
      if (download.totalBytes === null && download.downloadedBytes === 0) {
        // Before a byte, a link that goes through a service is waiting for that service.
        return service === undefined ? 'Connecting…' : `Unlocking through ${service}…`;
      }
      return [
        ...percentText(download),
        progressText(download),
        formatSpeed(download.bytesPerSecond),
        ...timeLeftText(download),
        // Why it is slower than the others (#42).
        ...(download.speedLimitBytesPerSecond === null
          ? []
          : [`limit ${formatSpeed(download.speedLimitBytesPerSecond)}`]),
        ...origin,
      ].join(SEPARATOR);
    }
  }
}

function timeLeftText(download: Download): string[] {
  if (download.stalled) return ['Stalled'];
  return download.etaSeconds === null ? [] : [`${formatDuration(download.etaSeconds)} left`];
}
