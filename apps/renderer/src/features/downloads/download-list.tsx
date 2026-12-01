import type { Bundle, Magnet } from '@scia/contracts';
import type { ReactNode } from 'react';
import { Logo } from '@/app/logo.tsx';
import { type BundleActions, BundleRow } from './bundle-row.tsx';
import { DownloadRow, type RowActions } from './download-row.tsx';
import { Filter } from './filters.ts';
import { type GroupActions, GroupRow } from './group-row.tsx';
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

const noRowRef = (): undefined => undefined;

function placed(rowKey: string, level: 1 | 2, position: number, of: number): RowPlace {
  return { rowKey, level, position, of, tabStop: false, rowRef: noRowRef };
}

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
}: DownloadListProps): ReactNode {
  // A magnet, and a link whose files wait for a choice, are not finished: they are in "All" and
  // "In progress", above the downloads — newest first, as they are. A link waits for the person,
  // so it comes first.
  const waiting = filter !== Filter.Completed;
  const shownBundles = waiting ? [...bundles].reverse() : [];
  const shownMagnets = waiting ? [...magnets].reverse() : [];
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
  return (
    <div className="flex flex-col gap-2">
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
            place={placed(rowKeyOf('download', entry.download.id), 1, entriesFrom + index + 1, of)}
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
  );
}
