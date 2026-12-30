import type { SelectedState } from './selection.ts';

// Where a row stands in the list's tree grid, given by the list: its key names it across lists.
export interface RowPlace {
  readonly rowKey: string;
  readonly level: 1 | 2;
  readonly position: number;
  readonly of: number;
  readonly tabStop: boolean;
  // A group is selected when all its files are; some of them draw its minus, and say no.
  readonly selected: SelectedState;
  readonly anySelected: boolean;
  // New to the list, not shown again by another filter, search, kind or site (#537).
  readonly arrives: boolean;
  readonly rowRef: (node: HTMLElement | null) => (() => void) | undefined;
}

// A link is one saved on the account, and a magnet one of the account's too, on its page (#596).
export type RowKind = 'download' | 'group' | 'magnet' | 'bundle' | 'link';

export function rowKeyOf(kind: RowKind, id: string): string {
  return `${kind}:${id}`;
}

// What makes an element the row at its place: read as the elements `labelledBy` names — its name
// and its line — not as its buttons' names.
export function rowAttributes(place: RowPlace, labelledBy: string) {
  return {
    ref: place.rowRef,
    role: 'row',
    'data-row': place.rowKey,
    'aria-level': place.level,
    'aria-posinset': place.position,
    'aria-setsize': place.of,
    'aria-selected': place.selected === 'all',
    'aria-labelledby': labelledBy,
    tabIndex: place.tabStop ? 0 : -1,
  } as const;
}

// How a card looks: ViraUI's levels are the theme's `surface` and `surface-hover`.
export function cardLook(selected: boolean) {
  return {
    color: selected ? 2 : 1,
    hoverColor: 2,
    radius: 'm',
    hPadding: 'm',
    vPadding: 'm',
  } as const;
}
