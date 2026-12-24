import { type RefObject, useLayoutEffect, useRef } from 'react';

interface StillRows {
  // The filters, or the selection's bar: what grows and shrinks above the list.
  readonly line: RefObject<HTMLDivElement | null>;
  // The one child of the area the list scrolls in.
  readonly rows: RefObject<HTMLDivElement | null>;
}

// Keeps the rows where they are on the screen while the line above them changes height under a
// person's gesture (#525): a selection never makes it shorter, and what the bar or the open search
// takes from the list, the list scrolls by, until it is given back. A line that grows at rest
// moves the list, or it would cover the newest row for good.
export function useStillRows(
  scroller: RefObject<HTMLElement | null>,
  selecting: boolean,
): StillRows {
  const line = useRef<HTMLDivElement>(null);
  const rows = useRef<HTMLDivElement>(null);
  const height = useRef(0);

  useLayoutEffect(() => {
    const held = line.current;
    if (!selecting || held === null) return undefined;
    held.style.minHeight = `${String(height.current)}px`;
    return () => {
      held.style.minHeight = '';
    };
  }, [selecting]);

  const selectingNow = useRef(selecting);
  useLayoutEffect(() => {
    selectingNow.current = selecting;
  }, [selecting]);

  useLayoutEffect(() => {
    const watched = line.current;
    const area = scroller.current;
    const content = rows.current;
    if (watched === null || area === null || content === null) return undefined;
    // The scroll as it was at the height last told: an area that grows at the end of its list has
    // its scroll cut short by the browser, which says so before the observer is told.
    let top = area.scrollTop;
    let taken = 0;
    const onScroll = () => {
      if (Math.abs(watched.getBoundingClientRect().height - height.current) < 1) {
        top = area.scrollTop;
      }
    };
    const observer = new ResizeObserver(([entry]) => {
      const next = entry?.borderBoxSize[0]?.blockSize ?? height.current;
      const grown = next - height.current;
      height.current = next;
      const searching =
        document.activeElement instanceof HTMLInputElement &&
        watched.contains(document.activeElement);
      const change =
        grown > 0 ? (selectingNow.current || searching ? grown : 0) : -Math.min(taken, -grown);
      if (change === 0) return;
      taken += change;
      // Room to scroll by as much in a list shorter than its area.
      content.style.minHeight = taken > 0 ? `calc(100% + ${String(taken)}px)` : '';
      area.scrollTop = top + change;
      top = area.scrollTop;
    });
    observer.observe(watched);
    area.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      observer.disconnect();
      area.removeEventListener('scroll', onScroll);
    };
  }, [scroller]);

  return { line, rows };
}
