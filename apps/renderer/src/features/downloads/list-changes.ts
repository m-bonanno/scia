import type { Bundle, Download, Group, Magnet } from '@scia/contracts';
import { BundleStatus, DownloadStatus, MagnetStatus } from '@scia/core';
import { countOf } from './selection-status.ts';
import { shownName } from './shown-name.ts';

export interface Lists {
  readonly downloads: readonly Download[];
  readonly magnets: readonly Magnet[];
  readonly bundles: readonly Bundle[];
  readonly groups: readonly Group[];
}

interface NamedRow {
  readonly id: string;
  readonly name: string;
}

export interface Changes {
  readonly failed: {
    readonly downloads: readonly NamedRow[];
    readonly magnets: readonly NamedRow[];
    readonly links: readonly NamedRow[];
  };
  // Their ids.
  readonly added: readonly string[];
  // The ids of the rows the engine put failed downloads in the place of: a link that gave one file,
  // under an id of its own.
  readonly failedInstead: readonly string[];
  readonly choosing: readonly { readonly name: string; readonly files: number }[];
  readonly magnetsReady: readonly string[];
  readonly completed: readonly string[];
}

export const NO_CHANGES: Changes = {
  failed: { downloads: [], magnets: [], links: [] },
  added: [],
  failedInstead: [],
  choosing: [],
  magnetsReady: [],
  completed: [],
};

const isNew = <T extends { readonly id: string }>(row: T, before: ReadonlyMap<string, T>) =>
  !before.has(row.id);

const byId = <T extends { readonly id: string }>(rows: readonly T[]): Map<string, T> =>
  new Map(rows.map((row) => [row.id, row]));

// Whether `row` reached `status` between the two lists: arrived in it, or moved into it.
const reached = <T extends { readonly id: string; readonly status: string }>(
  row: T,
  before: ReadonlyMap<string, T>,
  status: string,
) => row.status === status && before.get(row.id)?.status !== status;

const allCompleted = (files: readonly Download[]) =>
  files.length > 0 && files.every((file) => file.status === DownloadStatus.Completed);

// What changed in the list between two of the engine's lists that a person waits on (#336). A row
// the person removed is in `removed`: its leaving is theirs, and says nothing.
export function changesBetween(before: Lists, after: Lists, removed: ReadonlySet<string>): Changes {
  const downloadsBefore = byId(before.downloads);
  const magnetsBefore = byId(before.magnets);
  const bundlesBefore = byId(before.bundles);
  const magnetsAfter = byId(after.magnets);
  const bundlesAfter = byId(after.bundles);
  const filesOfMagnets = after.downloads.filter(
    (download) => download.accountMagnet !== null && isNew(download, downloadsBefore),
  );
  const magnetsWithFiles = new Set(filesOfMagnets.map((download) => download.accountMagnet));
  const magnetsKnown = new Set(before.magnets.map((magnet) => magnet.accountMagnet));
  // One the service had at once was in no list with the service's id: its files alone carry it.
  const unknownArrived = [...magnetsWithFiles].some((id) => !magnetsKnown.has(id));
  const magnetsReady = before.magnets.filter(
    (magnet) =>
      !magnetsAfter.has(magnet.id) &&
      !removed.has(magnet.id) &&
      (magnet.accountMagnet === null
        ? unknownArrived && magnet.status !== MagnetStatus.Failed
        : magnetsWithFiles.has(magnet.accountMagnet)),
  );
  // A magnet that was in the list is not added again by its file; one of a single file that the
  // list never showed is added now.
  const isOfAListedMagnet = ({ accountMagnet }: Download) =>
    accountMagnet !== null &&
    (magnetsKnown.has(accountMagnet) ||
      magnetsReady.some((magnet) => magnet.accountMagnet === null));
  // The engine makes a link's files and takes it off the list in one step: the downloads that
  // arrive with it are its files, not links added.
  const linksLeft = before.bundles.filter(
    (bundle) => !bundlesAfter.has(bundle.id) && !removed.has(bundle.id),
  );
  // The engine puts a row in a download's place in one step: a ready download started becomes the
  // link it opens into, an album or a post of one file becomes that file. One the person removed
  // was put in nothing's place.
  const downloadsAfter = byId(after.downloads);
  const downloadsReplaced = before.downloads.filter(
    (download) => !downloadsAfter.has(download.id) && !removed.has(download.id),
  );
  const aDownloadReplaced = downloadsReplaced.length > 0;
  const downloadsArrived = after.downloads.filter((download) => isNew(download, downloadsBefore));
  const onlyFailuresArrived =
    downloadsArrived.length > 0 &&
    downloadsArrived.every((download) => download.status === DownloadStatus.Failed);
  // A row that arrives failed is said failed, and that is enough.
  const arrived = <T extends { readonly id: string; readonly status: string }>(
    rows: readonly T[],
    before: ReadonlyMap<string, T>,
    failed: string,
  ) => rows.filter((row) => isNew(row, before) && row.status !== failed);
  const added = [
    ...arrived(after.magnets, magnetsBefore, MagnetStatus.Failed),
    ...(aDownloadReplaced ? [] : arrived(after.bundles, bundlesBefore, BundleStatus.Failed)),
    ...(linksLeft.length > 0 || aDownloadReplaced
      ? []
      : arrived(after.downloads, downloadsBefore, DownloadStatus.Failed).filter(
          // Several files of a magnet are its own; those of a page were links (#940).
          (download) =>
            (download.group === null || download.accountMagnet === null) &&
            !isOfAListedMagnet(download),
        )),
  ].map((row) => row.id);
  const filesOf = (downloads: readonly Download[], group: string) =>
    downloads.filter((download) => download.group === group);
  const groupsCompleted = after.groups
    .filter((group) => before.groups.some((was) => was.id === group.id))
    .filter(
      (group) =>
        allCompleted(filesOf(after.downloads, group.id)) &&
        !allCompleted(filesOf(before.downloads, group.id)) &&
        // A file of it completed now: one removed by the person completes nothing.
        filesOf(after.downloads, group.id).some((download) =>
          reached(download, downloadsBefore, DownloadStatus.Completed),
        ),
    )
    .map((group) => group.name);
  return {
    failed: {
      downloads: after.downloads
        .filter((download) => reached(download, downloadsBefore, DownloadStatus.Failed))
        .map((download) => ({ id: download.id, name: shownName(download) })),
      magnets: after.magnets
        .filter((magnet) => reached(magnet, magnetsBefore, MagnetStatus.Failed))
        .map(({ id, name }) => ({ id, name })),
      links: after.bundles
        .filter((bundle) => reached(bundle, bundlesBefore, BundleStatus.Failed))
        .map(({ id, name }) => ({ id, name })),
    },
    added,
    failedInstead: onlyFailuresArrived
      ? [...linksLeft, ...downloadsReplaced].map((row) => row.id)
      : [],
    choosing: after.bundles
      .filter((bundle) => reached(bundle, bundlesBefore, BundleStatus.Choosing))
      .map((bundle) => ({ name: bundle.name, files: bundle.files.length })),
    magnetsReady: magnetsReady.map((magnet) => magnet.name),
    completed: [
      ...after.downloads
        .filter(
          (download) =>
            download.group === null &&
            downloadsBefore.has(download.id) &&
            reached(download, downloadsBefore, DownloadStatus.Completed),
        )
        .map(shownName),
      ...groupsCompleted,
    ],
  };
}

export function mergeChanges(a: Changes, b: Changes): Changes {
  const { downloads, magnets, links } = b.failed;
  const failedNow = new Set([
    ...[...downloads, ...magnets, ...links].map((row) => row.id),
    ...b.failedInstead,
  ]);
  return {
    failed: {
      downloads: [...a.failed.downloads, ...b.failed.downloads],
      magnets: [...a.failed.magnets, ...b.failed.magnets],
      links: [...a.failed.links, ...b.failed.links],
    },
    // One that arrived and failed since is said failed, as one that arrives failed is.
    added: [...a.added.filter((id) => !failedNow.has(id)), ...b.added],
    failedInstead: [...a.failedInstead, ...b.failedInstead],
    choosing: [...a.choosing, ...b.choosing],
    magnetsReady: [...a.magnetsReady, ...b.magnetsReady],
    completed: [...a.completed, ...b.completed],
  };
}

// One named, else counted.
const oneOrCount = (
  names: readonly string[],
  one: (name: string) => string,
  several: (count: number) => string,
): string | null => {
  const [first] = names;
  if (first === undefined) return null;
  return names.length === 1 ? one(first) : several(names.length);
};

// One utterance for a batch, the fact first and the name last, no reason: the row's line has it.
export function listSentence(changes: Changes): string | null {
  const { failed, added, choosing, magnetsReady, completed } = changes;
  const namesOf = (rows: readonly NamedRow[]) => rows.map((row) => row.name);
  const sentences = [
    oneOrCount(
      namesOf(failed.downloads),
      (name) => `Download failed: ${name}.`,
      (n) => `${countOf(n, 'download')} failed.`,
    ),
    oneOrCount(
      namesOf(failed.magnets),
      (name) => `Magnet failed: ${name}.`,
      (n) => `${countOf(n, 'magnet')} failed.`,
    ),
    oneOrCount(
      namesOf(failed.links),
      (name) => `Link failed: ${name}.`,
      (n) => `${countOf(n, 'link')} failed.`,
    ),
    added.length === 0 ? null : `Added ${countOf(added.length, 'link')}.`,
    choosing.length === 1 && choosing[0] !== undefined
      ? `${countOf(choosing[0].files, 'file')} to choose from: ${choosing[0].name}.`
      : choosing.length > 1
        ? `${countOf(choosing.length, 'link')} have files to choose from.`
        : null,
    oneOrCount(
      magnetsReady,
      (name) => `Magnet ready: ${name}. Its files are in the list.`,
      (n) => `${countOf(n, 'magnet')} ready. Their files are in the list.`,
    ),
    oneOrCount(
      completed,
      (name) => `Completed: ${name}.`,
      (n) => `${countOf(n, 'download')} completed.`,
    ),
  ].filter((sentence) => sentence !== null);
  return sentences.length === 0 ? null : sentences.join(' ');
}
