import type { Download } from '@scia/contracts';
import { DownloadStatus } from '@scia/core';
import type { ReactNode } from 'react';
import { UnmeasuredBar } from '@/components/unmeasured-bar.tsx';
import { FILL } from './bar-fill.ts';

// The file as a line, each connection filling its own stretch of it where that stretch is: the
// picture of what "eight connections" means.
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
    <div
      className="stretches"
      role="progressbar"
      aria-label="Progress"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.floor((measure.done / total) * 100)}
    >
      {measure.segments
        // A piece of a stream that lasts no time fills nothing, and two of them, starting at the same
        // moment, would share a key.
        .filter((segment) => segment.end > segment.start)
        .map((segment) => (
          <div
            // A stretch is the range it fills: only one whose range stays moves to its new width. The
            // engine joins a finished range to the next and splits one in two, and a stretch that
            // moved from its old width there would draw less of the file before it drew more (#316).
            key={`${String(segment.start)}-${String(segment.end)}`}
            style={{
              backgroundColor: FILL[download.status],
              left: `${String((segment.start / total) * 100)}%`,
              width: `${String((segment.downloaded / total) * 100)}%`,
            }}
          />
        ))}
    </div>
  );
}
