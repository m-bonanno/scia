import type { Download } from '@scia/contracts';
import { DownloadStatus } from '@scia/core';
import type { ReactNode } from 'react';
import { UnmeasuredBar } from '@/components/unmeasured-bar.tsx';
import { FILL } from './bar-fill.ts';
import { Stretches } from './stretches.tsx';

// The file as a line, each connection filling its own stretch of it where that stretch is: the
// picture of what its connections do, however many they are.
export function SegmentBar({ download }: { readonly download: Download }): ReactNode {
  // A stream is measured in time: its pieces on the line of how long it lasts.
  const measure =
    download.timeline === null
      ? { total: download.totalBytes, segments: download.segments, done: download.downloadedBytes }
      : {
          total: download.timeline.totalMs,
          segments: download.timeline.segments,
          done: download.timeline.segments.reduce((sum, piece) => sum + piece.downloaded, 0),
        };
  const { total } = measure;

  if (total === null || total === 0) {
    // A size nobody announced: movement without a measure.
    return (
      <UnmeasuredBar label="Progress" moves={download.status === DownloadStatus.Downloading} />
    );
  }

  return (
    <Stretches
      done={measure.done / total}
      stretches={measure.segments
        // A piece of a stream that lasts no time fills nothing, and two of them, starting at the same
        // moment, would share a key.
        .filter((segment) => segment.end > segment.start)
        .map((segment) => ({
          // A stretch is the range it fills: only one whose range stays moves to its new width. The
          // engine joins a finished range to the next and splits one in two, and a stretch that
          // moved from its old width there would draw less of the file before it drew more (#316).
          id: `${String(segment.start)}-${String(segment.end)}`,
          start: segment.start / total,
          width: segment.downloaded / total,
          fill: FILL[download.status],
        }))}
    />
  );
}
