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
  // The queued downloads selected, all sent, and how many of them can start at once (#492).
  readonly startNow: { readonly ids: readonly string[]; readonly count: number };
  readonly pause: readonly string[];
  readonly resume: readonly string[];
  readonly retry: ByKind;
  readonly remove: ByKind;
  // Downloads whose bytes a removal throws away: what Remove asks "Delete N unfinished" for.
  readonly unfinished: number;
  // Finished downloads: what the trash action takes, the unfinished ones left as they are (#517).
  readonly trash: readonly string[];
}

// The list as the engine last said it, by id.
export interface LiveRows {
  readonly downloads: ReadonlyMap<string, Pick<Download, 'status'>>;
  readonly magnets: ReadonlyMap<string, Pick<Magnet, 'status'>>;
  readonly bundles: ReadonlyMap<string, Pick<Bundle, 'status'>>;
}

export const countOfKinds = (ids: ByKind): number =>
  ids.downloads.length + ids.magnets.length + ids.bundles.length;

// What failed among the rows shown, as the selection names them (#682).
export function failedKeys(
  shown: ReadonlySet<string>,
  live: Parameters<typeof barActions>[1],
): string[] {
  const { downloads, magnets, bundles } = barActions(shown, live, null).retry;
  return [
    ...downloads.map((id) => `download:${id}`),
    ...magnets.map((id) => `magnet:${id}`),
    ...bundles.map((id) => `bundle:${id}`),
  ];
}

function idsOf(selected: ReadonlySet<string>, kind: string): string[] {
  const prefix = `${kind}:`;
  return [...selected]
    .filter((key) => key.startsWith(prefix))
    .map((key) => key.slice(prefix.length));
}

// `maxConcurrent` is "Downloads at once" as the page last read it, `null` before it has.
export function barActions(
  selected: ReadonlySet<string>,
  live: LiveRows,
  maxConcurrent: number | null,
): BarActions {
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
  const queued = idsWhere(downloads, (status) => status === DownloadStatus.Queued);
  // A selected download that runs is never sent back: it keeps its place out of those made.
  const places =
    maxConcurrent === null
      ? queued.length
      : Math.max(
          0,
          maxConcurrent -
            idsWhere(downloads, (status) => status === DownloadStatus.Downloading).length,
        );
  return {
    total: selected.size,
    start: idsWhere(downloads, (status) => status === DownloadStatus.Ready),
    startNow: { ids: queued, count: Math.min(queued.length, places) },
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
  };
}

// "Start 3 of 5 now": "Start now 3 of 5" reads as broken English.
export function nowLabel(n: number, total: number): string {
  return n === total ? 'Start now' : `Start ${formatCount(n)} of ${formatCount(total)} now`;
}

// "Pause 3 of 5" before the press, when the action leaves some of the selected rows out.
export function actionLabel(word: string, n: number, total: number): string {
  return n === total ? word : `${word} ${formatCount(n)} of ${formatCount(total)}`;
}
