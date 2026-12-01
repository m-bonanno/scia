import type { Bundle, Magnet } from '@scia/contracts';
import { type ClipboardEvent, type RefObject, useEffect } from 'react';
import type { ListEntry } from './list-entries.ts';
import { rowKeyOf } from './row-place.ts';
import { type ShownRow, stateOf } from './selection.ts';
import { shownName } from './shown-name.ts';

interface Named {
  readonly entries: readonly ListEntry[];
  readonly magnets: readonly Pick<Magnet, 'id' | 'name'>[];
  readonly bundles: readonly Pick<Bundle, 'id' | 'name'>[];
}

// Each row's name as the list shows it, by row key: a ready link's address as shown, never a link
// through a service, which the page is never given.
export function namesByRow({ entries, magnets, bundles }: Named): ReadonlyMap<string, string> {
  return new Map([
    ...bundles.map((bundle) => [rowKeyOf('bundle', bundle.id), bundle.name] as const),
    ...magnets.map((magnet) => [rowKeyOf('magnet', magnet.id), magnet.name] as const),
    ...entries.flatMap((entry) =>
      entry.kind === 'download'
        ? [[rowKeyOf('download', entry.download.id), shownName(entry.download)] as const]
        : [
            [rowKeyOf('group', entry.group.id), entry.group.name] as const,
            ...entry.files.map((file) => [rowKeyOf('download', file.id), shownName(file)] as const),
          ],
    ),
  ]);
}

// One line a selected row, in the list's order: a group selected whole by its folder's name, one
// selected in part by its selected files' — said by its own row, open or closed.
export function namesOf(
  rows: readonly ShownRow[],
  selected: ReadonlySet<string>,
  names: ReadonlyMap<string, string>,
): string[] {
  const named = (key: string) => {
    const name = names.get(key);
    return name === undefined ? [] : [name];
  };
  return rows.flatMap((row) => {
    if (row.parent !== null) return [];
    const state = stateOf(row, selected);
    if (state === 'all') return named(row.key);
    return state === 'some' ? row.items.filter((item) => selected.has(item)).flatMap(named) : [];
  });
}

// Chromium runs its Copy command with no text selected only when `beforecopy` is cancelled; React
// has no handler of it.
export function useBeforeCopy(area: RefObject<HTMLElement | null>, copies: boolean): void {
  useEffect(() => {
    const node = area.current;
    if (node === null || !copies) return undefined;
    const cancel = (event: Event) => {
      event.preventDefault();
    };
    node.addEventListener('beforecopy', cancel);
    return () => {
      node.removeEventListener('beforecopy', cancel);
    };
  }, [area, copies]);
}

// The names go on the clipboard through the page's own `copy` event: no permission is asked.
export function copyNames(
  event: ClipboardEvent,
  lines: readonly string[],
  onCopied: (lines: number) => void,
): void {
  if (lines.length === 0) return;
  event.clipboardData.setData('text/plain', lines.join('\n'));
  event.preventDefault();
  onCopied(lines.length);
}
