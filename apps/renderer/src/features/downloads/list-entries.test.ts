import { DownloadStatus } from '@scia/core';
import { describe, expect, it } from 'vitest';
import { entriesOf, entryCompleted } from './list-entries.ts';
import { aDownload } from '@/test/a-download.ts';

const course = { id: 'g1', name: 'Course' };

describe('the entries of the list', () => {
  it('stand a group at its first file’s place, its files in the engine’s order', () => {
    const before = aDownload({ id: 'a' });
    const first = aDownload({ id: 'f1', group: 'g1' });
    const between = aDownload({ id: 'b' });
    const second = aDownload({ id: 'f2', group: 'g1' });

    expect(entriesOf([before, first, between, second], [course])).toEqual([
      { kind: 'download', download: before },
      { kind: 'group', group: course, files: [first, second], shown: [first, second] },
      { kind: 'download', download: between },
    ]);
  });

  it('keep two groups of one name apart', () => {
    const again = { id: 'g2', name: 'Course' };
    const one = aDownload({ id: 'f1', group: 'g1' });
    const other = aDownload({ id: 'f2', group: 'g2' });

    expect(entriesOf([one, other], [course, again])).toEqual([
      { kind: 'group', group: course, files: [one], shown: [one] },
      { kind: 'group', group: again, files: [other], shown: [other] },
    ]);
  });

  it('show every file of a group until a search narrows it (#489)', () => {
    const first = aDownload({ id: 'f1', group: 'g1' });
    const [entry] = entriesOf([first, aDownload({ id: 'f2', group: 'g1' })], [course]);
    if (entry?.kind !== 'group') throw new Error('no group');
    expect(entry.shown).toBe(entry.files);
  });

  it('show a download whose group the page was not told of as a plain row', () => {
    const lost = aDownload({ id: 'f1', group: 'unknown' });

    expect(entriesOf([lost], [course])).toEqual([{ kind: 'download', download: lost }]);
  });

  it('call a group completed only when every file is', () => {
    const done = aDownload({ id: 'f1', group: 'g1', status: DownloadStatus.Completed });
    const failed = aDownload({ id: 'f2', group: 'g1', status: DownloadStatus.Failed });

    expect(
      entryCompleted({
        kind: 'group',
        group: course,
        files: [done, failed],
        shown: [done, failed],
      }),
    ).toBe(false);
    expect(
      entryCompleted({ kind: 'group', group: course, files: [done, done], shown: [done] }),
    ).toBe(true);
    expect(entryCompleted({ kind: 'download', download: done })).toBe(true);
    expect(entryCompleted({ kind: 'download', download: failed })).toBe(false);
  });
});
