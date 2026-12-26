import { DownloadStatus } from './download.ts';

export interface QueueEntry {
  readonly id: string;
  readonly status: DownloadStatus;
}

// Which waiting downloads may start now, in the order of the queue.
export function nextToStart(queue: readonly QueueEntry[], maxConcurrent: number): string[] {
  const running = queue.filter((entry) => entry.status === DownloadStatus.Downloading).length;
  const free = Math.max(0, Math.floor(maxConcurrent) - running);
  return queue
    .filter((entry) => entry.status === DownloadStatus.Queued)
    .slice(0, free)
    .map((entry) => entry.id);
}

// The downloads sent back first, the last sent back at the head (#492), then the list's own order.
export function queueOrder<Entry extends QueueEntry>(
  queue: readonly Entry[],
  ahead: readonly string[],
): Entry[] {
  const byId = new Map(queue.map((entry) => [entry.id, entry]));
  const first = ahead.flatMap((id) => byId.get(id) ?? []);
  const placed = new Set(first);
  return [...first, ...queue.filter((entry) => !placed.has(entry))];
}

// A host that takes few connections at once has its downloads one at a time: of the waiting ones the
// first, and none while one of them runs.
export function oneAtATime<Entry extends QueueEntry & { readonly host: string }>(
  queue: readonly Entry[],
  crowded: ReadonlySet<string>,
): Entry[] {
  const taken = new Set(
    queue.flatMap(({ host, status }) => (status === DownloadStatus.Downloading ? [host] : [])),
  );
  return queue.filter(({ host, status }) => {
    if (status !== DownloadStatus.Queued || !crowded.has(host)) return true;
    if (taken.has(host)) return false;
    taken.add(host);
    return true;
  });
}

export interface StartNowAsk {
  // The list, in its order.
  readonly queue: readonly QueueEntry[];
  // The runs that can go back, in the order they started: none being stopped already.
  readonly running: readonly string[];
  readonly wanted: readonly string[];
  readonly maxConcurrent: number;
}

// Which of the wanted queued downloads start now, and which running ones go back to make room for
// them, the most recently started first (#492). The limit is never passed: with fewer runs that can
// go back than places wanted, fewer start. A wanted download that runs is never sent back.
export function sendBackFor({ queue, running, wanted, maxConcurrent }: StartNowAsk): {
  start: string[];
  sendBack: string[];
} {
  const max = Math.floor(maxConcurrent);
  const asked = new Set(wanted);
  const queued = queue
    .filter((entry) => entry.status === DownloadStatus.Queued && asked.has(entry.id))
    .slice(0, Math.max(0, max))
    .map((entry) => entry.id);
  const downloading = queue.filter((entry) => entry.status === DownloadStatus.Downloading).length;
  const needed = Math.max(0, downloading + queued.length - max);
  const candidates = running.filter((id) => !asked.has(id));
  const going = candidates.slice(Math.max(0, candidates.length - needed)).reverse();
  const start = queued.slice(0, Math.max(0, max - downloading + going.length));
  // Only as many go back as the ones that start need: none for nothing.
  const sendBack =
    start.length === 0 ? [] : going.slice(0, Math.max(0, downloading + start.length - max));
  return { start, sendBack };
}
