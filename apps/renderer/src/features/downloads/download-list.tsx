import type { Bundle, LinkPlace, Magnet } from '@scia/contracts';
import { Button, Stack, Surface, Text } from '@viraui/react';
import {
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { Logo } from '@/app/logo.tsx';
import { InGrid } from '@/components/in-grid.ts';
import { type BundleActions, BundleRow } from './bundle-row.tsx';
import { copyNames, namesByRow, namesOf } from './copied-names.ts';
import { DownloadRow, type RowActions } from './download-row.tsx';
import { emptyState, type Narrowed } from './empty-state.ts';
import { Filter } from './filters.ts';
import { type GroupActions, GroupRow } from './group-row.tsx';
import { handOnTarget, type PlacedRow } from './hand-on.ts';
import { downloadsOf, type ListEntry } from './list-entries.ts';
import { type MagnetActions, MagnetRow } from './magnet-row.tsx';
import { useRowMenu } from './row-menu.tsx';
import { type RowPlace, rowKeyOf } from './row-place.ts';
import { shownRows, stateOf } from './selection.ts';
import { useRowGrid } from './use-row-grid.ts';
import type { Selection } from './use-selection.ts';

interface DownloadListProps {
  readonly entries: readonly ListEntry[];
  readonly magnets: readonly Magnet[];
  readonly bundles: readonly Bundle[];
  readonly filter: Filter;
  // The site that is on (#900), whose rows alone are given.
  readonly site?: LinkPlace | null;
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
  readonly takesMagnets: boolean;
  readonly onClearSearch: () => void;
  readonly onShowAllKinds: () => void;
}

// As the page opens it draws these at once, more than a window shows, and the rest right after: 500
// rows take ViraUI half a second (#560).
const FIRST_DRAWN = 40;

export function DownloadList({
  entries,
  magnets,
  bundles,
  filter,
  site = null,
  actions,
  groupActions,
  expanded,
  onToggle,
  magnetActions,
  bundleActions,
  onEmptied,
  narrowed,
  takesMagnets,
  onClearSearch,
  onShowAllKinds,
  selection,
  onAskRemove,
  onCopied,
  scroller,
}: DownloadListProps): ReactNode {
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
  const showing = `${filter} ${site ?? ''} ${narrowed.kind ?? ''} ${narrowed.text}`;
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
  const {
    grid,
    isTabStop,
    handlers: gestures,
  } = useRowGrid({ rows: drawn.map((row) => row.key), selection, onAskRemove, scroller });
  const { onContextMenu, menu } = useRowMenu(entries.flatMap(downloadsOf), actions);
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
    const { title, hint, action } = emptyState({ filter, takesMagnets, ...narrowed });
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
  const placed = (rowKey: string, level: 1 | 2, position: number, of: number): RowPlace => {
    const row = rowsByKey.get(rowKey);
    return {
      rowKey,
      level,
      position,
      of,
      tabStop: isTabStop(rowKey),
      selected: row === undefined ? 'none' : stateOf(row, selection.selected),
      anySelected: selection.selected.size > 0,
      arrives: seen.arrived.has(rowKey),
      rowRef,
    };
  };
  return (
    <InGrid value={true}>
      <Stack
        ref={grid}
        role="treegrid"
        aria-label="Downloads"
        aria-multiselectable="true"
        rowGap="s"
        {...gestures}
        onContextMenu={onContextMenu}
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
      {menu}
    </InGrid>
  );
}
