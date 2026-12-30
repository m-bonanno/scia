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
  accountMagnet: null,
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
      expect(
        said(
          before,
          lists({ magnets: before.magnets, bundles: [link('l', { status: 'failed' }), link('k')] }),
        ),
      ).toBe('Link failed: Link l.');
      expect(
        said(
          before,
          lists({
            magnets: [magnet('m', { status: 'failed' }), magnet('n', { status: 'failed' })],
            bundles: before.bundles,
          }),
        ),
      ).toBe('2 magnets failed.');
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

    it('counts the files that arrive together from a page (#940), and not those of a magnet', () => {
      const group = { id: 'g', name: 'Holiday' };
      const arriving = (accountMagnet: number | null) =>
        lists({
          downloads: ['a', 'b'].map((id) => file(id, { group: 'g', accountMagnet })),
          groups: [group],
        });

      expect(said(lists(), arriving(null))).toBe('Added 2 links.');
      expect(said(lists(), arriving(1))).toBeNull();
    });

    it('says a row that arrives failed as failed only, not also as added', () => {
      expect(
        said(lists(), lists({ downloads: [file('a', { status: DownloadStatus.Failed })] })),
      ).toBe('Download failed: a.mkv.');
      expect(
        said(
          lists(),
          lists({
            downloads: [file('b')],
            magnets: [magnet('m', { status: 'failed' })],
            bundles: [link('l', { status: 'failed' })],
          }),
        ),
      ).toBe('Magnet failed: Magnet m. Link failed: Link l. Added 1 link.');
    });
  });

  describe('as something of the person leaves', () => {
    it('counts what arrives as the downloads the person removed leave', () => {
      const before = lists({ downloads: [file('a'), file('b')], bundles: [link('l')] });
      const after = lists({ downloads: [file('c')], bundles: [link('l'), link('k')] });

      expect(said(before, after, new Set(['a', 'b']))).toBe('Added 2 links.');
    });

    it('counts nothing as one of them left by itself, the engine putting a row in its place', () => {
      const before = lists({ downloads: [file('a'), file('album')] });

      expect(said(before, lists({ downloads: [file('x')] }), new Set(['a']))).toBeNull();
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

    it('says nothing of a group whose last unfinished file the person removed', () => {
      const group = { id: 'g', name: 'Holiday' };
      const done = file('a', { group: 'g', status: DownloadStatus.Completed });

      for (const status of [DownloadStatus.Failed, DownloadStatus.Paused, DownloadStatus.Queued]) {
        expect(
          said(
            lists({ downloads: [done, file('b', { group: 'g', status })], groups: [group] }),
            lists({ downloads: [done], groups: [group] }),
          ),
        ).toBeNull();
      }
    });

    it('does not count as added the link a ready download opened into at its Start', () => {
      expect(
        said(
          lists({ downloads: [file('r', { status: DownloadStatus.Ready })] }),
          lists({ bundles: [link('l')] }),
        ),
      ).toBeNull();
    });

    it('does not count as added the one file an album or a post opened into', () => {
      expect(
        said(lists({ downloads: [file('album')] }), lists({ downloads: [file('x')] })),
      ).toBeNull();
    });

    it('does not count as added the download a link opened into', () => {
      expect(said(lists({ bundles: [link('l')] }), lists({ downloads: [file('a')] }))).toBeNull();
    });
  });

  describe('a magnet whose files are downloads', () => {
    it('says it ready, and does not count its files as added', () => {
      expect(
        said(
          lists({ magnets: [magnet('m', { accountMagnet: 1 })] }),
          lists({ downloads: [file('a', { accountMagnet: 1 })] }),
        ),
      ).toBe('Magnet ready: Magnet m. Its files are in the list.');
      expect(
        said(
          lists({
            magnets: [magnet('m', { accountMagnet: 1 }), magnet('n', { accountMagnet: 2 })],
          }),
          lists({
            downloads: [
              file('a', { accountMagnet: 1 }),
              file('b', { group: 'g', accountMagnet: 2 }),
              file('c', { group: 'g', accountMagnet: 2 }),
            ],
            groups: [{ id: 'g', name: 'Magnet n' }],
          }),
        ),
      ).toBe('2 magnets ready. Their files are in the list.');
    });

    it('says ready one the service had at once, never seen with the id of the service', () => {
      expect(
        said(
          lists({ magnets: [magnet('m')] }),
          lists({ downloads: [file('a', { accountMagnet: 1 })] }),
        ),
      ).toBe('Magnet ready: Magnet m. Its files are in the list.');
    });

    it('says ready one that had failed, tried again and ready before the list showed it', () => {
      expect(
        said(
          lists({ magnets: [magnet('m', { accountMagnet: 1, status: 'failed' })] }),
          lists({ downloads: [file('a', { accountMagnet: 1 })] }),
        ),
      ).toBe('Magnet ready: Magnet m. Its files are in the list.');
    });

    it('does not say ready one dropped as the same as another, whose files arrived', () => {
      expect(
        said(
          lists({ magnets: [magnet('m'), magnet('n', { accountMagnet: 1 })] }),
          lists({ downloads: [file('a', { accountMagnet: 1 })] }),
        ),
      ).toBe('Magnet ready: Magnet n. Its files are in the list.');
    });

    it('says nothing of one the person removed as its files arrive', () => {
      expect(
        said(
          lists({ magnets: [magnet('m', { accountMagnet: 1 })] }),
          lists({ downloads: [file('a', { accountMagnet: 1 })] }),
          new Set(['m']),
        ),
      ).toBeNull();
    });

    it('counts as added the file of a magnet the list never showed', () => {
      expect(said(lists(), lists({ downloads: [file('a', { accountMagnet: 1 })] }))).toBe(
        'Added 1 link.',
      );
    });

    it('says a link added as a magnet gets ready, each for what it is', () => {
      expect(
        said(
          lists({ magnets: [magnet('m', { accountMagnet: 1 })] }),
          lists({ downloads: [file('a', { accountMagnet: 1 }), file('b')] }),
        ),
      ).toBe('Added 1 link. Magnet ready: Magnet m. Its files are in the list.');
    });

    it.each([null, 1])('does not say ready one that left as a link was added (%s)', (id) => {
      expect(
        said(
          lists({ magnets: [magnet('m', { accountMagnet: id })] }),
          lists({ downloads: [file('b')] }),
        ),
      ).toBe('Added 1 link.');
    });

    it('does not say ready one that left as the files of another arrived', () => {
      expect(
        said(
          lists({
            magnets: [magnet('m', { accountMagnet: 1 }), magnet('n', { accountMagnet: 2 })],
          }),
          lists({ downloads: [file('a', { accountMagnet: 2 })] }),
        ),
      ).toBe('Magnet ready: Magnet n. Its files are in the list.');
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

  it('says a row that arrives and fails within one batch as failed only', () => {
    const empty = lists();
    const arrived = lists({
      downloads: [file('a'), file('b')],
      magnets: [magnet('m')],
      bundles: [link('l')],
    });
    const over = lists({
      downloads: [file('a', { status: DownloadStatus.Failed }), file('b')],
      magnets: [magnet('m', { status: 'failed' })],
      bundles: [link('l', { status: 'failed' })],
    });

    expect(
      listSentence(
        mergeChanges(changesBetween(empty, arrived, NONE), changesBetween(arrived, over, NONE)),
      ),
    ).toBe('Download failed: a.mkv. Magnet failed: Magnet m. Link failed: Link l. Added 1 link.');
  });

  it('says a link failed only, when the download it became fails within the same batch', () => {
    const arrived = lists({ bundles: [link('l'), link('k')] });
    const became = (status: DownloadStatus) =>
      lists({ downloads: [file('x', { status })], bundles: [link('k')] });
    const batch = (after: Lists) =>
      listSentence(
        mergeChanges(changesBetween(lists(), arrived, NONE), changesBetween(arrived, after, NONE)),
      );

    expect(batch(became(DownloadStatus.Failed))).toBe('Download failed: x.mkv. Added 1 link.');
    expect(batch(became(DownloadStatus.Queued))).toBe('Added 2 links.');
  });

  it('merges every kind of change', () => {
    const row = (id: string) => ({ id, name: `Row ${id}` });
    const one = {
      failed: { downloads: [row('a')], magnets: [row('m')], links: [row('l')] },
      added: ['1'],
      failedInstead: ['x'],
      choosing: [{ name: 'c', files: 2 }],
      magnetsReady: ['r'],
      completed: ['d'],
    };
    const other = {
      failed: { downloads: [row('b')], magnets: [row('n')], links: [row('k')] },
      added: ['2', '3'],
      failedInstead: ['y'],
      choosing: [{ name: 'e', files: 3 }],
      magnetsReady: ['s'],
      completed: ['f'],
    };

    expect(mergeChanges(one, other)).toEqual({
      failed: {
        downloads: [row('a'), row('b')],
        magnets: [row('m'), row('n')],
        links: [row('l'), row('k')],
      },
      added: ['1', '2', '3'],
      failedInstead: ['x', 'y'],
      choosing: [
        { name: 'c', files: 2 },
        { name: 'e', files: 3 },
      ],
      magnetsReady: ['r', 's'],
      completed: ['d', 'f'],
    });
  });
});
