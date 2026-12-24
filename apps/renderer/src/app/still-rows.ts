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

  const scrollBy = useRef((change: number, from?: number) => {
    const content = rows.current;
    const area = content?.parentElement ?? null;
    if (area === null || content === null || change === 0) return;
    const top = from ?? area.scrollTop;
    taken.current += change;
    // Room to scroll by as much in a list shorter than its area.
    if (taken.current > 0) content.style.minHeight = `calc(100% + ${String(taken.current)}px)`;
    area.scrollTop = top + change;
    if (taken.current === 0) content.style.minHeight = '';
    anchor.current();
  });

  // A list at its top, but for what the line took, stays there: Chromium would hold its rows, and
  // keep a row added above them out of sight.
  const anchor = useRef(() => {
    const content = rows.current;
    const top = content?.parentElement?.scrollTop ?? 0;
    if (content === null) return;
    content.style.overflowAnchor = taken.current > 0 && top <= taken.current ? 'none' : '';
  });

  useLayoutEffect(() => {
    scrollBy.current(-taken.current);
    // What the line grew by in the same moment is not taken from what was found: the observer,
    // told after this, would scroll the first match under the line.
    height.current = line.current?.getBoundingClientRect().height ?? height.current;
  }, [narrowing]);

  useLayoutEffect(() => {
    const watched = line.current;
    const area = rows.current?.parentElement ?? null;
    if (watched === null || area === null) return undefined;
    // The scroll at the height last told.
    let last = area.scrollTop;
    const onScroll = () => {
      anchor.current();
      const told = Math.abs(watched.getBoundingClientRect().height - height.current) < 1;
      if (told) last = area.scrollTop;
    };
    // At the end of its list an area that grows has its scroll cut short by the browser, which
    // says so before the observer is told: the scroll it had is the last one, or near it.
    const beforeTheCut = (grown: number) => {
      const top = area.scrollTop;
      if (top < area.scrollHeight - area.clientHeight - 1) return top;
      return Math.min(Math.max(last, top), top + grown);
    };
    const observer = new ResizeObserver(([entry]) => {
      const next = entry?.borderBoxSize[0]?.blockSize ?? height.current;
      const grown = next - height.current;
      height.current = next;
      const searching =
        document.activeElement instanceof HTMLInputElement &&
        watched.contains(document.activeElement);
      if (grown < 0) scrollBy.current(-Math.min(taken.current, -grown), beforeTheCut(-grown));
      else if (selectingNow.current || searching) scrollBy.current(grown);
      last = area.scrollTop;
    });
    observer.observe(watched);
    area.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      observer.disconnect();
      area.removeEventListener('scroll', onScroll);
    };
  }, []);

  return { line, rows };
}
