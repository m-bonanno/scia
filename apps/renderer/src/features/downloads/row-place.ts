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
  // New to the list, not shown again by another filter, search or kind (#537).
  readonly arrives: boolean;
  readonly rowRef: (node: HTMLElement | null) => (() => void) | undefined;
}

export type RowKind = 'download' | 'group' | 'magnet' | 'bundle';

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

// A card's ground: one class chosen, never both — `cn` does not merge them.
export function cardGround(selected: boolean): string {
  return selected ? 'bg-surface-hover' : 'bg-surface hover:bg-surface-hover';
}
