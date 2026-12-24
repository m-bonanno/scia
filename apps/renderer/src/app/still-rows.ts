import { type RefObject, useLayoutEffect, useRef } from 'react';

interface StillRows {
  // The filters, or the selection's bar: what grows and shrinks above the list.
  readonly line: RefObject<HTMLDivElement | null>;
  // The one child of the area the list scrolls in, its parent.
  readonly rows: RefObject<HTMLDivElement | null>;
}

// Keeps the rows where they are on the screen while the line above them changes height under a
// person's gesture (#525): a selection never makes it shorter, and what the bar or the open search
// takes from the list, the list scrolls by, until it is given back. A line that grows at rest
// moves the list, or it would cover the newest row for good.
export function useStillRows(
  selecting: boolean,
  // What the list is narrowed by, by identity: a search or a kind that changes leaves no row to
  // hold still, and what it found is shown whole.
  narrowing: unknown,
): StillRows {
  const line = useRef<HTMLDivElement>(null);
  const rows = useRef<HTMLDivElement>(null);
  const height = useRef(0);
  // How much of the list's scroll is owed to the line.
  const taken = useRef(0);
  const selectingNow = useRef(selecting);

  useLayoutEffect(() => {
    selectingNow.current = selecting;
    const held = line.current;
    if (!selecting || held === null) return undefined;
    held.style.minHeight = `${String(height.current)}px`;
    return () => {
      held.style.minHeight = '';
    };
  }, [selecting]);

  const scrollBy = useRef((change: number) => {
    const content = rows.current;
    const area = content?.parentElement ?? null;
    if (area === null || content === null || change === 0) return;
    const top = area.scrollTop;
    // A list at its top stays there: Chromium would keep a row added above out of sight.
    if (taken.current === 0) content.style.overflowAnchor = top === 0 ? 'none' : '';
    taken.current += change;
    const owed = taken.current > 0;
    if (owed) {
      // Room to scroll by as much in a short list, and at the end of a long one, where the browser
      // would cut the scroll short as the area grows again.
      content.style.minHeight = '100%';
      content.style.marginBottom = `${String(taken.current)}px`;
    }
    area.scrollTop = top + change;
    if (owed) return;
    content.style.minHeight = '';
    content.style.marginBottom = '';
    content.style.overflowAnchor = '';
  });

  useLayoutEffect(() => {
    scrollBy.current(-taken.current);
  }, [narrowing]);

  useLayoutEffect(() => {
    const watched = line.current;
    if (watched === null) return undefined;
    const observer = new ResizeObserver(([entry]) => {
      const next = entry?.borderBoxSize[0]?.blockSize ?? height.current;
      const grown = next - height.current;
      height.current = next;
      const searching =
        document.activeElement instanceof HTMLInputElement &&
        watched.contains(document.activeElement);
      if (grown < 0) scrollBy.current(-Math.min(taken.current, -grown));
      else if (selectingNow.current || searching) scrollBy.current(grown);
    });
    observer.observe(watched);
    return () => {
      observer.disconnect();
    };
  }, []);

  return { line, rows };
}
