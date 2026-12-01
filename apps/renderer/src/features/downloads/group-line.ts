import type { Download } from '@scia/contracts';
import { DownloadStatus } from '@scia/core';
import {
  formatBytes,
  formatCount,
  formatDuration,
  formatPercent,
  formatSpeed,
} from '@/lib/format.ts';
import { SERVICE_NAME } from '@/lib/messages.ts';
import { filesCount } from './bundle-line.ts';
import { statusLine } from './status-line.ts';

export type LinePart =
  | { kind: 'count'; done: number; of: number }
  | { kind: 'text'; text: string }
  | { kind: 'failed'; text: string };

export interface GroupLine {
  readonly parts: LinePart[];
  // A failure sentence is never cut: the line wraps, as a row's failure does.
  readonly wraps: boolean;
}

export function partText(part: LinePart): string {
  return part.kind === 'count' ? `${formatCount(part.done)}/${formatCount(part.of)}` : part.text;
}

const text = (value: string): LinePart => ({ kind: 'text', text: value });

function countOf(files: readonly Download[], ...statuses: DownloadStatus[]): number {
  return files.filter((file) => statuses.includes(file.status)).length;
}

// The service every file goes through, or none when they do not all share one.
function serviceOf(files: readonly Download[]): string | undefined {
  const [first] = files;
  const via = first?.via ?? null;
  if (via === null || files.some((file) => file.via !== via)) return undefined;
  return SERVICE_NAME[via];
}

// What a failed file's row would say, when every failed file would say the same.
function sharedFailure(failed: readonly Download[]): string | undefined {
  const sentences = new Set(failed.map(statusLine));
  return sentences.size === 1 ? [...sentences][0] : undefined;
}

// The state of a link's files in one line: how many are done, then what the rest are doing.
// Nothing is guessed: with a size not known, no percent, no total and no time left.
export function groupLine(files: readonly Download[]): GroupLine {
  const total = files.length;
  const done = countOf(files, DownloadStatus.Completed);
  const downloading = countOf(files, DownloadStatus.Downloading);
  const queued = countOf(files, DownloadStatus.Queued, DownloadStatus.Ready);
  const paused = countOf(files, DownloadStatus.Paused);
  const failedFiles = files.filter((file) => file.status === DownloadStatus.Failed);
  const failed = failedFiles.length;
  const service = serviceOf(files);
  const via = service === undefined ? [] : [text(`via ${service}`)];

  const count: LinePart = { kind: 'count', done, of: total };
  const others: LinePart[] = [
    ...(paused > 0 ? [text(`${formatCount(paused)} paused`)] : []),
    ...(failed > 0 ? [{ kind: 'failed', text: `${formatCount(failed)} failed` } as const] : []),
  ];

  const sizesKnown = files.every((file) => file.totalBytes !== null);
  const bytesDone = files.reduce((sum, file) => sum + file.downloadedBytes, 0);
  const bytesTotal = files.reduce((sum, file) => sum + (file.totalBytes ?? 0), 0);
  const progress = sizesKnown
    ? `${formatBytes(bytesDone)} of ${formatBytes(bytesTotal)}`
    : formatBytes(bytesDone);

  if (done === total) {
    const size = files.reduce((sum, file) => sum + (file.totalBytes ?? file.downloadedBytes), 0);
    return {
      parts: [text(filesCount(total)), text(formatBytes(size)), text('Completed'), ...via],
      wraps: false,
    };
  }

  if (downloading > 0 && files.every((file) => file.downloadedBytes === 0)) {
    const waiting = service === undefined ? 'Connecting…' : `Unlocking through ${service}…`;
    return { parts: [count, ...others, text(waiting)], wraps: false };
  }

  if (downloading > 0) {
    const speed = files.reduce((sum, file) => sum + file.bytesPerSecond, 0);
    const measured = sizesKnown
      ? [
          text(formatPercent(bytesDone, bytesTotal)),
          text(progress),
          text(formatSpeed(speed)),
          ...(speed > 0 ? [text(`${formatDuration((bytesTotal - bytesDone) / speed)} left`)] : []),
        ]
      : [text(progress), text(formatSpeed(speed))];
    return { parts: [count, ...others, ...measured, ...via], wraps: false };
  }

  if (queued > 0) return { parts: [count, text('Queued'), ...others], wraps: false };

  // The failed files of a paused group are told by its "Retry N failed".
  if (paused > 0) return { parts: [text('Paused'), count, text(progress), ...via], wraps: false };

  const sentence = sharedFailure(failedFiles);
  const failure: LinePart = {
    kind: 'failed',
    text: [`${formatCount(failed)} failed.`, ...(sentence === undefined ? [] : [sentence])].join(
      ' ',
    ),
  };
  return { parts: done === 0 ? [failure] : [count, failure], wraps: true };
}
