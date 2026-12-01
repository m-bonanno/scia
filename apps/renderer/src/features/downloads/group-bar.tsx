import type { Download } from '@scia/contracts';
import { DownloadStatus } from '@scia/core';
import type { ReactNode } from 'react';
import { cn } from '@/lib/cn.ts';
import { FILL } from './bar-fill.ts';

// How much of a file is there: a stream by its pieces of time, a file of unknown size by nothing.
function fractionOf(file: Download): number {
  if (file.status === DownloadStatus.Completed) return 1;
  const { timeline } = file;
  if (timeline !== null) {
    if (timeline.totalMs <= 0) return 0;
    const doneMs = timeline.segments.reduce((sum, piece) => sum + piece.downloaded, 0);
    return Math.min(1, doneMs / timeline.totalMs);
  }
  if (file.totalBytes === null || file.totalBytes <= 0) return 0;
  return Math.min(1, file.downloadedBytes / file.totalBytes);
}

// Where each stretch starts: the sizes of the files before it.
function startsOf(sizes: readonly number[]): number[] {
  const starts: number[] = [];
  let start = 0;
  for (const size of sizes) {
    starts.push(start);
    start += size;
  }
  return starts;
}

// The segment bar one level up: the folder as a line, each file filling its own stretch of it
// from its start, in its own state's tone.
export function GroupBar({ files }: { readonly files: readonly Download[] }): ReactNode {
  const known = files.flatMap((file) => (file.totalBytes === null ? [] : [file.totalBytes]));
  const mean = known.length === 0 ? 0 : known.reduce((sum, size) => sum + size, 0) / known.length;
  const sizes = files.map((file) => file.totalBytes ?? mean);
  const total = sizes.reduce((sum, size) => sum + size, 0);

  if (total <= 0) {
    return (
      <div
        className="h-1 overflow-hidden rounded-full bg-tonal"
        role="progressbar"
        aria-label="Progress"
      >
        {files.some((file) => file.status === DownloadStatus.Downloading) && (
          <div
            className={cn(
              'h-full w-1/4 animate-indeterminate rounded-full',
              FILL[DownloadStatus.Downloading],
            )}
          />
        )}
      </div>
    );
  }

  const allKnown = known.length === files.length;
  const fractions = files.map(fractionOf);
  const done = sizes.reduce((sum, size, index) => sum + size * (fractions[index] ?? 0), 0);
  const lefts = startsOf(sizes);
  return (
    <div
      // A size that arrives or a file that leaves moves every stretch: the bar is drawn anew at
      // once, and a stretch moves to its new width only while the layout stays, so that it never
      // goes back while its bytes stay (#316).
      key={files.map((file) => `${file.id}:${String(file.totalBytes)}`).join('|')}
      className="relative h-1 overflow-hidden rounded-full bg-tonal"
      role="progressbar"
      aria-label="Progress"
      {...(allKnown && {
        'aria-valuemin': 0,
        'aria-valuemax': 100,
        'aria-valuenow': Math.floor((done / total) * 100),
      })}
    >
      {files.map((file, index) => (
        <div
          key={file.id}
          className={cn(
            'absolute inset-y-0 transition-[width] duration-300 ease-linear motion-reduce:transition-none',
            FILL[file.status],
          )}
          style={{
            left: `${String(((lefts[index] ?? 0) / total) * 100)}%`,
            width: `${String((((sizes[index] ?? 0) * (fractions[index] ?? 0)) / total) * 100)}%`,
          }}
        />
      ))}
    </div>
  );
}
