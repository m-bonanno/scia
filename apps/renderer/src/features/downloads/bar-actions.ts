import type { Bundle, Download, Magnet } from '@scia/contracts';
import { BundleStatus, canPause, DownloadStatus, isUnfinished, MagnetStatus } from '@scia/core';
import { formatCount } from '@/lib/format.ts';

// Ids by the kind of row they name: each kind is acted on by a request of its own.
export interface ByKind {
  readonly downloads: readonly string[];
  readonly magnets: readonly string[];
  readonly bundles: readonly string[];
}

// What each action of the bar would act on, of the rows selected.
export interface BarActions {
  readonly total: number;
  readonly start: readonly string[];
  readonly pause: readonly string[];
  readonly resume: readonly string[];
  readonly retry: ByKind;
  readonly remove: ByKind;
  // Downloads whose bytes a removal throws away: what Remove asks "Delete N unfinished" for.
  readonly unfinished: number;
  // Finished downloads: what the trash action asks "Move N to trash" for (#491).
  readonly trash: readonly string[];
  // Every selected download: a trash sends the unfinished ones' bytes away with the finished files.
  readonly trashing: readonly string[];
}

// The list as the engine last said it, by id.
export interface LiveRows {
  readonly downloads: ReadonlyMap<string, Pick<Download, 'status'>>;
  readonly magnets: ReadonlyMap<string, Pick<Magnet, 'status'>>;
  readonly bundles: ReadonlyMap<string, Pick<Bundle, 'status'>>;
}

export const countOfKinds = (ids: ByKind): number =>
  ids.downloads.length + ids.magnets.length + ids.bundles.length;

function idsOf(selected: ReadonlySet<string>, kind: string): string[] {
  const prefix = `${kind}:`;
  return [...selected]
    .filter((key) => key.startsWith(prefix))
    .map((key) => key.slice(prefix.length));
}

export function barActions(selected: ReadonlySet<string>, live: LiveRows): BarActions {
  const listed = <Status extends string>(
    kind: string,
    rows: ReadonlyMap<string, { readonly status: Status }>,
  ) =>
    idsOf(selected, kind).flatMap((id) => {
      const row = rows.get(id);
      return row === undefined ? [] : [{ id, status: row.status }];
    });
  const downloads = listed('download', live.downloads);
  const magnets = listed('magnet', live.magnets);
  const bundles = listed('bundle', live.bundles);
  const idsWhere = <Status extends string>(
    rows: readonly { readonly id: string; readonly status: Status }[],
    applies: (status: Status) => boolean,
  ) => rows.filter((row) => applies(row.status)).map((row) => row.id);
  const all = () => true;
  return {
    total: selected.size,
    start: idsWhere(downloads, (status) => status === DownloadStatus.Ready),
    pause: idsWhere(downloads, canPause),
    resume: idsWhere(downloads, (status) => status === DownloadStatus.Paused),
    retry: {
      downloads: idsWhere(downloads, (status) => status === DownloadStatus.Failed),
      magnets: idsWhere(magnets, (status) => status === MagnetStatus.Failed),
      bundles: idsWhere(bundles, (status) => status === BundleStatus.Failed),
    },
    remove: {
      downloads: idsWhere(downloads, all),
      magnets: idsWhere(magnets, all),
      bundles: idsWhere(bundles, all),
    },
    unfinished: idsWhere(downloads, isUnfinished).length,
    trash: idsWhere(downloads, (status) => status === DownloadStatus.Completed),
    trashing: idsWhere(downloads, all),
  };
}

// "Pause 3 of 5" before the press, when the action leaves some of the selected rows out.
export function actionLabel(word: string, n: number, total: number): string {
  return n === total ? word : `${word} ${formatCount(n)} of ${formatCount(total)}`;
}
