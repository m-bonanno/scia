import { type FocusEvent, type RefObject, useCallback, useLayoutEffect, useRef } from 'react';
import { isWindowBlur } from '@/components/window-blur.ts';

interface HeldFocus {
  // Told when a row is deleted by the person, by what its `data-item` says.
  readonly deleting: (item: string) => void;
  readonly onFocus: (event: FocusEvent) => void;
  readonly onBlur: (event: FocusEvent) => void;
}

// What names a row in the page, whichever group it is in.
export const itemOf = (kind: 'magnet' | 'link', id: number | string) => `${kind}-${String(id)}`;

// A row's main button; the other is its Delete.
const MAIN = 'data-main';
const DELETE = `button:not([${MAIN}])`;

// The group of a row, and the row's place there.
interface Place {
  readonly list: Element;
  readonly row: number;
}

function placeOf(element: Element): Place | null {
  const row = element.closest('li');
  const list = row?.parentElement;
  return row && list ? { list, row: [...list.children].indexOf(row) } : null;
}

// What the focus goes to when `from` left the page, but for the heading.
function heirOf(
  from: Element,
  place: Place | null,
  deleted: ReadonlySet<string>,
): HTMLElement | null | undefined {
  const item = from.closest('li')?.dataset.item;
  if (item === undefined) return null;
  const row = document.querySelector<HTMLElement>(`li[data-item="${CSS.escape(item)}"]`);
  if (row !== null) {
    const same = row.querySelector<HTMLElement>(from.hasAttribute(MAIN) ? `[${MAIN}]` : DELETE);
    if (same !== null) return same;
    // It has no such button any more: the row itself, where a press does nothing.
    row.setAttribute('tabindex', '-1');
    return row;
  }
  if (!deleted.has(item) || !place?.list.isConnected) return null;
  const rows = [...place.list.children];
  return [...rows.slice(place.row), ...rows.slice(0, place.row).reverse()]
    .map((each) => each.querySelector<HTMLElement>(DELETE))
    .find((button) => button !== null);
}

// The focus of a page of rows, kept when what holds it leaves. A row that changed group has it
// where it went, on the same button. One the person deleted hands it to the next Delete of its
// group, so that several are deleted in a row. Any other hands it to the heading: a press on its
// way must not land on another row. A focus that went elsewhere has let go already.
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
    deleting: useCallback((item) => {
      deleted.current.add(item);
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
