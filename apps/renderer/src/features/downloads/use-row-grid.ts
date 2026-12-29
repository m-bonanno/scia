import {
  type FocusEvent,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { swallowHeldEnter } from '@/components/held-enter.ts';
import { onWaitingButton } from '@/components/waiting-button.ts';
import { aPageFrom } from './a-page.ts';
import type { Selection } from './use-selection.ts';

const ROW = '[role="row"]';

// A row's own controls, in the order drawn: an open group's files are beside its row, not in it.
const controlsOf = (row: Element): HTMLElement[] => [
  ...row.querySelectorAll<HTMLElement>('button, [role="checkbox"]'),
];

// Where a key moves the focus from `target`, inside the list's rows: the focus only, nothing pressed.
function moveFrom(
  target: HTMLElement,
  key: string,
  rows: readonly HTMLElement[],
): HTMLElement | undefined {
  const row = target.closest<HTMLElement>(ROW);
  if (row === null) return undefined;
  const at = rows.indexOf(row);
  if (key === 'ArrowUp') return rows[at - 1];
  if (key === 'ArrowDown') return rows[at + 1];
  if (key === 'PageUp') return aPageFrom(row, rows.slice(0, at).reverse());
  if (key === 'PageDown') return aPageFrom(row, rows.slice(at + 1));
  if (target === row) {
    if (key === 'Home') return rows[0];
    if (key === 'End') return rows.at(-1);
    if (key === 'ArrowRight') return controlsOf(row)[0];
    if (key === 'ArrowLeft' && row.getAttribute('aria-level') === '2') {
      const group = row.closest(`[role="rowgroup"]`)?.previousElementSibling;
      return group instanceof HTMLElement ? group : undefined;
    }
    return undefined;
  }
  const controls = controlsOf(row);
  if (key === 'Home') return controls[0];
  if (key === 'End') return controls.at(-1);
  const index = controls.indexOf(target);
  if (key === 'ArrowRight') return controls[index + 1];
  if (key === 'ArrowLeft') return index > 0 ? controls[index - 1] : row;
  return undefined;
}

// A drag held this close to the edge of the area the list scrolls in, or beyond it, scrolls it:
// the deeper, the faster, up to the most a frame.
const EDGE_PX = 32;
const MOST_PX_A_FRAME = 16;

function edgeDepth(y: number, area: DOMRect): number {
  if (y < area.top + EDGE_PX) return -Math.min(1, (area.top + EDGE_PX - y) / EDGE_PX);
  if (y > area.bottom - EDGE_PX) return Math.min(1, (y - area.bottom + EDGE_PX) / EDGE_PX);
  return 0;
}

// A point held a pixel inside the edges given.
function held(at: number, low: number, high: number): number {
  return Math.min(Math.max(at, low + 1), high - 1);
}

interface Drag {
  // Where the range starts, what it is added to, and the row it last reached.
  readonly from: string;
  readonly base: ReadonlySet<string>;
  at: string;
  x: number;
  y: number;
  frame: number | null;
}

// A press on the empty area around the rows, which selects none; one on the scroll bar, which lies
// outside what scrolls, scrolls only. The rows say themselves what a press inside them does.
export function isPressAround(event: ReactPointerEvent, scroller: HTMLElement | null): boolean {
  return (
    event.button === 0 &&
    event.target instanceof Element &&
    event.target.closest('[role="treegrid"], button') === null &&
    scroller?.contains(event.target) === true
  );
}

const NOTHING: ReadonlySet<string> = new Set();

const PAGES = new Set(['PageUp', 'PageDown']);
const WALKS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', ...PAGES]);

interface RowGridOptions {
  // The keys of the rows drawn, in their order.
  readonly rows: readonly string[];
  readonly selection: Selection;
  // Delete with rows selected.
  readonly onAskRemove: () => void;
  // The area the rows scroll in, which a drag by its edge scrolls.
  readonly scroller: RefObject<HTMLElement | null>;
}

interface RowGrid {
  // Of the element that holds the rows, in one tree grid or in several walked as one.
  readonly grid: RefObject<HTMLElement | null>;
  readonly isTabStop: (key: string) => boolean;
  readonly handlers: {
    readonly onPointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
    readonly onFocus: (event: FocusEvent<HTMLElement>) => void;
    readonly onBlur: (event: FocusEvent<HTMLElement>) => void;
    readonly onKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
  };
}

// The rows of a list as one Tab stop walked with the arrows, and the gestures that select them, by
// the pointer and by the keyboard (#411): the list's, and the account's page's (#596).
export function useRowGrid({ rows, selection, onAskRemove, scroller }: RowGridOptions): RowGrid {
  // The row Tab lands on: the one last focused, and whether the focus is on one of its controls,
  // from which Shift+Tab must leave the list rather than land on the row itself.
  const [stop, setStop] = useState<string | null>(null);
  const [inControl, setInControl] = useState(false);
  const grid = useRef<HTMLElement>(null);
  // A drag lasts past the frames of a scroll: it reads the selection of the last drawing.
  const latest = useRef(selection);
  useLayoutEffect(() => {
    latest.current = selection;
  });
  const endDrag = useRef<(() => void) | null>(null);
  useEffect(
    () => () => {
      endDrag.current?.();
    },
    [],
  );
  // A row that leaves under its focused control blurs nothing: the first row then takes the stop
  // whole, or Tab would pass the list by.
  const stopShown = stop !== null && rows.includes(stop);
  const drawnStop = stopShown ? stop : rows[0];
  const onFocus = (event: FocusEvent<HTMLElement>) => {
    const row = event.target.closest<HTMLElement>('[role="row"]');
    // Beside the rows, as on the account's page, Tab finds them again.
    setInControl(row !== null && event.target !== row);
    if (row !== null) setStop(row.dataset.row ?? null);
  };
  const onBlur = (event: FocusEvent<HTMLElement>) => {
    if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)))
      setInControl(false);
  };
  // The row under the pointer, held inside the area the list scrolls in and beside the list's
  // cards: beyond an edge, the row at that edge.
  const reach = (drag: Drag) => {
    const area = scroller.current?.getBoundingClientRect();
    const list = grid.current?.getBoundingClientRect();
    const y = area === undefined ? drag.y : held(drag.y, area.top, area.bottom);
    const x = list === undefined ? drag.x : held(drag.x, list.left, list.right);
    const key = document.elementFromPoint(x, y)?.closest<HTMLElement>(ROW)?.dataset.row;
    if (key === undefined || key === drag.at) return;
    drag.at = key;
    latest.current.drag(drag.from, key, drag.base);
  };
  const stepOf = (drag: Drag): number => {
    const area = scroller.current;
    if (area === null) return 0;
    return Math.round(edgeDepth(drag.y, area.getBoundingClientRect()) * MOST_PX_A_FRAME);
  };
  const scrollFrame = (drag: Drag) => () => {
    drag.frame = null;
    const step = stepOf(drag);
    const area = scroller.current;
    if (step === 0 || area === null) return;
    area.scrollTop += step;
    reach(drag);
    drag.frame = requestAnimationFrame(scrollFrame(drag));
  };
  // Heard on the window, not captured by the list: a captured pointer's click would land on the
  // list and no longer on the row, whose double click opens it.
  const beginDrag = (drag: Drag) => {
    const move = (event: PointerEvent) => {
      if (event.buttons === 0) {
        end();
        return;
      }
      drag.x = event.clientX;
      drag.y = event.clientY;
      reach(drag);
      if (drag.frame === null && stepOf(drag) !== 0)
        drag.frame = requestAnimationFrame(scrollFrame(drag));
    };
    const end = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      if (drag.frame !== null) cancelAnimationFrame(drag.frame);
      endDrag.current = null;
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
    endDrag.current = end;
  };
  const onPointerDown = (event: ReactPointerEvent<HTMLElement>) => {
    if (event.button !== 0 || !(event.target instanceof Element)) return;
    endDrag.current?.();
    // The room between the rows.
    if (event.target.matches('[role="treegrid"]')) {
      selection.none();
      return;
    }
    // A press of a control is the control's alone, and of a scroll bar inside a row the bar's.
    if (event.target.closest('button, label, [data-scrollbar] > [data-orientation]') !== null)
      return;
    const row = event.target.closest<HTMLElement>(ROW);
    const key = row?.dataset.row;
    if (key === undefined || (row !== null && onWaitingButton(row, event))) return;
    if (event.target.closest('[data-tile]') !== null) {
      selection.tile(key);
      return;
    }
    const ctrl = event.ctrlKey || event.metaKey;
    const shift = event.shiftKey;
    selection.click(key, { ctrl, shift });
    beginDrag({
      from: shift ? (selection.anchor ?? key) : key,
      base: ctrl ? selection.selected : NOTHING,
      at: key,
      x: event.clientX,
      y: event.clientY,
      frame: null,
    });
  };
  // The selection's keys, heard in the list alone: elsewhere each keeps its own meaning.
  const onSelectionKey = (event: KeyboardEvent<HTMLElement>, target: HTMLElement) => {
    const row = target.closest<HTMLElement>(ROW);
    const key = row?.dataset.row;
    if (event.key === ' ' && target === row && key !== undefined) {
      event.preventDefault();
      if (!event.repeat) selection.toggle(key);
    } else if (event.key === 'Escape') {
      selection.none();
    } else if (event.key === 'Delete') {
      if (!event.repeat && selection.selected.size > 0) onAskRemove();
    } else if (event.key.toLowerCase() === 'a' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      selection.all();
    }
  };
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    // A press may move the focus: a held Enter presses once.
    swallowHeldEnter(event);
    if (!(event.target instanceof HTMLElement)) return;
    // ViraUI prevents every key but Tab on a button that does nothing for now, and uses none.
    const unused = event.target.matches('button[aria-disabled="true"]');
    if (event.defaultPrevented && !unused) return;
    if (!WALKS.has(event.key)) {
      onSelectionKey(event, event.target);
      return;
    }
    const extending = event.shiftKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown');
    if (event.altKey || event.ctrlKey || event.metaKey || (event.shiftKey && !extending)) return;
    const from = event.target.closest<HTMLElement>(ROW)?.dataset.row;
    if (from === undefined) return;
    const drawn = [...event.currentTarget.querySelectorAll<HTMLElement>(ROW)];
    const to = moveFrom(event.target, event.key, drawn);
    // Nothing scrolls by the key itself, at either end too.
    event.preventDefault();
    // The focus alone would centre a row out of sight, past rows that were never shown.
    const paging = PAGES.has(event.key);
    to?.focus({ preventScroll: paging });
    if (paging) to?.scrollIntoView({ block: 'nearest' });
    const reached = to?.dataset.row;
    if (extending && reached !== undefined) selection.extend(from, reached);
  };
  return {
    grid,
    isTabStop: (key) => key === drawnStop && !(stopShown && inControl),
    handlers: { onPointerDown, onFocus, onBlur, onKeyDown },
  };
}
