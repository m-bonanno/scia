import { type FocusEvent, type RefObject, useCallback, useLayoutEffect, useRef } from 'react';
import { isWindowBlur } from '@/components/window-blur.ts';

interface HeldFocus {
  // Told when rows are deleted by the person, by their keys.
  readonly deleting: (rows: readonly string[]) => void;
  readonly onFocus: (event: FocusEvent) => void;
  readonly onBlur: (event: FocusEvent) => void;
}

const ROW = '[data-row]';

// A row's main button; the other is its Delete.
const MAIN = 'data-main';
const DELETE = `button:not([${MAIN}])`;

// The group of a row, and the row's place there.
interface Place {
  readonly list: Element;
  readonly row: number;
}

function placeOf(element: Element): Place | null {
  const row = element.closest(ROW);
  const list = row?.parentElement;
  return row && list ? { list, row: [...list.children].indexOf(row) } : null;
}

// What the focus goes to when `from` left the page, but for the heading.
function heirOf(
  from: Element,
  place: Place | null,
  deleted: ReadonlySet<string>,
): HTMLElement | null | undefined {
  const key = from.closest<HTMLElement>(ROW)?.dataset.row;
  if (key === undefined) return null;
  const row = document.querySelector<HTMLElement>(`[data-row="${CSS.escape(key)}"]`);
  const onRow = from.matches(ROW);
  if (row !== null) {
    const same = onRow ? null : from.hasAttribute(MAIN) ? `[${MAIN}]` : DELETE;
    // The row itself when it has no such button any more: a press there does nothing.
    return (same === null ? null : row.querySelector<HTMLElement>(same)) ?? row;
  }
  if (!deleted.has(key) || !place?.list.isConnected) return null;
  const rows = [...place.list.querySelectorAll<HTMLElement>(ROW)];
  return [...rows.slice(place.row), ...rows.slice(0, place.row).reverse()]
    .map((each) => (onRow ? each : each.querySelector<HTMLElement>(DELETE)))
    .find((each) => each !== null);
}

// The focus of a page of rows, kept when what holds it leaves. A row that changed group has it
// where it went, on the same button. One the person deleted hands it to the next Delete of its
// group, or to the next row when it held it itself, so that several are deleted one after the
// other. Any other hands it to the heading: a press on its way must not land on another row. A
// focus that went elsewhere has let go already.
export function useHeldFocus(heading: RefObject<HTMLElement | null>): HeldFocus {
  const held = useRef<Element | null>(null);
  const place = useRef<Place | null>(null);
  const deleted = useRef(new Set<string>());

  useLayoutEffect(() => {
    if (held.current === null) return;
    if (held.current.isConnected) place.current = placeOf(held.current);
    else (heirOf(held.current, place.current, deleted.current) ?? heading.current)?.focus();
  });

  return {
    deleting: useCallback((rows) => {
      for (const row of rows) deleted.current.add(row);
    }, []),
    onFocus: (event) => {
      held.current = event.target;
      place.current = placeOf(event.target);
    },
    onBlur: (event) => {
      if (isWindowBlur(event)) return;
      const to = event.relatedTarget;
      if (to === null || !event.currentTarget.contains(to)) held.current = null;
    },
  };
}
