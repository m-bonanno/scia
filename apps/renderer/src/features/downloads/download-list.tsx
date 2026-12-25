import type { Bundle, Magnet } from '@scia/contracts';
import { Button, Stack, Surface, Text } from '@viraui/react';
import {
  type FocusEvent,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { swallowHeldEnter } from '@/components/held-enter.ts';
import { Logo } from '@/app/logo.tsx';
import { InGrid } from '@/components/in-grid.ts';
import { aPageFrom } from './a-page.ts';
import { type BundleActions, BundleRow } from './bundle-row.tsx';
import { copyNames, namesByRow, namesOf } from './copied-names.ts';
import { DownloadRow, type RowActions } from './download-row.tsx';
import { emptyState, type Narrowed } from './empty-state.ts';
import { Filter } from './filters.ts';
import { type GroupActions, GroupRow } from './group-row.tsx';
import { handOnTarget, type PlacedRow } from './hand-on.ts';
import type { ListEntry } from './list-entries.ts';
import { type MagnetActions, MagnetRow } from './magnet-row.tsx';
import { type RowPlace, rowKeyOf } from './row-place.ts';
import { shownRows, stateOf } from './selection.ts';
import type { Selection } from './use-selection.ts';

interface DownloadListProps {
  readonly entries: readonly ListEntry[];
  readonly magnets: readonly Magnet[];
  readonly bundles: readonly Bundle[];
  readonly filter: Filter;
  readonly actions: RowActions;
  readonly groupActions: GroupActions;
  // The groups open now, by id.
  readonly expanded: ReadonlySet<string>;
  readonly onToggle: (groupId: string) => void;
  readonly magnetActions: MagnetActions;
  readonly bundleActions: BundleActions;
  // The last row left under the focus: the focus goes on from the list.
  readonly onEmptied: () => void;
  // The items selected, by row key — a group is drawn from its files' — and the gestures on them.
  readonly selection: Selection;
  // Delete with rows selected: the bar's Remove asks, and the focus goes to it.
  readonly onAskRemove: () => void;
  // Ctrl/Cmd+C with rows selected put this many names on the clipboard.
  readonly onCopied: (lines: number) => void;
  // The area the list scrolls in, which a drag by its edge scrolls.
  readonly scroller: RefObject<HTMLElement | null>;
  // What narrows it besides the filter (#489): an empty list says it, and how to undo it.
  readonly narrowed: Narrowed;
  readonly onClearSearch: () => void;
  readonly onShowAllKinds: () => void;
}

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

const NOTHING: ReadonlySet<string> = new Set();

const PAGES = new Set(['PageUp', 'PageDown']);
const WALKS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', ...PAGES]);

// As the page opens it draws these at once, more than a window shows, and the rest right after: 500
// rows take ViraUI half a second (#560).
const FIRST_DRAWN = 40;

export function DownloadList({
  entries,
  magnets,
  bundles,
  filter,
  actions,
  groupActions,
  expanded,
  onToggle,
  magnetActions,
  bundleActions,
  onEmptied,
  narrowed,
  onClearSearch,
  onShowAllKinds,
  selection,
  onAskRemove,
  onCopied,
  scroller,
}: DownloadListProps): ReactNode {
  // The row Tab lands on: the one last focused, and whether the focus is on one of its controls,
  // from which Shift+Tab must leave the list rather than land on the row itself.
  const [stop, setStop] = useState<string | null>(null);
  const [inControl, setInControl] = useState(false);
  // A magnet, and a link whose files wait for a choice, are not finished: they are in "All" and
  // "In progress", above the downloads — newest first, as they are. A link waits for the person,
  // so it comes first.
  const waiting = filter !== Filter.Completed;
  const shownBundles = waiting ? [...bundles].reverse() : [];
  const shownMagnets = waiting ? [...magnets].reverse() : [];
  const drawn = shownRows({ bundles, magnets, entries, expanded, filter });
  const rowsByKey = new Map(drawn.map((row) => [row.key, row]));
  // The rows never drawn before play their arrival. A link pasted under another filter or a search is
  // one of them too: the row is first drawn as both are cleared.
  const showing = `${filter} ${narrowed.kind ?? ''} ${narrowed.text}`;
  const [seen, setSeen] = useState(() => {
    const keys = new Set(rowsByKey.keys());
    return { showing, known: keys, arrived: new Set([...keys].slice(0, FIRST_DRAWN)) };
  });
  const arriving = drawn.filter((row) => !seen.known.has(row.key)).map((row) => row.key);
  if (arriving.length > 0 || showing !== seen.showing)
    setSeen({ showing, known: new Set([...seen.known, ...arriving]), arrived: new Set(arriving) });
  // Not a deferred value: each change of the list, four a second while anything downloads, would
  // start its drawing over.
  const [opened, setOpened] = useState(entries.length <= FIRST_DRAWN);
  useEffect(() => {
    if (opened) return undefined;
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        setOpened(true);
      });
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [opened]);
  const grid = useRef<HTMLElement>(null);
  // The row the focus was in as it left, read before it is taken out of the page.
  const leaving = useRef<string | null>(null);
  const rowRef = useCallback((node: HTMLElement | null) => {
    if (node === null) return undefined;
    return () => {
      if (node.contains(document.activeElement)) leaving.current = node.dataset.row ?? null;
    };
  }, []);
  // The rows drawn last, from which the one now in the place of a row that left is found.
  const previous = useRef<readonly PlacedRow[]>(drawn);
  useLayoutEffect(() => {
    const left = leaving.current;
    leaving.current = null;
    const before = previous.current;
    previous.current = drawn;
    // Only a focus that went nowhere since is handed on.
    if (
      left === null ||
      (document.activeElement !== null && document.activeElement !== document.body)
    )
      return;
    const target = handOnTarget(before, drawn, left);
    if (target === 'emptied') onEmptied();
    else grid.current?.querySelector<HTMLElement>(`[data-row="${CSS.escape(target)}"]`)?.focus();
  });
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
  if (entries.length === 0 && shownMagnets.length === 0 && shownBundles.length === 0) {
    const { title, hint, action } = emptyState({ filter, ...narrowed });
    return (
      <Stack hAlign="center" rowGap="m" hPadding="l" vPadding={['4xl', 0]}>
        <Surface color={1} radius="m" hPadding="m" vPadding="m">
          <Logo size={26} />
        </Surface>
        <Stack hAlign="center" rowGap="s" fullWidth>
          <Text weight={500} align="center" maxWidth="100%">
            {title}
          </Text>
          {hint !== null && (
            <Text size="s" tone="muted" align="center" maxWidth="20rem">
              {hint}
            </Text>
          )}
        </Stack>
        {action !== null && (
          <Button
            size="s"
            variant="secondary"
            onClick={action === 'clear-search' ? onClearSearch : onShowAllKinds}
          >
            {action === 'clear-search' ? 'Clear search' : 'Show all kinds'}
          </Button>
        )}
      </Stack>
    );
  }
  // Bundles, magnets and entries are counted together, in the order drawn.
  const of = shownBundles.length + shownMagnets.length + entries.length;
  const magnetsFrom = shownBundles.length;
  const entriesFrom = magnetsFrom + shownMagnets.length;
  const shownKeys = drawn.map((row) => row.key);
  // A row that leaves under its focused control blurs nothing: the first row then takes the stop
  // whole, or Tab would pass the list by.
  const stopShown = stop !== null && shownKeys.includes(stop);
  const drawnStop = stopShown ? stop : shownKeys[0];
  const placed = (rowKey: string, level: 1 | 2, position: number, of: number): RowPlace => {
    const row = rowsByKey.get(rowKey);
    return {
      rowKey,
      level,
      position,
      of,
      tabStop: rowKey === drawnStop && !(stopShown && inControl),
      selected: row === undefined ? 'none' : stateOf(row, selection.selected),
      anySelected: selection.selected.size > 0,
      arrives: seen.arrived.has(rowKey),
      rowRef,
    };
  };
  const onFocus = (event: FocusEvent<HTMLElement>) => {
    const row = event.target.closest<HTMLElement>('[role="row"]');
    if (row === null) return;
    setStop(row.dataset.row ?? null);
    setInControl(event.target !== row);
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
    if (event.target === event.currentTarget) {
      selection.none();
      return;
    }
    // A press of a control is the control's alone, and of a scroll bar inside a row the bar's.
    if (event.target.closest('button, label, [data-scrollbar] > [data-orientation]') !== null)
      return;
    const key = event.target.closest<HTMLElement>(ROW)?.dataset.row;
    if (key === undefined) return;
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
    if (event.defaultPrevented || !(event.target instanceof HTMLElement)) return;
    if (!WALKS.has(event.key)) {
      onSelectionKey(event, event.target);
      return;
    }
    const extending = event.shiftKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown');
    if (event.altKey || event.ctrlKey || event.metaKey || (event.shiftKey && !extending)) return;
    const rows = [...event.currentTarget.querySelectorAll<HTMLElement>(ROW)];
    const to = moveFrom(event.target, event.key, rows);
    // Nothing scrolls by the key itself, at either end too.
    event.preventDefault();
    // The focus alone would centre a row out of sight, past rows that were never shown.
    const paging = PAGES.has(event.key);
    to?.focus({ preventScroll: paging });
    if (paging) to?.scrollIntoView({ block: 'nearest' });
    const from = event.target.closest<HTMLElement>(ROW)?.dataset.row;
    const reached = to?.dataset.row;
    if (extending && from !== undefined && reached !== undefined) selection.extend(from, reached);
  };
  return (
    <InGrid value={true}>
      <Stack
        ref={grid}
        role="treegrid"
        aria-label="Downloads"
        aria-multiselectable="true"
        rowGap="s"
        onPointerDown={onPointerDown}
        onFocus={onFocus}
        onBlur={onBlur}
        onKeyDown={onKeyDown}
        onCopy={(event) => {
          copyNames(
            event,
            namesOf(drawn, selection.selected, namesByRow({ entries, magnets, bundles })),
            onCopied,
          );
        }}
      >
        {shownBundles.map((bundle, index) => (
          <BundleRow
            key={bundle.id}
            place={placed(rowKeyOf('bundle', bundle.id), 1, index + 1, of)}
            bundle={bundle}
            actions={bundleActions}
          />
        ))}
        {shownMagnets.map((magnet, index) => (
          <MagnetRow
            key={magnet.id}
            place={placed(rowKeyOf('magnet', magnet.id), 1, magnetsFrom + index + 1, of)}
            magnet={magnet}
            actions={magnetActions}
          />
        ))}
        {(opened ? entries : entries.slice(0, FIRST_DRAWN)).map((entry, index) =>
          entry.kind === 'download' ? (
            <DownloadRow
              key={entry.download.id}
              place={placed(
                rowKeyOf('download', entry.download.id),
                1,
                entriesFrom + index + 1,
                of,
              )}
              download={entry.download}
              actions={actions}
            />
          ) : (
            <GroupRow
              key={entry.group.id}
              place={placed(rowKeyOf('group', entry.group.id), 1, entriesFrom + index + 1, of)}
              placeOfFile={(file, position) =>
                placed(rowKeyOf('download', file.id), 2, position, entry.shown.length)
              }
              group={entry.group}
              files={entry.files}
              shown={entry.shown}
              expanded={expanded.has(entry.group.id)}
              onToggle={() => {
                onToggle(entry.group.id);
              }}
              actions={groupActions}
              rowActions={actions}
            />
          ),
        )}
      </Stack>
    </InGrid>
  );
}
