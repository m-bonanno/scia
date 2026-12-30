import { DownloadStatus, FileKind } from '@scia/core';
import { describe, expect, it } from 'vitest';
import { aDownload } from '@/test/a-download.ts';
import { shownName } from './shown-name.ts';

describe('shownName', () => {
  it('names a ready link that names no file by its address, which is all that is known before its Start', () => {
    expect(
      shownName(
        aDownload({
          status: DownloadStatus.Ready,
          url: 'https://www.youtube.com/watch?v=aqz-KE-bpKQ',
          fileName: 'watch',
          kind: FileKind.Other,
        }),
      ),
    ).toBe('youtube.com/watch?v=aqz-KE-bpKQ');
    // What the address says it is names nothing (#885).
    expect(
      shownName(
        aDownload({
          status: DownloadStatus.Ready,
          url: 'https://www.youtube.com/watch?v=aqz-KE-bpKQ',
          fileName: 'watch',
          kind: FileKind.Video,
        }),
      ),
    ).toBe('youtube.com/watch?v=aqz-KE-bpKQ');

    expect(
      shownName(
        aDownload({
          status: DownloadStatus.Ready,
          url: 'https://example.com/files/archive.zip',
          fileName: 'archive.zip',
          kind: FileKind.Archive,
        }),
      ),
    ).toBe('archive.zip');

    // Once started, the row names what the host or the site calls the file.
    expect(
      shownName(aDownload({ url: 'https://www.youtube.com/watch?v=x', fileName: 'watch' })),
    ).toBe('watch');
  });

  it('names a video’s page by the title its site gives until the file is named (#285)', () => {
    const page = {
      url: 'https://www.youtube.com/watch?v=aqz-KE-bpKQ',
      fileName: 'watch',
      kind: FileKind.Other,
      title: 'A trip',
    };

    expect(shownName(aDownload({ ...page, status: DownloadStatus.Ready, totalBytes: null }))).toBe(
      'A trip',
    );
    // Started, while the site is read and before the file is named: still the title.
    expect(
      shownName(aDownload({ ...page, status: DownloadStatus.Downloading, totalBytes: null })),
    ).toBe('A trip');
    // Named, the engine says no title: the file's name says it.
    expect(
      shownName(aDownload({ ...page, fileName: 'A trip.mp4', kind: FileKind.Video, title: null })),
    ).toBe('A trip.mp4');
  });
});
