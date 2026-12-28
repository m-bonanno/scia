import { API_PREFIX, type Download, downloadListSchema } from '@scia/contracts';
import { DownloadStatus } from '@scia/core';
import type { EngineAccess } from './engine-access.ts';

export interface DownloadActivity {
  readonly downloading: number;
  readonly queued: number;
}

// What the engine answers when it is asked.
export interface AskedActivity extends DownloadActivity {
  // Everything was paused at once, and something waits for "Resume all" (#648): a download paused
  // by its own row alone does not count.
  readonly awaitsResume: boolean;
}

// What still needs Scia to be running. A paused, failed or ready download waits for the person,
// not for the app.
export function unfinished(activity: DownloadActivity): number {
  return activity.downloading + activity.queued;
}

// The same count, from a list main already has.
export function activityOf(downloads: readonly Download[]): DownloadActivity {
  const count = (status: DownloadStatus) =>
    downloads.filter((download) => download.status === status).length;
  return { downloading: count(DownloadStatus.Downloading), queued: count(DownloadStatus.Queued) };
}

// Asked of the engine when main needs it (the window closing, the pointer on the tray icon),
// never on a timer. Rejects when the engine refuses, answers something else, or says nothing
// within `limitMs`: an engine can be alive and silent, and whoever asked must not wait on it.
export async function downloadActivity(
  engine: EngineAccess,
  limitMs: number,
): Promise<AskedActivity> {
  const response = await engine.fetch(`${engine.origin}${API_PREFIX}/downloads`, {
    headers: { authorization: `Bearer ${engine.apiToken}` },
    signal: AbortSignal.timeout(limitMs),
  });
  if (!response.ok) throw new Error('The engine did not list its downloads.');
  const { data, paused } = downloadListSchema.parse(await response.json());
  return {
    ...activityOf(data),
    awaitsResume: paused && data.some((download) => download.status === DownloadStatus.Paused),
  };
}
