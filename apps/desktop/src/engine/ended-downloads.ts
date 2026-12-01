import type { Download, Group } from '@scia/contracts';
import { DownloadStatus } from '@scia/core';

export const Ending = { Completed: 'completed', Failed: 'failed' } as const;
export type Ending = (typeof Ending)[keyof typeof Ending];

// A download that has just ended, as a notification names it.
export interface Ended {
  readonly id: string;
  // The name its row shows: a video's page whose file is not named yet by its title (#285).
  readonly fileName: string;
  readonly ending: Ending;
  // A group of files is said once, when its last file has ended (#214); null for a download.
  readonly files: { readonly count: number; readonly failed: number } | null;
}

function endingOf(status: DownloadStatus): Ending | undefined {
  if (status === DownloadStatus.Completed) return Ending.Completed;
  if (status === DownloadStatus.Failed) return Ending.Failed;
  return undefined;
}

// Follows the engine's list from one look to the next and names what ended in between. What
// had already ended at the first look is old news: only what ends while Scia runs is said. It
// is kept across an engine that restarts, whose list is the same downloads.
//
// Its limit: an end is told from the one before only by a list in between that shows the
// download as something else. A download that failed, was tried again and failed again before
// the engine sent such a list — the engine sends one every quarter of a second while anything
// runs — is seen as having failed once. The engine would have to say when a download ended.
export class EndedDownloads {
  #statuses: ReadonlyMap<string, DownloadStatus> | undefined;

  seen(downloads: readonly Download[], groups: readonly Group[]): Ended[] {
    const before = this.#statuses;
    this.#statuses = new Map(downloads.map((download) => [download.id, download.status]));
    if (before === undefined) return [];
    // A pause, a removal and a wait in the queue are the person's doing, or no end at all.
    const endedNow = (download: Download) =>
      endingOf(download.status) !== undefined && before.get(download.id) !== download.status;
    const grouped = new Set(groups.map((group) => group.id));
    const alone = downloads.flatMap((download): Ended[] => {
      const ending = endingOf(download.status);
      if (ending === undefined || !endedNow(download)) return [];
      if (download.group !== null && grouped.has(download.group)) return [];
      return [
        { id: download.id, fileName: download.title ?? download.fileName, ending, files: null },
      ];
    });
    return [...groupsEnded(downloads, groups, endedNow), ...alone];
  }
}

// A group has ended when every file of it has, and one of them did since the last look: a removal
// that leaves only ended files ends nothing.
function groupsEnded(
  downloads: readonly Download[],
  groups: readonly Group[],
  endedNow: (download: Download) => boolean,
): Ended[] {
  return groups.flatMap((group): Ended[] => {
    const files = downloads.filter((download) => download.group === group.id);
    if (files.length === 0) return [];
    if (!files.every((file) => endingOf(file.status) !== undefined)) return [];
    if (!files.some(endedNow)) return [];
    const failed = files.filter((file) => file.status === DownloadStatus.Failed).length;
    return [
      {
        id: group.id,
        fileName: group.name,
        ending: failed > 0 ? Ending.Failed : Ending.Completed,
        files: { count: files.length, failed },
      },
    ];
  });
}
