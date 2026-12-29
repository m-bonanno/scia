import { DownloadStatus } from '@scia/core';
import { describe, expect, it } from 'vitest';
import { countByFilter, Filter, matchesEntry } from './filters.ts';
import { entriesOf, type ListEntry } from './list-entries.ts';
import { aDownload } from '@/test/a-download.ts';

describe('the filters of the list', () => {
  it('count a paused or failed download as still in progress', () => {
    const plain = (status: DownloadStatus): ListEntry => ({
      kind: 'download',
      download: aDownload({ status }),
    });
    expect(matchesEntry(Filter.Active, plain(DownloadStatus.Paused))).toBe(true);
    expect(matchesEntry(Filter.Active, plain(DownloadStatus.Failed))).toBe(true);
    expect(matchesEntry(Filter.Active, plain(DownloadStatus.Completed))).toBe(false);
    expect(matchesEntry(Filter.Completed, plain(DownloadStatus.Completed))).toBe(true);
    expect(matchesEntry(Filter.All, plain(DownloadStatus.Queued))).toBe(true);
  });

  it('show a ready row, which waits for its Start, in "All" alone (#134)', () => {
    const ready = aDownload({ id: 'r', status: DownloadStatus.Ready });
    const entry: ListEntry = { kind: 'download', download: ready };
    expect(matchesEntry(Filter.All, entry)).toBe(true);
    expect(matchesEntry(Filter.Active, entry)).toBe(false);
    expect(matchesEntry(Filter.Completed, entry)).toBe(false);
    expect(countByFilter(entriesOf([ready, aDownload({ id: 'a' })], []), 1)).toEqual({
      all: 3,
      active: 2,
      completed: 0,
    });
  });

  it('count what each tab will show', () => {
    const downloads = [
      aDownload({ id: 'a' }),
      aDownload({ id: 'b', status: DownloadStatus.Completed }),
      aDownload({ id: 'c', status: DownloadStatus.Failed }),
    ];
    expect(countByFilter(entriesOf(downloads, []))).toEqual({ all: 3, active: 2, completed: 1 });
  });

  it('count a magnet the service is fetching in "All" and in "In progress", never among the completed', () => {
    const completed = aDownload({ status: DownloadStatus.Completed });
    expect(countByFilter(entriesOf([completed], []), 2)).toEqual({
      all: 3,
      active: 2,
      completed: 1,
    });
  });

  describe('with a group of files (#214)', () => {
    const course = { id: 'g1', name: 'Course' };
    const file = (id: string, status: DownloadStatus) => aDownload({ id, group: 'g1', status });
    const group = (...files: ReturnType<typeof file>[]): ListEntry => ({
      kind: 'group',
      group: course,
      files,
      shown: files,
    });

    it('show a group with a file not completed in "All" and "In progress", not "Completed"', () => {
      const entry = group(file('f1', DownloadStatus.Completed), file('f2', DownloadStatus.Failed));
      expect(matchesEntry(Filter.All, entry)).toBe(true);
      expect(matchesEntry(Filter.Active, entry)).toBe(true);
      expect(matchesEntry(Filter.Completed, entry)).toBe(false);
    });

    it('show a group whose every file is completed in "Completed" only', () => {
      const entry = group(
        file('f1', DownloadStatus.Completed),
        file('f2', DownloadStatus.Completed),
      );
      expect(matchesEntry(Filter.Completed, entry)).toBe(true);
      expect(matchesEntry(Filter.Active, entry)).toBe(false);
    });

    it('count a group once, beside plain rows and a waiting magnet', () => {
      const entries = entriesOf(
        [
          file('f1', DownloadStatus.Downloading),
          aDownload({ id: 'a', status: DownloadStatus.Completed }),
          file('f2', DownloadStatus.Completed),
          aDownload({ id: 'b', status: DownloadStatus.Paused }),
          file('f3', DownloadStatus.Queued),
        ],
        [course],
      );
      expect(countByFilter(entries, 1)).toEqual({ all: 4, active: 3, completed: 1 });
    });

    it('count a completed group once among the completed', () => {
      const entries = entriesOf(
        [file('f1', DownloadStatus.Completed), file('f2', DownloadStatus.Completed)],
        [course],
      );
      expect(countByFilter(entries)).toEqual({ all: 1, active: 0, completed: 1 });
    });
  });
});
