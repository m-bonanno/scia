import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DownloadStatus } from '@scia/core';
import type { Profile } from './scia.ts';

const KIB = 1024;

export interface KeptRow {
  readonly url: string;
  readonly fileName: string;
  readonly title?: string | null;
  // Ready if absent. One that runs would ask its address as Scia starts.
  readonly status?:
    typeof DownloadStatus.Ready | typeof DownloadStatus.Paused | typeof DownloadStatus.Completed;
  // Of a row whose link is a page: the video it plays, as `state.json` holds it.
  readonly video?: object;
}

// A list the engine kept before the start, the oldest row first, without the keys that versions
// after it added. Nothing here is started by itself, so no address here is asked: they may be real
// sites', unless the spec resumes the row.
export async function keptRows(profile: Profile, rows: readonly KeptRow[]): Promise<void> {
  await mkdir(join(profile.path, 'engine'), { recursive: true });
  await writeFile(
    join(profile.path, 'engine', 'state.json'),
    JSON.stringify({
      version: 1,
      settings: {
        maxConcurrentDownloads: 3,
        connectionsPerDownload: 8,
        downloadDirectory: profile.downloads,
      },
      downloads: rows.map(
        ({ url, fileName, title = null, status = DownloadStatus.Ready, video }, index) => {
          const createdAt = new Date(Date.UTC(2026, 10, 23, 10, 0, index)).toISOString();
          const completed = status === DownloadStatus.Completed;
          return {
            id: `kept-${String(index)}`,
            url,
            referrer: null,
            directory: profile.downloads,
            fileName,
            title,
            named: false,
            status,
            totalBytes: completed ? KIB : null,
            resumable: false,
            validator: null,
            segments: [],
            downloadedBytes: completed ? KIB : 0,
            failure: null,
            failureStatus: null,
            via: null,
            unlockedUrl: null,
            video: video ?? null,
            fromPage: video !== undefined,
            timeline: null,
            nameKept: false,
            group: null,
            createdAt,
            completedAt: completed ? createdAt : null,
          };
        },
      ),
    }),
  );
}
