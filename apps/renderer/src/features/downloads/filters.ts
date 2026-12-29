import { DownloadStatus } from '@scia/core';
import { entryCompleted, type ListEntry } from './list-entries.ts';

export const Filter = { All: 'all', Active: 'active', Completed: 'completed' } as const;
export type Filter = (typeof Filter)[keyof typeof Filter];

export const FILTER_LABELS: Readonly<Record<Filter, string>> = {
  all: 'All',
  active: 'In progress',
  completed: 'Completed',
};

// Waiting for its Start: neither in progress nor finished, it is in "All" alone (the owner, #134).
// No file of a group is ever ready.
const entryReady = (entry: ListEntry): boolean =>
  entry.kind === 'download' && entry.download.status === DownloadStatus.Ready;

// "In progress" is everything begun and not finished: a paused or failed download still asks for
// attention, and a group is in progress while any of its files is not completed (#214).
export function matchesEntry(filter: Filter, entry: ListEntry): boolean {
  if (filter === Filter.All) return true;
  const completed = entryCompleted(entry);
  return filter === Filter.Completed ? completed : !completed && !entryReady(entry);
}

// A group counts once. What waits on the service or on a choice — a magnet (#137), a link that
// opens into several files (#181) — is in the list and not finished, whatever the service does
// with it.
export function countByFilter(entries: readonly ListEntry[], waiting = 0): Record<Filter, number> {
  const count = (filter: Filter) => entries.filter((entry) => matchesEntry(filter, entry)).length;
  return {
    all: entries.length + waiting,
    active: count(Filter.Active) + waiting,
    completed: count(Filter.Completed),
  };
}
