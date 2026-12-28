import { useMemo, useState } from 'react';
import {
  everyItem,
  prune,
  rangeOf,
  type SelectedState,
  type ShownRow,
  stateOf,
  toggleRow,
} from './selection.ts';

export interface Selection {
  readonly selected: ReadonlySet<string>;
  readonly anchor: string | null;
  readonly stateOf: (key: string) => SelectedState;
  readonly click: (key: string, keys: { readonly ctrl: boolean; readonly shift: boolean }) => void;
  readonly tile: (key: string) => void;
  readonly toggle: (key: string) => void;
  // Shift+↑/↓: the range from the anchor, or with none from the row the key left, to `to`.
  readonly extend: (from: string, to: string) => void;
  readonly drag: (from: string, to: string, base: ReadonlySet<string>) => void;
  readonly all: () => void;
  readonly only: (keys: readonly string[]) => void;
  readonly none: () => void;
}

const NOTHING: ReadonlySet<string> = new Set();

// What is selected, in memory only: a reload starts with nothing. `onGesture` is told the count
// after each gesture of the person — but none with nothing selected, a press on the empty area —
// and never when rows that left the list or the filter are let go.
export function useSelection(
  rows: readonly ShownRow[],
  onGesture: (count: number) => void,
): Selection {
  const [items, setItems] = useState(NOTHING);
  const [anchor, setAnchor] = useState<string | null>(null);
  const byKey = useMemo(() => new Map(rows.map((row) => [row.key, row])), [rows]);
  const shown = useMemo(() => everyItem(rows), [rows]);

  const kept = prune(items, shown);
  if (kept !== items) setItems(kept);
  if (anchor !== null && !byKey.has(anchor)) setAnchor(null);

  const choose = (next: ReadonlySet<string>) => {
    setItems(next);
    onGesture(next.size);
  };
  const click: Selection['click'] = (key, { ctrl, shift }) => {
    const row = byKey.get(key);
    if (row === undefined) return;
    if (shift) {
      const range = rangeOf(rows, anchor, key);
      choose(ctrl ? new Set([...kept, ...range]) : range);
      return;
    }
    choose(ctrl ? toggleRow(kept, row) : new Set(row.items));
    setAnchor(key);
  };
  // The tile and Space are Ctrl+click: the row alone toggled, anchored there.
  const toggle = (key: string) => {
    click(key, { ctrl: true, shift: false });
  };
  return {
    selected: kept,
    anchor,
    stateOf: (key) => {
      const row = byKey.get(key);
      return row === undefined ? 'none' : stateOf(row, kept);
    },
    click,
    tile: toggle,
    toggle,
    extend: (from, to) => {
      const start = anchor ?? from;
      choose(rangeOf(rows, start, to));
      setAnchor(start);
    },
    drag: (from, to, base) => {
      choose(new Set([...base, ...rangeOf(rows, from, to)]));
    },
    all: () => {
      choose(shown);
    },
    only: (keys) => {
      choose(new Set(keys));
    },
    none: () => {
      if (kept.size > 0) choose(NOTHING);
    },
  };
}
