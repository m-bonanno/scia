import type { Bundle, Group, Magnet } from '@scia/contracts';
import { DownloadStatus, FileKind } from '@scia/core';
import { describe, expect, it } from 'vitest';
import { aDownload } from '@/test/a-download.ts';
import { namesByRow, namesOf } from './copied-names.ts';
import { Filter } from './filters.ts';
import { entriesOf } from './list-entries.ts';
import { shownRows } from './selection.ts';

const course: Group = { id: 'g1', name: 'Python course' };
const files = [
  aDownload({ id: 'f1', fileName: 'one.mp4', group: 'g1' }),
  aDownload({ id: 'f2', fileName: 'two.mp4', group: 'g1' }),
  aDownload({ id: 'f3', fileName: 'three.mp4', group: 'g1' }),
];
const report = aDownload({ id: 'p1', fileName: 'report.pdf' });
// A ready link that names no file: the row shows its address, without its scheme.
const page = aDownload({
  id: 'p2',
  url: 'https://www.example.com/watch?v=42',
  fileName: 'watch',
  kind: FileKind.Other,
  status: DownloadStatus.Ready,
});
const magnet = { id: 'm1', name: 'Ubuntu ISO' } as Magnet;
const bundle = { id: 'b1', name: 'Holiday photos' } as Bundle;

// As the page gives them: newest first, the waiting rows above.
const listed = (expanded: ReadonlySet<string> = new Set()) => {
  const entries = entriesOf([...files, report, page], [course]).reverse();
  const shown = { entries, magnets: [magnet], bundles: [bundle] };
  return {
    rows: shownRows({ ...shown, expanded, filter: Filter.All }),
    names: namesByRow(shown),
  };
};

describe('namesOf (#411)', () => {
  it('gives one line a selected row, in the order the list draws them', () => {
    const { rows, names } = listed();

    expect(
      namesOf(rows, new Set(['download:p1', 'bundle:b1', 'magnet:m1', 'download:p2']), names),
    ).toEqual(['Holiday photos', 'Ubuntu ISO', 'example.com/watch?v=42', 'report.pdf']);
  });

  it("names a group all selected by its folder's name, open or closed", () => {
    const whole = new Set(['download:f1', 'download:f2', 'download:f3']);

    expect(namesOf(listed().rows, whole, listed().names)).toEqual(['Python course']);
    const open = listed(new Set(['g1']));
    expect(namesOf(open.rows, whole, open.names)).toEqual(['Python course']);
  });

  it("names a group a search narrowed by its files' names, though every file shown is selected (#489)", () => {
    const [group] = entriesOf(files, [course]);
    if (group?.kind !== 'group') throw new Error('no group');
    const narrowed = { ...group, shown: files.slice(0, 2) };
    const shown = { entries: [narrowed], magnets: [], bundles: [] };
    const rows = shownRows({ ...shown, expanded: new Set(), filter: Filter.All });

    expect(namesOf(rows, new Set(['download:f1', 'download:f2']), namesByRow(shown))).toEqual([
      'one.mp4',
      'two.mp4',
    ]);
  });

  it("names a group selected in part by its selected files' names, open or closed", () => {
    const some = new Set(['download:f3', 'download:f1']);

    expect(namesOf(listed().rows, some, listed().names)).toEqual(['one.mp4', 'three.mp4']);
    const open = listed(new Set(['g1']));
    expect(namesOf(open.rows, some, open.names)).toEqual(['one.mp4', 'three.mp4']);
  });

  it('gives nothing when nothing is selected', () => {
    const { rows, names } = listed();

    expect(namesOf(rows, new Set(), names)).toEqual([]);
  });
});
