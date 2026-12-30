import type { Download, Group } from '@scia/contracts';
import { DownloadStatus } from '@scia/core';

export type ListEntry =
  | { kind: 'download'; download: Download }
  | {
      kind: 'group';
      group: Group;
      files: readonly Download[];
      // The files drawn while it is open: every one, but under a search or a kind (#489).
      shown: readonly Download[];
    };

// A group stands where its first file is in the engine's list. A download naming a group the page
// was not told of stays a plain row: never a group with no name.
export function entriesOf(downloads: readonly Download[], groups: readonly Group[]): ListEntry[] {
  const known = new Map(groups.map((group) => [group.id, group]));
  const filesOf = new Map<string, Download[]>();
  const entries: ListEntry[] = [];
  for (const download of downloads) {
    const group = download.group === null ? undefined : known.get(download.group);
    if (group === undefined) {
      entries.push({ kind: 'download', download });
      continue;
    }
    const files = filesOf.get(group.id);
    if (files !== undefined) {
      files.push(download);
      continue;
    }
    const first = [download];
    filesOf.set(group.id, first);
    entries.push({ kind: 'group', group, files: first, shown: first });
  }
  return entries;
}

export const downloadsOf = (entry: ListEntry): readonly Download[] =>
  entry.kind === 'download' ? [entry.download] : entry.files;

export const entryCompleted = (entry: ListEntry): boolean =>
  downloadsOf(entry).every(({ status }) => status === DownloadStatus.Completed);
