import type { Download } from '@scia/contracts';
import { DownloadStatus, DownloadWork, leftSeconds } from '@scia/core';
import {
  formatBytes,
  formatCount,
  formatDuration,
  formatPercent,
  formatSpeed,
} from '@/lib/format.ts';
import { SERVICE_NAME } from '@/lib/messages.ts';
import { countOf } from './selection-status.ts';
import { statusLine, workText } from './status-line.ts';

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

function filesWith(files: readonly Download[], ...statuses: DownloadStatus[]): number {
  return files.filter((file) => statuses.includes(file.status)).length;
}

// The service every file goes through, or none when they do not all share one.
function serviceOf(files: readonly Download[]): string | undefined {
  const [first] = files;
  const via = first?.via ?? null;
  if (via === null || files.some((file) => file.via !== via)) return undefined;
  return SERVICE_NAME[via];
}

// The time left of a group, from the smoothed speeds of its files, as a file's row says it: none until
// every downloading file is past its warm-up, "Stalled" when every one of them is stalled.
// A waiting or paused file has no speed, so its bytes left are not in the estimate.
function groupTimeLeft(files: readonly Download[]): string | undefined {
  const downloading = files.filter((file) => file.status === DownloadStatus.Downloading);
  if (!downloading.every((file) => file.etaSeconds !== null || file.stalled)) return undefined;
  if (downloading.every((file) => file.stalled)) return 'Stalled';
  const smoothed = downloading.reduce((sum, file) => sum + file.smoothedBytesPerSecond, 0);
  const bytesLeft = downloading.reduce(
    (sum, file) => sum + (file.totalBytes ?? 0) - file.downloadedBytes,
    0,
  );
  const seconds = leftSeconds(bytesLeft, smoothed);
  return seconds === null ? undefined : `${formatDuration(seconds)} left`;
}

// The state of a link's files in one line: how many are done, then what the rest are doing.
// Nothing is guessed: with a size not known, no percent, no total and no time left.
export function groupLine(files: readonly Download[]): GroupLine {
  const total = files.length;
  const done = filesWith(files, DownloadStatus.Completed);
  const downloading = filesWith(files, DownloadStatus.Downloading);
  const queued = filesWith(files, DownloadStatus.Queued, DownloadStatus.Ready);
  const paused = filesWith(files, DownloadStatus.Paused);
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
    // As on a file's own row: a closed group would hide it (#34).
    const unmarked = files.filter((file) => file.unmarked).length;
    const warning =
      unmarked > 0 ? [text(`Windows will not warn about ${countOf(unmarked, 'file')}`)] : [];
    return {
      parts: [
        text(countOf(total, 'file')),
        text(formatBytes(size)),
        text('Completed'),
        ...via,
        ...warning,
      ],
      wraps: false,
    };
  }

  // What every running one is at, if they are all at the same.
  const [work, ...more] = new Set(
    files.filter((file) => file.status === DownloadStatus.Downloading).map((file) => file.work),
  );
  const isAt =
    work !== undefined && work !== null && more.length === 0 ? workText(work, service) : undefined;
  if (downloading > 0 && files.every((file) => file.downloadedBytes === 0)) {
    return { parts: [count, ...others, text(isAt ?? 'Connecting…')], wraps: false };
  }

  if (downloading > 0) {
    const speed = files.reduce((sum, file) => sum + file.bytesPerSecond, 0);
    const left = sizesKnown ? groupTimeLeft(files) : undefined;
    const pace =
      isAt === undefined
        ? [text(formatSpeed(speed)), ...(left === undefined ? [] : [text(left)])]
        : [text(isAt)];
    const measured = [
      ...(sizesKnown ? [text(formatPercent(bytesDone, bytesTotal))] : []),
      text(progress),
      ...pace,
    ];
    // The service is named once: by what it is doing, while it unlocks.
    const origin = work === DownloadWork.Unlocking && isAt !== undefined ? [] : via;
    return { parts: [count, ...others, ...measured, ...origin], wraps: false };
  }

  if (queued > 0) {
    const waiting = files.filter((file) => file.status === DownloadStatus.Queued);
    const [first] = waiting;
    // What their own rows say, when none of them only waits its turn (#724).
    const why =
      first !== undefined && waiting.every((file) => file.waiting !== null)
        ? statusLine(first)
        : 'Queued';
    return { parts: [count, ...others, text(why)], wraps: false };
  }

  // The failed files of a paused group are told by its "Retry N failed".
  if (paused > 0) {
    const percent = sizesKnown ? [text(formatPercent(bytesDone, bytesTotal))] : [];
    // As a file's own row, one that never started says no "0 B" (#648).
    const bytes = sizesKnown || bytesDone > 0 ? [text(progress)] : [];
    return { parts: [text('Paused'), count, ...percent, ...bytes, ...via], wraps: false };
  }

  // A file's row speaks of one file, so it is said for the group only when one file failed.
  const [only] = failedFiles;
  const sentence = failed === 1 && only !== undefined ? statusLine(only) : undefined;
  const failure: LinePart = {
    kind: 'failed',
    text: [`${formatCount(failed)} failed.`, ...(sentence === undefined ? [] : [sentence])].join(
      ' ',
    ),
  };
  return { parts: done === 0 ? [failure] : [count, failure], wraps: true };
}
