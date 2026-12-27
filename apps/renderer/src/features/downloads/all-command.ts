import type { Download, Magnet } from '@scia/contracts';
import { canPause, DownloadStatus, MagnetStatus } from '@scia/core';

export const AllCommand = { Pause: 'pause', Resume: 'resume' } as const;
export type AllCommand = (typeof AllCommand)[keyof typeof AllCommand];

// What one press does to the whole list (#648). While Scia is paused it is the way out, also with
// nothing in the list. A magnet still being fetched would start its files when it is ready.
export function allCommand({
  paused,
  downloads,
  magnets,
}: {
  readonly paused: boolean;
  readonly downloads: readonly Pick<Download, 'status'>[];
  readonly magnets: readonly Pick<Magnet, 'status'>[];
}): AllCommand | undefined {
  if (paused) return AllCommand.Resume;
  if (
    downloads.some((download) => canPause(download.status)) ||
    magnets.some((magnet) => magnet.status !== MagnetStatus.Failed)
  ) {
    return AllCommand.Pause;
  }
  return downloads.some((download) => download.status === DownloadStatus.Paused)
    ? AllCommand.Resume
    : undefined;
}
