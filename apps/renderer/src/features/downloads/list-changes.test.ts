import type { Bundle, Download, Magnet } from '@scia/contracts';
import { DownloadStatus } from '@scia/core';
import { describe, expect, it } from 'vitest';
import {
  changesBetween,
  type Lists,
  listSentence,
  mergeChanges,
  NO_CHANGES,
} from './list-changes.ts';
import { aDownload } from '@/test/a-download.ts';

const file = (id: string, overrides: Partial<Download> = {}): Download =>
  aDownload({ id, fileName: `${id}.mkv`, ...overrides });
const magnet = (id: string, overrides: Partial<Magnet> = {}): Magnet => ({
  id,
  name: `Magnet ${id}`,
  status: 'fetching',
  totalBytes: null,
  downloadedBytes: 0,
  bytesPerSecond: 0,
  failure: null,
  createdAt: '2026-11-21T12:00:00.000Z',
  ...overrides,
});
const link = (id: string, overrides: Partial<Bundle> = {}): Bundle => ({
  id,
  name: `Link ${id}`,
  status: 'opening',
  failure: null,
  files: [],
  unavailable: 0,
  leftOut: 0,
  createdAt: '2026-11-23T12:00:00.000Z',
  ...overrides,
});
const lists = (overrides: Partial<Lists> = {}): Lists => ({
  downloads: [],
  magnets: [],
  bundles: [],
  groups: [],
  ...overrides,
});
const NONE = new Set<string>();
const said = (before: Lists, after: Lists, removed: ReadonlySet<string> = NONE) =>
  listSentence(changesBetween(before, after, removed));

describe('what the list says of its changes (#336)', () => {
  describe('a failure', () => {
    it('names a download that fails, and counts several', () => {
      const before = lists({ downloads: [file('a'), file('b')] });

      expect(
        said(
          before,
          lists({ downloads: [file('a', { status: DownloadStatus.Failed }), file('b')] }),
        ),
      ).toBe('Download failed: a.mkv.');
      expect(
        said(
          before,
          lists({
            downloads: [
              file('a', { status: DownloadStatus.Failed }),
              file('b', { status: DownloadStatus.Failed }),
            ],
          }),
        ),
      ).toBe('2 downloads failed.');
    });

    it('names a magnet and a link that fail, and counts several', () => {
      const before = lists({
        magnets: [magnet('m'), magnet('n')],
        bundles: [link('l'), link('k')],
      });

      expect(
        said(
          before,
          lists({
            magnets: [magnet('m', { status: 'failed' }), magnet('n')],
            bundles: before.bundles,
          }),
        ),
      ).toBe('Magnet failed: Magnet m.');
      expect(
        said(
          before,
          lists({
            magnets: before.magnets,
            bundles: [link('l', { status: 'failed' }), link('k', { status: 'failed' })],
          }),
        ),
      ).toBe('2 links failed.');
    });

    it('counts a file of a group that fails as a download', () => {
      const before = lists({
        downloads: [file('a', { group: 'g' }), file('b', { group: 'g' })],
        groups: [{ id: 'g', name: 'Holiday' }],
      });

      expect(
        said(
          before,
          lists({
            downloads: [
              file('a', { group: 'g', status: DownloadStatus.Failed }),
              file('b', { group: 'g' }),
            ],
            groups: before.groups,
          }),
        ),
      ).toBe('Download failed: a.mkv.');
    });

    it('says nothing of a failure already told', () => {
      const failed = lists({ downloads: [file('a', { status: DownloadStatus.Failed })] });

      expect(said(failed, failed)).toBeNull();
    });
  });

  describe('a completion', () => {
    it('names a download that completes, and counts several', () => {
      const before = lists({ downloads: [file('a'), file('b')] });

      expect(
        said(
          before,
          lists({ downloads: [file('a', { status: DownloadStatus.Completed }), file('b')] }),
        ),
      ).toBe('Completed: a.mkv.');
      expect(
        said(
          before,
          lists({
            downloads: [
              file('a', { status: DownloadStatus.Completed }),
              file('b', { status: DownloadStatus.Completed }),
            ],
          }),
        ),
      ).toBe('2 downloads completed.');
    });

    it('says a group once, by its folder, when its last file completes', () => {
      const group = { id: 'g', name: 'Holiday' };
      const before = lists({
        downloads: [
          file('a', { group: 'g', status: DownloadStatus.Completed }),
          file('b', { group: 'g' }),
        ],
        groups: [group],
      });
      const halfway = lists({
        downloads: [file('a', { group: 'g' }), file('b', { group: 'g' })],
        groups: [group],
      });

      expect(said(halfway, before)).toBeNull();
      expect(
        said(
          before,
          lists({
            downloads: [
              file('a', { group: 'g', status: DownloadStatus.Completed }),
              file('b', { group: 'g', status: DownloadStatus.Completed }),
            ],
            groups: [group],
          }),
        ),
      ).toBe('Completed: Holiday.');
    });

    it('takes a row that arrives completed for one added, not one completed', () => {
      expect(
        said(lists(), lists({ downloads: [file('a', { status: DownloadStatus.Completed })] })),
      ).toBe('Added 1 link.');
    });
  });

  describe('rows added', () => {
    it('counts the downloads, magnets and links that arrive, by any road', () => {
      expect(
        said(
          lists({ downloads: [file('a')] }),
          lists({
            downloads: [file('a'), file('b')],
            magnets: [magnet('m')],
            bundles: [link('l')],
          }),
        ),
      ).toBe('Added 3 links.');
    });

    it('does not count the files of a group that arrive', () => {
      expect(
        said(
          lists(),
          lists({
            downloads: [file('a', { group: 'g' }), file('b', { group: 'g' })],
            groups: [{ id: 'g', name: 'Holiday' }],
          }),
        ),
      ).toBeNull();
    });

    it('counts a row that arrives failed as added and failed', () => {
      expect(
        said(lists(), lists({ downloads: [file('a', { status: DownloadStatus.Failed })] })),
      ).toBe('Download failed: a.mkv. Added 1 link.');
    });
  });

  describe('a link that opens into several files', () => {
    it('says how many files it lists, and counts several links', () => {
      const files = [
        { name: 'one.mkv', size: 1 },
        { name: 'two.mkv', size: 1 },
      ];
      const before = lists({ bundles: [link('l'), link('k')] });

      expect(
        said(before, lists({ bundles: [link('l', { status: 'choosing', files }), link('k')] })),
      ).toBe('2 files to choose from: Link l.');
      expect(
        said(
          before,
          lists({
            bundles: [
              link('l', { status: 'choosing', files }),
              link('k', { status: 'choosing', files }),
            ],
          }),
        ),
      ).toBe('2 links have files to choose from.');
    });

    it('does not count as added the download a link opened into', () => {
      expect(said(lists({ bundles: [link('l')] }), lists({ downloads: [file('a')] }))).toBeNull();
    });
  });

  describe('a magnet whose files are downloads', () => {
    it('says it ready, and does not count its files as added', () => {
      expect(said(lists({ magnets: [magnet('m')] }), lists({ downloads: [file('a')] }))).toBe(
        'Magnet ready: Magnet m. Its files are in the list.',
      );
      expect(
        said(
          lists({ magnets: [magnet('m'), magnet('n')] }),
          lists({
            downloads: [file('a'), file('b', { group: 'g' }), file('c', { group: 'g' })],
            groups: [{ id: 'g', name: 'Magnet n' }],
          }),
        ),
      ).toBe('2 magnets ready. Their files are in the list.');
    });

    it('says nothing of a magnet the person removed, nor of one that leaves with no file arriving', () => {
      expect(said(lists({ magnets: [magnet('m')] }), lists(), new Set(['m']))).toBeNull();
      expect(said(lists({ magnets: [magnet('m')] }), lists())).toBeNull();
    });
  });

  describe('what is not said', () => {
    it('says nothing of a pause, a resume, a start, progress or a removal', () => {
      const running = lists({
        downloads: [file('a'), file('b', { status: DownloadStatus.Queued })],
      });

      expect(
        said(
          running,
          lists({
            downloads: [
              file('a', { status: DownloadStatus.Paused }),
              file('b', { status: DownloadStatus.Downloading, downloadedBytes: 1 }),
            ],
          }),
        ),
      ).toBeNull();
      expect(
        said(running, lists({ downloads: [file('b', { status: DownloadStatus.Queued })] })),
      ).toBeNull();
      expect(said(lists({ bundles: [link('l')] }), lists(), new Set(['l']))).toBeNull();
    });
  });

  it('says each kind once, in order: failures, added, to choose, magnets ready, completions', () => {
    const files = [{ name: 'one.mkv', size: 1 }];
    const before = lists({
      downloads: [file('a'), file('b')],
      magnets: [magnet('m'), magnet('n')],
      bundles: [link('l')],
    });
    const after = lists({
      downloads: [
        file('a', { status: DownloadStatus.Completed }),
        file('b', { status: DownloadStatus.Failed }),
      ],
      magnets: [magnet('m', { status: 'failed' }), magnet('n'), magnet('o')],
      bundles: [link('l', { status: 'choosing', files })],
    });

    expect(said(before, after)).toBe(
      'Download failed: b.mkv. Magnet failed: Magnet m. Added 1 link. 1 file to choose from: Link l. Completed: a.mkv.',
    );
  });

  it('merges the changes of a batch, and says nothing of none', () => {
    const before = lists({ downloads: [file('a'), file('b')] });
    const first = changesBetween(
      before,
      lists({ downloads: [file('a', { status: DownloadStatus.Failed }), file('b')] }),
      NONE,
    );
    const second = changesBetween(
      before,
      lists({ downloads: [file('a'), file('b', { status: DownloadStatus.Failed })] }),
      NONE,
    );

    expect(listSentence(mergeChanges(first, second))).toBe('2 downloads failed.');
    expect(listSentence(NO_CHANGES)).toBeNull();
  });
});
