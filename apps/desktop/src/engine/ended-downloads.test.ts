import type { Download, Group } from '@scia/contracts';
import { DownloadStatus } from '@scia/core';
import { describe, expect, it } from 'vitest';
import { EndedDownloads, Ending } from './ended-downloads.ts';

function aDownload(id: string, status: DownloadStatus, fileName = `${id}.bin`): Download {
  return {
    id,
    url: 'https://example.com/file.bin',
    fileName,
    title: null,
    directory: 'downloads',
    kind: 'other',
    status,
    totalBytes: 10,
    downloadedBytes: 5,
    bytesPerSecond: 0,
    smoothedBytesPerSecond: 0,
    etaSeconds: null,
    stalled: false,
    resumable: true,
    segments: [],
    failure: null,
    failureStatus: null,
    failures: 0,
    waiting: null,
    work: null,
    via: null,
    media: null,
    timeline: null,
    group: null,
    accountMagnet: null,
    createdAt: '2026-11-20T10:00:00.000Z',
    completedAt: null,
    folder: false,
    unmarked: false,
    speedLimitBytesPerSecond: null,
  };
}

describe('EndedDownloads', () => {
  it('says nothing of what had already ended when it first looked', () => {
    const ended = new EndedDownloads();

    expect(
      ended.seen(
        [
          aDownload('a', DownloadStatus.Completed),
          aDownload('b', DownloadStatus.Failed),
          aDownload('c', DownloadStatus.Downloading),
        ],
        [],
      ),
    ).toEqual([]);
  });

  it('names a download when it completes, and when it fails, once', () => {
    const ended = new EndedDownloads();
    ended.seen(
      [
        aDownload('a', DownloadStatus.Downloading, 'Film.mkv'),
        aDownload('b', DownloadStatus.Downloading, 'setup.exe'),
      ],
      [],
    );

    const next = [
      aDownload('a', DownloadStatus.Completed, 'Film.mkv'),
      aDownload('b', DownloadStatus.Failed, 'setup.exe'),
    ];
    expect(ended.seen(next, [])).toEqual([
      { id: 'a', fileName: 'Film.mkv', ending: Ending.Completed, files: null },
      { id: 'b', fileName: 'setup.exe', ending: Ending.Failed, files: null },
    ]);
    expect(ended.seen(next, [])).toEqual([]);
  });

  it('does not take a pause, a wait in the queue or a removal for an end', () => {
    const ended = new EndedDownloads();
    ended.seen(
      [
        aDownload('a', DownloadStatus.Downloading),
        aDownload('b', DownloadStatus.Downloading),
        aDownload('c', DownloadStatus.Downloading),
      ],
      [],
    );

    expect(
      ended.seen(
        [aDownload('a', DownloadStatus.Paused), aDownload('b', DownloadStatus.Queued)],
        [],
      ),
    ).toEqual([]);
  });

  it('names a download that was added and ended between two looks', () => {
    const ended = new EndedDownloads();
    ended.seen([], []);

    expect(ended.seen([aDownload('a', DownloadStatus.Completed, 'cover.jpg')], [])).toEqual([
      { id: 'a', fileName: 'cover.jpg', ending: Ending.Completed, files: null },
    ]);
  });

  it('names again a download that failed and ended again, when a list in between showed it running', () => {
    const ended = new EndedDownloads();
    ended.seen([aDownload('a', DownloadStatus.Failed)], []);
    ended.seen([aDownload('a', DownloadStatus.Downloading)], []);

    expect(ended.seen([aDownload('a', DownloadStatus.Completed)], [])).toEqual([
      { id: 'a', fileName: 'a.bin', ending: Ending.Completed, files: null },
    ]);
  });

  it('tells a second failure from the first when no list in between showed anything else (#55)', () => {
    const ended = new EndedDownloads();
    const failed = (failures: number) => ({ ...aDownload('a', DownloadStatus.Failed), failures });
    ended.seen([aDownload('a', DownloadStatus.Downloading)], []);
    ended.seen([failed(1)], []);

    // Tried again and failed again within the quarter of a second between two lists.
    expect(ended.seen([failed(2)], [])).toHaveLength(1);
    expect(ended.seen([failed(2)], [])).toEqual([]);
    // The engine started again, and counts from nothing.
    expect(ended.seen([failed(0)], [])).toEqual([]);
  });

  it('names a download as its row does: a video’s page by its title while its file is not named (#285)', () => {
    const ended = new EndedDownloads();
    ended.seen([{ ...aDownload('a', DownloadStatus.Downloading, 'watch'), title: 'A trip' }], []);

    expect(
      ended.seen([{ ...aDownload('a', DownloadStatus.Failed, 'watch'), title: 'A trip' }], []),
    ).toEqual([{ id: 'a', fileName: 'A trip', ending: Ending.Failed, files: null }]);
  });
});

describe('EndedDownloads, of a group of files (#214)', () => {
  const course: Group = { id: 'g', name: 'Python course' };
  const inCourse = (id: string, status: DownloadStatus): Download => ({
    ...aDownload(id, status),
    group: course.id,
  });

  it('says a group once, when its last file ends, and none of its files one by one', () => {
    const ended = new EndedDownloads();
    ended.seen(
      [inCourse('a', DownloadStatus.Downloading), inCourse('b', DownloadStatus.Downloading)],
      [course],
    );

    expect(
      ended.seen(
        [inCourse('a', DownloadStatus.Completed), inCourse('b', DownloadStatus.Downloading)],
        [course],
      ),
    ).toEqual([]);
    const done = [inCourse('a', DownloadStatus.Completed), inCourse('b', DownloadStatus.Completed)];
    expect(ended.seen(done, [course])).toEqual([
      {
        id: 'g',
        fileName: 'Python course',
        ending: Ending.Completed,
        files: { count: 2, failed: 0 },
      },
    ]);
    expect(ended.seen(done, [course])).toEqual([]);
  });

  it('says a group with a failed file as failed, counting what failed', () => {
    const ended = new EndedDownloads();
    ended.seen(
      [inCourse('a', DownloadStatus.Downloading), inCourse('b', DownloadStatus.Downloading)],
      [course],
    );

    expect(
      ended.seen(
        [inCourse('a', DownloadStatus.Completed), inCourse('b', DownloadStatus.Failed)],
        [course],
      ),
    ).toEqual([
      { id: 'g', fileName: 'Python course', ending: Ending.Failed, files: { count: 2, failed: 1 } },
    ]);
  });

  it('says nothing of a group whose files had all ended when it first looked', () => {
    const ended = new EndedDownloads();
    const done = [inCourse('a', DownloadStatus.Completed), inCourse('b', DownloadStatus.Failed)];
    ended.seen(done, [course]);

    expect(ended.seen(done, [course])).toEqual([]);
  });

  it('says nothing when the file still running is removed and the rest had ended', () => {
    const ended = new EndedDownloads();
    ended.seen(
      [inCourse('a', DownloadStatus.Completed), inCourse('b', DownloadStatus.Downloading)],
      [course],
    );

    expect(ended.seen([inCourse('a', DownloadStatus.Completed)], [course])).toEqual([]);
  });

  it('holds a group while a file of it is paused', () => {
    const ended = new EndedDownloads();
    ended.seen(
      [inCourse('a', DownloadStatus.Downloading), inCourse('b', DownloadStatus.Downloading)],
      [course],
    );

    expect(
      ended.seen(
        [inCourse('a', DownloadStatus.Completed), inCourse('b', DownloadStatus.Paused)],
        [course],
      ),
    ).toEqual([]);
  });

  it('says by itself a file whose group the engine does not list', () => {
    const ended = new EndedDownloads();
    ended.seen([inCourse('a', DownloadStatus.Downloading)], []);

    expect(ended.seen([inCourse('a', DownloadStatus.Completed)], [])).toEqual([
      { id: 'a', fileName: 'a.bin', ending: Ending.Completed, files: null },
    ]);
  });

  it('says a plain download beside a group as it did', () => {
    const ended = new EndedDownloads();
    ended.seen(
      [aDownload('p', DownloadStatus.Downloading), inCourse('a', DownloadStatus.Downloading)],
      [course],
    );

    expect(
      ended.seen(
        [aDownload('p', DownloadStatus.Completed), inCourse('a', DownloadStatus.Downloading)],
        [course],
      ),
    ).toEqual([{ id: 'p', fileName: 'p.bin', ending: Ending.Completed, files: null }]);
  });
});
