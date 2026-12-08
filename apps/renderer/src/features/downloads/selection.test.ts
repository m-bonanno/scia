import { DownloadStatus } from '@scia/core';
import { describe, expect, it } from 'vitest';
import { Filter } from './filters.ts';
import type { ListEntry } from './list-entries.ts';
import {
  everyItem,
  prune,
  rangeOf,
  type ShownRow,
  shownRows,
  stateOf,
  toggleRow,
} from './selection.ts';
import { aDownload } from '@/test/a-download.ts';

const plain = (id: string): ListEntry => ({ kind: 'download', download: aDownload({ id }) });
const group = (id: string, ...files: string[]): ListEntry => {
  const all = files.map((file) => aDownload({ id: file, group: id }));
  return { kind: 'group', group: { id, name: id }, files: all, shown: all };
};

// Entries as the page gives them: filtered and newest first.
const entries = [plain('a'), group('g', 'f1', 'f2', 'f3'), plain('b')];
const waiting = { bundles: [{ id: 'b1' }, { id: 'b2' }], magnets: [{ id: 'm1' }, { id: 'm2' }] };

const rows = (expanded: readonly string[] = [], filter: Filter = Filter.All): ShownRow[] =>
  shownRows({ ...waiting, entries, expanded: new Set(expanded), filter });
const rowOf = (shown: readonly ShownRow[], key: string): ShownRow => {
  const row = shown.find((each) => each.key === key);
  if (row === undefined) throw new Error(`no row ${key}`);
  return row;
};
const keys = (set: ReadonlySet<string>) => [...set].sort();

describe('a group narrowed by a search (#489)', () => {
  const narrowed = (): ListEntry => {
    const all = ['f1', 'f2', 'f3'].map((file) => aDownload({ id: file, group: 'g' }));
    return { kind: 'group', group: { id: 'g', name: 'g' }, files: all, shown: all.slice(0, 2) };
  };
  const shown = (expanded: readonly string[] = []) =>
    shownRows({
      bundles: [],
      magnets: [],
      entries: [narrowed()],
      expanded: new Set(expanded),
      filter: Filter.All,
    });

  it('is the files it shows, and says it is not whole', () => {
    expect(rowOf(shown(), 'group:g')).toMatchObject({
      items: ['download:f1', 'download:f2'],
      whole: false,
    });
    expect(keys(everyItem(shown()))).toEqual(['download:f1', 'download:f2']);
  });

  it('opens into the files it shows only', () => {
    expect(shown(['g']).map((row) => row.key)).toEqual(['group:g', 'download:f1', 'download:f2']);
  });

  it('is whole when it shows every file, as every other row is', () => {
    expect(rows().every((row) => row.whole)).toBe(true);
  });
});

describe('the rows shown', () => {
  it('come in the order the list draws them: links, magnets newest first, then the entries', () => {
    expect(rows().map((row) => row.key)).toEqual([
      'bundle:b2',
      'bundle:b1',
      'magnet:m2',
      'magnet:m1',
      'download:a',
      'group:g',
      'download:b',
    ]);
  });

  it('put an open group’s files after its row, a level below it', () => {
    const shown = rows(['g']);

    expect(shown.map((row) => row.key).slice(5)).toEqual([
      'group:g',
      'download:f1',
      'download:f2',
      'download:f3',
      'download:b',
    ]);
    expect(rowOf(shown, 'download:f2')).toEqual({
      key: 'download:f2',
      kind: 'download',
      level: 2,
      parent: 'group:g',
      expanded: false,
      items: ['download:f2'],
      whole: true,
    });
    expect(rowOf(shown, 'group:g').expanded).toBe(true);
  });

  it('keep the waiting rows under "In progress" and leave them out under "Completed"', () => {
    expect(rows([], Filter.Active).filter((row) => row.kind === 'magnet')).toHaveLength(2);
    expect(rows([], Filter.Completed).map((row) => row.key)).toEqual([
      'download:a',
      'group:g',
      'download:b',
    ]);
  });

  it('give a group its files as its items, closed or open', () => {
    const files = ['download:f1', 'download:f2', 'download:f3'];

    expect(rowOf(rows(), 'group:g')).toMatchObject({ kind: 'group', level: 1, items: files });
    expect(rowOf(rows(['g']), 'group:g').items).toEqual(files);
  });

  it('give a download, a magnet and a link their own key as their one item', () => {
    const shown = rows();

    expect(rowOf(shown, 'download:a').items).toEqual(['download:a']);
    expect(rowOf(shown, 'magnet:m1')).toMatchObject({ kind: 'magnet', items: ['magnet:m1'] });
    expect(rowOf(shown, 'bundle:b1')).toMatchObject({ kind: 'bundle', items: ['bundle:b1'] });
  });
});

describe('prune', () => {
  it('drops what is no longer shown and keeps a file shown through its closed group', () => {
    const selection = new Set(['download:a', 'download:f2', 'download:gone']);

    expect(keys(prune(selection, everyItem(rows())))).toEqual(['download:a', 'download:f2']);
  });

  it('answers the same set when nothing left, so that the page can tell', () => {
    const selection = new Set(['download:a', 'magnet:m1']);

    expect(prune(selection, everyItem(rows()))).toBe(selection);
  });

  it('drops a waiting row that "Completed" does not show', () => {
    const selection = new Set(['magnet:m1', 'download:b']);

    expect(keys(prune(selection, everyItem(rows([], Filter.Completed))))).toEqual(['download:b']);
  });
});

describe('toggleRow', () => {
  const g = () => rowOf(rows(), 'group:g');

  it('selects every file of a group, and at the next toggle none of them', () => {
    const once = toggleRow(new Set(['download:a']), g());

    expect(keys(once)).toEqual(['download:a', 'download:f1', 'download:f2', 'download:f3']);
    expect(keys(toggleRow(once, g()))).toEqual(['download:a']);
  });

  it('selects every file of a group partly selected', () => {
    expect(keys(toggleRow(new Set(['download:f2']), g()))).toEqual([
      'download:f1',
      'download:f2',
      'download:f3',
    ]);
  });

  it('adds a row, and takes it away again', () => {
    const a = rowOf(rows(), 'download:a');

    expect(keys(toggleRow(new Set(), a))).toEqual(['download:a']);
    expect(keys(toggleRow(new Set(['download:a']), a))).toEqual([]);
  });
});

describe('stateOf', () => {
  const g = () => rowOf(rows(), 'group:g');

  it('says all, some or none of a group’s files are selected', () => {
    expect(stateOf(g(), new Set(['download:f1', 'download:f2', 'download:f3']))).toBe('all');
    expect(stateOf(g(), new Set(['download:f2']))).toBe('some');
    expect(stateOf(g(), new Set(['download:a']))).toBe('none');
  });

  it('says all or none of a plain row', () => {
    const a = rowOf(rows(), 'download:a');

    expect(stateOf(a, new Set(['download:a']))).toBe('all');
    expect(stateOf(a, new Set())).toBe('none');
  });
});

describe('rangeOf', () => {
  it('takes the rows from the anchor down to the target, as shown', () => {
    expect(keys(rangeOf(rows(), 'bundle:b1', 'magnet:m1'))).toEqual([
      'bundle:b1',
      'magnet:m1',
      'magnet:m2',
    ]);
  });

  it('takes them upward too', () => {
    expect(keys(rangeOf(rows(), 'download:a', 'magnet:m2'))).toEqual([
      'download:a',
      'magnet:m1',
      'magnet:m2',
    ]);
  });

  it('takes every file of a closed group it passes over', () => {
    expect(keys(rangeOf(rows(), 'download:a', 'download:b'))).toEqual([
      'download:a',
      'download:b',
      'download:f1',
      'download:f2',
      'download:f3',
    ]);
  });

  it('takes only the files of an open group it reaches, not the group whole', () => {
    expect(keys(rangeOf(rows(['g']), 'download:a', 'download:f2'))).toEqual([
      'download:a',
      'download:f1',
      'download:f2',
    ]);
  });

  it('takes every file of an open group whose row is one of its ends', () => {
    expect(keys(rangeOf(rows(['g']), 'download:a', 'group:g'))).toEqual([
      'download:a',
      'download:f1',
      'download:f2',
      'download:f3',
    ]);
    expect(keys(rangeOf(rows(['g']), 'group:g', 'download:a'))).toEqual([
      'download:a',
      'download:f1',
      'download:f2',
      'download:f3',
    ]);
  });

  it('takes the target alone with no anchor, or an anchor no longer shown', () => {
    expect(keys(rangeOf(rows(), null, 'download:b'))).toEqual(['download:b']);
    expect(keys(rangeOf(rows(), 'download:gone', 'group:g'))).toEqual([
      'download:f1',
      'download:f2',
      'download:f3',
    ]);
  });
});

describe('everyItem', () => {
  it('takes every row shown under "All", the waiting rows and a closed group’s files included', () => {
    expect(keys(everyItem(rows()))).toEqual([
      'bundle:b1',
      'bundle:b2',
      'download:a',
      'download:b',
      'download:f1',
      'download:f2',
      'download:f3',
      'magnet:m1',
      'magnet:m2',
    ]);
  });

  it('takes no waiting row under "Completed"', () => {
    const done: ListEntry = {
      kind: 'download',
      download: aDownload({ id: 'c', status: DownloadStatus.Completed }),
    };

    expect(
      keys(
        everyItem(
          shownRows({ ...waiting, entries: [done], expanded: new Set(), filter: Filter.Completed }),
        ),
      ),
    ).toEqual(['download:c']);
  });
});
