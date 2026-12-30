import type { Download } from '@scia/contracts';
import {
  AlbumFailure,
  DownloadFailure,
  DownloadStatus,
  DownloadWork,
  WaitCause,
  PageFailure,
  ServiceFailure,
  UnlockFailure,
} from '@scia/core';
import { describe, expect, it } from 'vitest';
import { aDownload } from '@/test/a-download.ts';
import { statusLine } from './status-line.ts';

const MIB = 1024 * 1024;

describe('statusLine', () => {
  it('says how far, how fast and how long for a running download', () => {
    expect(statusLine(aDownload())).toBe(
      '42% · 420\u00a0MB of 1,000\u00a0MB · 10.0\u00a0MB/s · 58\u00a0s left',
    );
  });

  it('says the limit of its own a running download is held under (#42)', () => {
    const limited = aDownload({ speedLimitBytesPerSecond: 10 * MIB });
    expect(statusLine(limited)).toMatch(/· 58\u00a0s left · limit 10\u00a0MB\/s$/);
    expect(statusLine({ ...limited, status: DownloadStatus.Paused })).not.toMatch(/limit/);
  });

  it('says Stalled in place of a number once nothing arrived for a whole window', () => {
    const line = statusLine(aDownload({ etaSeconds: null, stalled: true, bytesPerSecond: 0 }));
    expect(line).toMatch(/· Stalled$/);
    expect(line).not.toMatch(/left/);
  });

  it('leaves out what it does not know', () => {
    expect(
      statusLine(aDownload({ totalBytes: null, etaSeconds: null, downloadedBytes: 5 * MIB })),
    ).toBe('5.0\u00a0MB · 10.0\u00a0MB/s');
    expect(statusLine(aDownload({ totalBytes: null, downloadedBytes: 0 }))).toBe('Connecting…');
  });

  it('says what Scia is at while no byte comes, in place of a speed (#817)', () => {
    const nothingYet = {
      totalBytes: null,
      downloadedBytes: 0,
      etaSeconds: null,
      bytesPerSecond: 0,
    };
    expect(statusLine(aDownload({ ...nothingYet, work: DownloadWork.ReadingPage }))).toBe(
      'Reading the page…',
    );
    expect(
      statusLine(
        aDownload({
          totalBytes: 5 * MIB,
          downloadedBytes: 5 * MIB,
          etaSeconds: null,
          stalled: true,
          bytesPerSecond: 0,
          work: DownloadWork.MakingFile,
        }),
      ),
    ).toBe('100% · 5.0\u00a0MB of 5.0\u00a0MB · Putting the file together…');
  });

  it('says a link taken from the clipboard is ready, and nothing it does not know yet', () => {
    expect(
      statusLine(aDownload({ status: DownloadStatus.Ready, totalBytes: null, downloadedBytes: 0 })),
    ).toBe('Ready');
  });

  it('says which site a ready video is on, once its title stands in the place of its address (#701)', () => {
    const ready = {
      status: DownloadStatus.Ready,
      url: 'https://www.youtube.com/watch?v=a',
      totalBytes: null,
      downloadedBytes: 0,
    };

    expect(statusLine(aDownload({ ...ready, title: 'A video' }))).toBe('Ready · youtube.com');
    expect(statusLine(aDownload({ ...ready, title: null }))).toBe('Ready');
  });

  it('says a download waits its turn', () => {
    expect(statusLine(aDownload({ status: DownloadStatus.Queued }))).toBe('Queued');
    // One whose host or service does not answer says whom it waits for, and that nobody has to (#724).
    const waiting = { status: DownloadStatus.Queued, waiting: WaitCause.Host };
    const noAnswer = 'No answer from the server · Scia keeps trying';
    expect(statusLine(aDownload(waiting))).toBe(noAnswer);
    expect(statusLine(aDownload({ ...waiting, via: 'alldebrid' }))).toBe(noAnswer);
    expect(
      statusLine(aDownload({ ...waiting, waiting: WaitCause.Service, via: 'alldebrid' })),
    ).toBe('AllDebrid is not available · Scia keeps trying');
  });

  it('warns that a pause will cost the bytes when the host cannot resume', () => {
    expect(statusLine(aDownload({ status: DownloadStatus.Paused }))).toBe(
      'Paused · 42% · 420\u00a0MB of 1,000\u00a0MB',
    );
    // Added while everything is paused, it never started: nothing is known of it (#648).
    const added = { status: DownloadStatus.Paused, totalBytes: null, downloadedBytes: 0 };
    expect(statusLine(aDownload(added))).toBe('Paused');
    expect(statusLine(aDownload({ status: DownloadStatus.Paused, resumable: false }))).toBe(
      'Paused · 42% · 420\u00a0MB of 1,000\u00a0MB · will restart from the beginning',
    );
  });

  it('gives the size of a finished file', () => {
    expect(
      statusLine(aDownload({ status: DownloadStatus.Completed, downloadedBytes: 1000 * MIB })),
    ).toBe('1,000\u00a0MB · Completed');
  });

  it('says of a file its disk could not mark that Windows will not warn about it (#34)', () => {
    const unmarked = aDownload({
      status: DownloadStatus.Completed,
      downloadedBytes: 1000 * MIB,
      unmarked: true,
    });
    expect(statusLine(unmarked)).toBe(
      '1,000\u00a0MB · Completed · Windows will not warn about this file',
    );
  });

  it('says what went wrong, then what to do where something can be done', () => {
    const failed = (overrides: Partial<Download>) =>
      statusLine(aDownload({ status: DownloadStatus.Failed, ...overrides }));
    expect(failed({ failure: DownloadFailure.HttpStatus, failureStatus: 404 })).toBe(
      'The file is no longer at this address.',
    );
    expect(failed({ failure: DownloadFailure.HttpStatus, failureStatus: 410 })).toBe(
      'The file is no longer at this address.',
    );
    expect(failed({ failure: DownloadFailure.HttpStatus, failureStatus: 503 })).toBe(
      'The server that has this file is busy (503). Try again later.',
    );
    expect(failed({ failure: DownloadFailure.WebPage })).toBe(
      'This link opened a web page, not the file. Open the link in your browser to see why.',
    );
    expect(failed({ failure: DownloadFailure.Certificate })).toBe(
      'Scia could not verify the server’s security certificate. Check the date of your computer, or try again later.',
    );
    expect(failed({ failure: DownloadFailure.Network })).toBe('Connection interrupted. Try again.');
    expect(failed({ failure: DownloadFailure.Disk })).toContain('free space');
    // A code of a later Scia, read as none (#642).
    expect(failed({ failure: null })).toBe(
      'This did not work, and this version of Scia does not know why. Try again.',
    );
  });

  it('says last that a download goes through a service, while it runs, when paused and when it is there', () => {
    const through = (overrides: Partial<Download>) =>
      statusLine(aDownload({ via: 'alldebrid', ...overrides }));

    expect(through({})).toBe(
      '42% · 420\u00a0MB of 1,000\u00a0MB · 10.0\u00a0MB/s · 58\u00a0s left · via AllDebrid',
    );
    expect(through({ status: DownloadStatus.Paused })).toBe(
      'Paused · 42% · 420\u00a0MB of 1,000\u00a0MB · via AllDebrid',
    );
    expect(through({ status: DownloadStatus.Completed, downloadedBytes: 1000 * MIB })).toBe(
      '1,000\u00a0MB · Completed · via AllDebrid',
    );
  });

  it('says a link is being unlocked while its service is asked, and only then (#852)', () => {
    const nothingYet = { via: 'alldebrid', totalBytes: null, downloadedBytes: 0 } as const;
    expect(statusLine(aDownload({ ...nothingYet, work: DownloadWork.Unlocking }))).toBe(
      'Unlocking through AllDebrid…',
    );
    expect(statusLine(aDownload(nothingYet))).toBe('Connecting…');
    // Its link had expired partway: asked for again, the bytes kept.
    expect(
      statusLine(
        aDownload({
          via: 'alldebrid',
          totalBytes: 1000 * MIB,
          downloadedBytes: 420 * MIB,
          work: DownloadWork.Unlocking,
        }),
      ),
    ).toBe('42% · 420\u00a0MB of 1,000\u00a0MB · Unlocking through AllDebrid…');
  });

  it.each([
    [
      ServiceFailure.KeyRefused,
      'AllDebrid no longer accepts the key. In Settings, disconnect it and connect again, then try again.',
    ],
    [
      ServiceFailure.KeyBlocked,
      'AllDebrid is blocking the key from here. If AllDebrid emailed you about a new sign-in, confirm it; otherwise check your network, then try again.',
    ],
    [ServiceFailure.AccountBanned, 'AllDebrid says the account is banned.'],
    [
      ServiceFailure.NetworkRefused,
      'AllDebrid does not serve this network: it refuses servers and some VPNs. Try again from another network.',
    ],
    [
      ServiceFailure.Unavailable,
      'AllDebrid could not be asked about this link. Try again in a moment.',
    ],
    [UnlockFailure.NotPremium, 'AllDebrid unlocks this link for premium accounts only.'],
    [UnlockFailure.LinkDown, 'AllDebrid says the file is no longer on its host.'],
    [
      UnlockFailure.LinkPassword,
      'AllDebrid says the link asks for a password, which Scia cannot give yet.',
    ],
    [
      UnlockFailure.HostUnavailable,
      'AllDebrid cannot get this file from its host right now. Try again later.',
    ],
    [
      UnlockFailure.HostLimit,
      'AllDebrid says the account has reached its limit for this host. Try again later.',
    ],
    [UnlockFailure.LinkRefused, 'AllDebrid could not unlock this link.'],
    [
      UnlockFailure.NotReady,
      'AllDebrid was still preparing this link after 30\u00a0min. Try again later.',
    ],
    [
      UnlockFailure.NotConnected,
      'AllDebrid is no longer connected. Connect it in Settings, then try again.',
    ],
  ] as const)('says in words what the service said when it answered %s', (failure, text) => {
    expect(
      statusLine(aDownload({ status: DownloadStatus.Failed, failure, via: 'alldebrid' })),
    ).toBe(text);
  });

  it("says a file host's link needs a service, and which one to connect, when none is", () => {
    expect(
      statusLine(
        aDownload({
          status: DownloadStatus.Failed,
          failure: UnlockFailure.NeedsService,
          via: null,
        }),
      ),
    ).toBe(
      'This link is on a file host: Scia downloads links like this through AllDebrid. Connect AllDebrid in Settings, then try again.',
    );
  });

  it('says the link a service gave stopped working, and that trying again asks for another', () => {
    const failed = (overrides: Partial<Download>) =>
      statusLine(aDownload({ status: DownloadStatus.Failed, via: 'alldebrid', ...overrides }));

    expect(failed({ failure: DownloadFailure.HttpStatus, failureStatus: 404 })).toBe(
      'The link AllDebrid gave no longer works (404). Try again: AllDebrid gives a new one.',
    );
    // A web page where the file was: no status to name.
    expect(failed({ failure: DownloadFailure.HttpStatus, failureStatus: null })).toBe(
      'The link AllDebrid gave no longer works. Try again: AllDebrid gives a new one.',
    );
    // A line that dropped says nothing of the link.
    expect(failed({ failure: DownloadFailure.Network })).toBe('Connection interrupted. Try again.');
    expect(failed({ failure: DownloadFailure.Incomplete })).toBe(
      'The server closed the transfer before the end. Try again.',
    );
    // The disk is the disk, whoever gave the link.
    expect(failed({ failure: DownloadFailure.Disk })).toContain('free space');
  });

  it('says which video of a page it fetches, while it runs, when paused and when it is there', () => {
    const video = (overrides: Partial<Download>) =>
      statusLine(
        aDownload({
          url: 'https://www.youtube.com/watch?v=1',
          media: { ext: 'mp4', height: 1080 },
          ...overrides,
        }),
      );

    expect(video({})).toBe(
      '42% · 420\u00a0MB of 1,000\u00a0MB · 10.0\u00a0MB/s · 58\u00a0s left · MP4\u00a01080p · youtube.com',
    );
    expect(video({ status: DownloadStatus.Paused })).toBe(
      'Paused · 42% · 420\u00a0MB of 1,000\u00a0MB · MP4\u00a01080p · youtube.com',
    );
    expect(video({ status: DownloadStatus.Completed, downloadedBytes: 1000 * MIB })).toBe(
      '1,000\u00a0MB · Completed · MP4\u00a01080p · youtube.com',
    );
    expect(
      statusLine(
        aDownload({
          status: DownloadStatus.Completed,
          downloadedBytes: 1000 * MIB,
          media: { ext: 'webm', height: null },
        }),
      ),
    ).toBe('1,000\u00a0MB · Completed · WEBM · example.com');
    // The picture of a post (#451): its container, with no lines.
    expect(
      statusLine(
        aDownload({
          status: DownloadStatus.Completed,
          downloadedBytes: 107 * 1000,
          media: { ext: 'jpg', height: null },
        }),
      ),
    ).toMatch(/ · Completed · JPG · example\.com$/);
  });

  it('says how far a stream is by its pieces, its size so far and how long is left', () => {
    const stream = (overrides: Partial<Download>) =>
      statusLine(
        aDownload({
          totalBytes: null,
          downloadedBytes: 6 * MIB,
          etaSeconds: 5,
          media: { ext: 'mp4', height: 720 },
          timeline: {
            totalMs: 3000,
            segments: [
              { start: 0, end: 1000, downloaded: 1000 },
              { start: 1000, end: 2000, downloaded: 1000 },
              { start: 2000, end: 3000, downloaded: 0 },
            ],
          },
          ...overrides,
        }),
      );

    expect(stream({})).toBe(
      '66% · 6.0\u00a0MB · 10.0\u00a0MB/s · 5\u00a0s left · MP4\u00a0720p · example.com',
    );
    expect(stream({ status: DownloadStatus.Paused })).toBe(
      'Paused · 66% · 6.0\u00a0MB · MP4\u00a0720p · example.com',
    );
    // Once made, its size is the mp4’s, which the engine read from the file.
    expect(stream({ status: DownloadStatus.Completed, totalBytes: 5 * MIB })).toBe(
      '5.0\u00a0MB · Completed · MP4\u00a0720p · example.com',
    );
  });

  // 200: the whole file, or a web page, where a part of the file was asked for.
  it.each([
    [200, 'The server that has this file did not answer properly (200). Try again.'],
    ...[204, 408, 425, 429, 500, 503].map(
      (status) =>
        [
          status,
          `The server that has this file is busy (${String(status)}). Try again later.`,
        ] as const,
    ),
  ] as const)(
    'does not say that a link stopped working for a server that answered %s',
    (failureStatus, text) => {
      const failed = {
        status: DownloadStatus.Failed,
        failure: DownloadFailure.HttpStatus,
        failureStatus,
      };

      expect(statusLine(aDownload({ ...failed, via: 'alldebrid' }))).toBe(text);
      expect(statusLine(aDownload({ ...failed, media: { ext: 'mp4', height: 1080 } }))).toBe(text);
      expect(statusLine(aDownload(failed))).toBe(text);
    },
  );

  it('says the link the site gave for a video stopped working, and that trying again reads the page for a new one', () => {
    const failed = (overrides: Partial<Download>) =>
      statusLine(
        aDownload({
          status: DownloadStatus.Failed,
          media: { ext: 'mp4', height: 1080 },
          ...overrides,
        }),
      );
    const again = 'Try again: Scia reads the page for a new one.';

    expect(failed({ failure: DownloadFailure.HttpStatus, failureStatus: 403 })).toBe(
      `The link the site gave for this file no longer works (403). ${again}`,
    );
    expect(failed({ failure: DownloadFailure.HttpStatus, failureStatus: 404 })).toBe(
      `The link the site gave for this file no longer works (404). ${again}`,
    );
    expect(failed({ failure: DownloadFailure.Network })).toBe('Connection interrupted. Try again.');
    expect(failed({ failure: DownloadFailure.Incomplete })).toBe(
      'The server closed the transfer before the end. Try again.',
    );
    // The disk is the disk, whoever gave the link.
    expect(failed({ failure: DownloadFailure.Disk })).toContain('free space');
  });

  it.each([
    [
      PageFailure.Drm,
      'The video on this page is protected. Scia does not download protected videos.',
    ],
    [PageFailure.SiteBusy, 'The site did not answer properly. Try again later.'],
    [PageFailure.Live, 'This video is a live stream. Scia does not record live streams yet.'],
    [
      PageFailure.VideoUnavailable,
      'The site does not show this to Scia. It may be private, removed, or not available in your country.',
    ],
    [PageFailure.FormatUnsupported, 'The site offers this in a form Scia cannot download yet.'],
    [
      PageFailure.Playlist,
      'This page holds several items, not one. Scia cannot download them from this link yet.',
    ],
    [PageFailure.Unreadable, 'Scia could not read what is on this page.'],
    [PageFailure.Robot, 'The site took Scia for a robot. If you use a VPN, turn it off and retry.'],
    [
      PageFailure.SignIn,
      'The site shows this only to people signed in to it. Scia does not sign in.',
    ],
    [
      PageFailure.SessionRefused,
      'Scia could not see this with your account. If you see it in your browser, download it again from there with Scia’s extension.',
    ],
    [
      PageFailure.NotJoined,
      'Scia could not join the picture and sound of this video, and found no other version it can download.',
    ],
  ] as const)('says why the video of a page was not downloaded when it was %s', (failure, text) => {
    expect(statusLine(aDownload({ status: DownloadStatus.Failed, failure }))).toBe(text);
  });

  it.each([
    [AlbumFailure.Gone, 'The site no longer has this, or the link is wrong.'],
    [AlbumFailure.Refused, 'The site refuses to show this to Scia.'],
    [
      AlbumFailure.Unrecognised,
      'Scia could not read this page of the site. A later version of Scia may read it.',
    ],
    [AlbumFailure.Empty, 'This album has no files.'],
  ] as const)(
    'says why an album, or a file of one, gave no file when it was %s',
    (failure, text) => {
      expect(statusLine(aDownload({ status: DownloadStatus.Failed, failure }))).toBe(text);
    },
  );

  it('doubts no link on a file of a group, whose link Scia made', () => {
    const gone = { status: DownloadStatus.Failed, failure: AlbumFailure.Gone };

    expect(statusLine(aDownload({ ...gone, group: 'g1' }))).toBe(
      'The site no longer has this file.',
    );
  });

  // The address the site gave at this run, not the link the person pasted: Retry asks the site
  // for a new one (docs/adr/0024).
  it.each([
    [
      403,
      'The link the site gave for this file no longer works (403). Try again: Scia asks the site for a new one.',
    ],
    [
      404,
      'The link the site gave for this file no longer works (404). Try again: Scia asks the site for a new one.',
    ],
    // A web page where the file was: no status to name.
    [
      null,
      'The link the site gave for this file no longer works. Try again: Scia asks the site for a new one.',
    ],
  ] as const)(
    'says that the link a site gave for a file stopped working (%s), and that Retry asks for a new one',
    (failureStatus, text) => {
      expect(
        statusLine(
          aDownload({
            status: DownloadStatus.Failed,
            failure: AlbumFailure.LinkFailed,
            failureStatus,
          }),
        ),
      ).toBe(text);
    },
  );

  it('names no service for a link that was never known to be one', () => {
    expect(
      statusLine(aDownload({ status: DownloadStatus.Failed, failure: ServiceFailure.Unavailable })),
    ).toBe('The connected service could not be asked about this link. Try again in a moment.');
    expect(
      statusLine(aDownload({ status: DownloadStatus.Failed, failure: ServiceFailure.KeyBlocked })),
    ).toBe(
      'The connected service is blocking the key from here. If the connected service emailed you about a new sign-in, confirm it; otherwise check your network, then try again.',
    );
  });
});
