import type { Bundle, Magnet } from '@scia/contracts';
import {
  type FocusEvent,
  type KeyboardEvent,
  type ReactNode,
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { swallowHeldEnter } from '@/components/held-enter.ts';
import { Logo } from '@/app/logo.tsx';
import { InGrid } from '@/components/in-grid.ts';
import { type BundleActions, BundleRow } from './bundle-row.tsx';
import { DownloadRow, type RowActions } from './download-row.tsx';
import { Filter } from './filters.ts';
import { type GroupActions, GroupRow } from './group-row.tsx';
import { handOnTarget, type PlacedRow } from './hand-on.ts';
import type { ListEntry } from './list-entries.ts';
import { type MagnetActions, MagnetRow } from './magnet-row.tsx';
import { type RowPlace, rowKeyOf } from './row-place.ts';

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
}

const EMPTY: Readonly<Record<Filter, { readonly title: string; readonly hint: string }>> = {
  all: {
    title: 'No downloads',
    hint: 'Paste a link above, or press Ctrl+V anywhere in the window.',
  },
  active: { title: 'Nothing in progress', hint: 'Downloads you add show up here.' },
  // True before anything completed and after "Clear completed", whose files stay on the disk.
  completed: {
    title: 'No completed downloads',
    hint: 'Downloads show up here once they complete.',
  },
};

const ROW = '[role="row"]';

// A row's own controls, in the order drawn: an open group's files are beside its row, not in it.
const controlsOf = (row: Element): HTMLElement[] => [
  ...row.querySelectorAll<HTMLElement>('button, input'),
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

const WALKS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End']);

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
  const drawn: PlacedRow[] = [
    ...shownBundles.map((bundle) => ({ key: rowKeyOf('bundle', bundle.id), parent: null })),
    ...shownMagnets.map((magnet) => ({ key: rowKeyOf('magnet', magnet.id), parent: null })),
    ...entries.flatMap((entry): PlacedRow[] => {
      if (entry.kind === 'download') {
        return [{ key: rowKeyOf('download', entry.download.id), parent: null }];
      }
      const group = rowKeyOf('group', entry.group.id);
      const files = expanded.has(entry.group.id) ? entry.files : [];
      return [
        { key: group, parent: null },
        ...files.map((file) => ({ key: rowKeyOf('download', file.id), parent: group })),
      ];
    }),
  ];
  const grid = useRef<HTMLDivElement>(null);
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
  if (entries.length === 0 && shownMagnets.length === 0 && shownBundles.length === 0) {
    const { title, hint } = EMPTY[filter];
    return (
      <div className="flex flex-col items-center gap-2 px-6 pt-20 text-center">
        <div className="mb-2 flex size-14 items-center justify-center rounded-2xl bg-surface">
          <Logo size={26} />
        </div>
        <p className="font-medium">{title}</p>
        <p className="max-w-xs text-sm text-muted-foreground">{hint}</p>
      </div>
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
  const placed = (rowKey: string, level: 1 | 2, position: number, of: number): RowPlace => ({
    rowKey,
    level,
    position,
    of,
    tabStop: rowKey === drawnStop && !(stopShown && inControl),
    rowRef,
  });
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
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    // A press may move the focus: a held Enter presses once.
    swallowHeldEnter(event);
    if (event.defaultPrevented || !WALKS.has(event.key)) return;
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (!(event.target instanceof HTMLElement)) return;
    const rows = [...event.currentTarget.querySelectorAll<HTMLElement>(ROW)];
    const to = moveFrom(event.target, event.key, rows);
    // Nothing scrolls by the key itself, at either end too.
    event.preventDefault();
    to?.focus();
  };
  return (
    <InGrid value={true}>
      <div
        ref={grid}
        role="treegrid"
        aria-label="Downloads"
        className="flex flex-col gap-2"
        onFocus={onFocus}
        onBlur={onBlur}
        onKeyDown={onKeyDown}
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
        {entries.map((entry, index) =>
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
                placed(rowKeyOf('download', file.id), 2, position, entry.files.length)
              }
              group={entry.group}
              files={entry.files}
              expanded={expanded.has(entry.group.id)}
              onToggle={() => {
                onToggle(entry.group.id);
              }}
              actions={groupActions}
              rowActions={actions}
            />
          ),
        )}
      </div>
    </InGrid>
  );
}
