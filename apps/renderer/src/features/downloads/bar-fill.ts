import type { DownloadStatus } from '@scia/core';

// The tone a file's bytes are drawn in, on its own bar and on its group's.
export const FILL: Readonly<Record<DownloadStatus, string>> = {
  ready: 'bg-muted-foreground',
  downloading: 'bg-accent',
  queued: 'bg-muted-foreground',
  paused: 'bg-paused',
  failed: 'bg-destructive',
  completed: 'bg-accent',
};
