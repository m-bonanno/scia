import { type RefObject, useLayoutEffect, useRef } from 'react';

// What narrows the list, a step each, '' where nothing does: the filter, the kind, the search.
export type View = readonly string[];

// The views that hold the one shown, which is the last, and the scroll each was left at.
export type Trail = readonly { readonly view: View; top: number }[];

// Whether the second is the first, or the first narrowed further.
const holds = (wider: View, view: View): boolean =>
  wider.every((step, at) => step === '' || step === view[at]);

const contentOf = (area: HTMLElement | null) =>
  area?.querySelector<HTMLElement>(':scope > :first-child') ?? null;

// Keeps the rows where they are on the screen while the line above them changes height under a
// person's gesture (#525): a selection never makes it shorter, and what the bar or the open search
// takes from the list, the list scrolls by, until it is given back. A line that grows at rest
// moves the list, or it would cover the newest row for good.
// A view opens on its first row; the one it narrowed is shown again where it was left (#544), or, when
// it came back by itself over the same rows, where they are (#900).
export function useStillRows(
  selecting: boolean,
  // By identity: what the list shows, once it changes, leaves no row to hold still.
  view: View,
  trailRef: RefObject<Trail>,
  // The area the list scrolls in, whose one child holds the rows.
  scrollerRef: RefObject<HTMLElement | null>,
  // How many times the view widened by itself with no other row to show.
  sameRows = 0,
): RefObject<HTMLDivElement | null> {
  // The filters, or the selection's bar: what grows and shrinks above the list.
  const line = useRef<HTMLDivElement>(null);
  const height = useRef(0);
  // How much of the list's scroll is owed to the line.
  const taken = useRef(0);
  // The scroll at the height last told.
  const last = useRef(0);
  const sameRowsBefore = useRef(sameRows);
  const selectingNow = useRef(selecting);
  // The search takes the focus as it is drawn, in the frame whose end tells the line's height.
  const opening = useRef(false);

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
    const area = scrollerRef.current;
    const content = contentOf(area);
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
    const content = contentOf(scrollerRef.current);
    const top = scrollerRef.current?.scrollTop ?? 0;
    if (content === null) return;
    content.style.overflowAnchor = taken.current > 0 && top <= taken.current ? 'none' : '';
  });

  useLayoutEffect(() => {
    const stay = sameRowsBefore.current !== sameRows;
    sameRowsBefore.current = sameRows;
    const area = scrollerRef.current;
    if (area === null) return;
    // As last scrolled to: what is shown now may be shorter, and the browser has cut the scroll.
    const left = trailRef.current.at(-1);
    if (left !== undefined) left.top = last.current - taken.current;
    trailRef.current = trailRef.current.filter((each) => holds(each.view, view));
    const back = trailRef.current.find((each) => holds(view, each.view));
    if (back === undefined) trailRef.current = [...trailRef.current, { view, top: 0 }];
    if (stay && left !== undefined && holds(view, left.view)) return;
    scrollBy.current(-taken.current);
    area.scrollTop = back?.top ?? 0;
    last.current = area.scrollTop;
    // What the line grew by in the same moment is not taken from what was found: the observer,
    // told after this, would scroll the first match under the line.
    height.current = line.current?.getBoundingClientRect().height ?? height.current;
  }, [view, trailRef, scrollerRef, sameRows]);

  useLayoutEffect(() => {
    const watched = line.current;
    const area = scrollerRef.current;
    if (watched === null || area === null) return undefined;
    const onScroll = () => {
      anchor.current();
      const told = Math.abs(watched.getBoundingClientRect().height - height.current) < 1;
      if (told) last.current = area.scrollTop;
    };
    // At the end of its list an area that grows has its scroll cut short by the browser, which
    // says so before the observer is told: the scroll it had is the last one, or near it.
    const beforeTheCut = (grown: number) => {
      const top = area.scrollTop;
      if (top < area.scrollHeight - area.clientHeight - 1) return top;
      return Math.min(Math.max(last.current, top), top + grown);
    };
    // The search is a new field each time it opens; the window coming back to the front gives the
    // same one the focus again.
    let opened: EventTarget | null = null;
    const onFocus = ({ target }: FocusEvent) => {
      if (!(target instanceof HTMLInputElement) || target === opened) return;
      opened = target;
      opening.current = true;
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          opening.current = false;
        }),
      );
    };
    const observer = new ResizeObserver(([entry]) => {
      const next = entry?.borderBoxSize[0]?.blockSize ?? height.current;
      const grown = next - height.current;
      height.current = next;
      if (grown < 0) scrollBy.current(-Math.min(taken.current, -grown), beforeTheCut(-grown));
      else if (selectingNow.current || opening.current) scrollBy.current(grown);
      last.current = area.scrollTop;
    });
    observer.observe(watched);
    area.addEventListener('scroll', onScroll, { passive: true });
    watched.addEventListener('focusin', onFocus);
    return () => {
      observer.disconnect();
      area.removeEventListener('scroll', onScroll);
      watched.removeEventListener('focusin', onFocus);
    };
  }, [scrollerRef]);

  return line;
}
