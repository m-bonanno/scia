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

// The other rows of a row's group, the nearest one after it first, then those before it.
function besides(element: Element): readonly Element[] {
  const row = element.closest(ROW);
  const rows = [...(row?.parentElement?.children ?? [])];
  const at = row === null ? 0 : rows.indexOf(row);
  return [...rows.slice(at + 1), ...rows.slice(0, at).reverse()];
}

// What the focus goes to when `from` left the page, but for the heading.
function heirOf(
  from: Element,
  others: readonly Element[],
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
  if (!deleted.has(key)) return null;
  // Several leave together: those that went with it are passed over.
  return others
    .filter((each) => each.isConnected)
    .map((each) => (onRow ? (each as HTMLElement) : each.querySelector<HTMLElement>(DELETE)))
    .find((each) => each !== null);
}

// The focus of a page of rows, kept when what holds it leaves. A row that changed group has it
// where it went, on the same button. One the person deleted hands it to the next Delete of its
// group, or to the next row when it held it itself, so that several are deleted one after the
// other. Any other hands it to the heading: a press on its way must not land on another row. A
// focus that went elsewhere has let go already.
export function useHeldFocus(heading: RefObject<HTMLElement | null>): HeldFocus {
  const held = useRef<Element | null>(null);
  const others = useRef<readonly Element[]>([]);
  const deleted = useRef(new Set<string>());

  useLayoutEffect(() => {
    if (held.current === null) return;
    if (held.current.isConnected) others.current = besides(held.current);
    // Moved while the window was behind another, the focus says nothing to what it left.
    else if (document.activeElement !== null && document.activeElement !== document.body)
      held.current = null;
    else (heirOf(held.current, others.current, deleted.current) ?? heading.current)?.focus();
  });

  return {
    deleting: useCallback((rows) => {
      for (const row of rows) deleted.current.add(row);
    }, []),
    onFocus: (event) => {
      held.current = event.target;
      others.current = besides(event.target);
    },
    onBlur: (event) => {
      if (isWindowBlur(event)) return;
      const to = event.relatedTarget;
      if (to === null || !event.currentTarget.contains(to)) held.current = null;
    },
  };
}
