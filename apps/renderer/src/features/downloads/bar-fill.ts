import type { DownloadStatus } from '@scia/core';

// The tone a file's bytes are drawn in, on its own bar and on its group's.
export const FILL: Readonly<Record<DownloadStatus, string>> = {
  ready: 'var(--muted-foreground)',
  downloading: 'var(--accent)',
  queued: 'var(--muted-foreground)',
  paused: 'var(--paused)',
  failed: 'var(--destructive)',
  completed: 'var(--accent)',
};
