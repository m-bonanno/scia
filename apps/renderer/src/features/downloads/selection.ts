import type { Bundle, Magnet } from '@scia/contracts';
import { Filter } from './filters.ts';
import type { ListEntry } from './list-entries.ts';
import { type RowKind, rowKeyOf } from './row-place.ts';

// A row as the list draws it, and the items selecting it selects: a group is no item, its files
// are — shown through it while it is closed.
export interface ShownRow {
  readonly key: string;
  readonly kind: RowKind;
  readonly level: 1 | 2;
  readonly parent: string | null;
  readonly expanded: boolean;
  readonly items: readonly string[];
  // False for a group a search or a kind narrowed to some of its files (#489).
  readonly whole: boolean;
}

export type SelectedState = 'all' | 'some' | 'none';

interface Shown {
  readonly bundles: readonly Pick<Bundle, 'id'>[];
  readonly magnets: readonly Pick<Magnet, 'id'>[];
  // As the page gives them: filtered and newest first.
  readonly entries: readonly ListEntry[];
  // The groups open now, by id.
  readonly expanded: ReadonlySet<string>;
  readonly filter: Filter;
}

export const ownRow = (kind: RowKind, id: string, parent: string | null = null): ShownRow => {
  const key = rowKeyOf(kind, id);
  return {
    key,
    kind,
    level: parent === null ? 1 : 2,
    parent,
    expanded: false,
    items: [key],
    whole: true,
  };
};

// What waits on the service or on a choice is not finished: shown above the downloads, newest
// first, but under "Completed".
export function shownRows({ bundles, magnets, entries, expanded, filter }: Shown): ShownRow[] {
  const waiting = filter !== Filter.Completed;
  return [
    ...(waiting ? [...bundles].reverse().map((bundle) => ownRow('bundle', bundle.id)) : []),
    ...(waiting ? [...magnets].reverse().map((magnet) => ownRow('magnet', magnet.id)) : []),
    ...entries.flatMap((entry): ShownRow[] => {
      if (entry.kind === 'download') return [ownRow('download', entry.download.id)];
      const key = rowKeyOf('group', entry.group.id);
      const open = expanded.has(entry.group.id);
      const groupRow: ShownRow = {
        key,
        kind: 'group',
        level: 1,
        parent: null,
        expanded: open,
        items: entry.shown.map((file) => rowKeyOf('download', file.id)),
        whole: entry.shown.length === entry.files.length,
      };
      return [
        groupRow,
        ...(open ? entry.shown.map((file) => ownRow('download', file.id, key)) : []),
      ];
    }),
  ];
}

export function everyItem(rows: readonly ShownRow[]): ReadonlySet<string> {
  return new Set(rows.flatMap((row) => row.items));
}

// The same set when nothing left, so that a caller can tell nothing changed.
export function prune(
  selection: ReadonlySet<string>,
  shown: ReadonlySet<string>,
): ReadonlySet<string> {
  const kept = [...selection].filter((item) => shown.has(item));
  return kept.length === selection.size ? selection : new Set(kept);
}

export function stateOf(row: ShownRow, selection: ReadonlySet<string>): SelectedState {
  const selected = row.items.filter((item) => selection.has(item)).length;
  if (selected === 0) return 'none';
  return selected === row.items.length ? 'all' : 'some';
}

// A group partly selected is selected whole.
export function toggleRow(selection: ReadonlySet<string>, row: ShownRow): ReadonlySet<string> {
  const next = new Set(selection);
  const all = stateOf(row, selection) === 'all';
  for (const item of row.items) {
    if (all) next.delete(item);
    else next.add(item);
  }
  return next;
}

// An open group in the range gives nothing of its own — its files in the range give themselves —
// but at either end it gives every file: Shift on a group's row takes the group.
export function rangeOf(
  rows: readonly ShownRow[],
  anchor: string | null,
  target: string,
): ReadonlySet<string> {
  const to = rows.findIndex((row) => row.key === target);
  if (to === -1) return new Set();
  const found = anchor === null ? -1 : rows.findIndex((row) => row.key === anchor);
  const from = found === -1 ? to : found;
  const inRange = rows.slice(Math.min(from, to), Math.max(from, to) + 1);
  return new Set(
    inRange.flatMap((row, index) =>
      row.expanded && index !== 0 && index !== inRange.length - 1 ? [] : row.items,
    ),
  );
}
