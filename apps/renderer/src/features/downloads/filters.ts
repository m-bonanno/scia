import { DownloadStatus } from '@scia/core';
import { entryCompleted, type ListEntry } from './list-entries.ts';

export const Filter = { All: 'all', Active: 'active', Completed: 'completed' } as const;
export type Filter = (typeof Filter)[keyof typeof Filter];

export const FILTER_LABELS: Readonly<Record<Filter, string>> = {
  all: 'All',
  active: 'In progress',
  completed: 'Completed',
};

// "In progress" is everything not finished: a paused or failed download still asks for attention.
export function matchesFilter(filter: Filter, status: DownloadStatus): boolean {
  if (filter === Filter.All) return true;
  const completed = status === DownloadStatus.Completed;
  return filter === Filter.Completed ? completed : !completed;
}

// A group is in progress while any of its files is not completed (#214).
export function matchesEntry(filter: Filter, entry: ListEntry): boolean {
  if (filter === Filter.All) return true;
  const completed = entryCompleted(entry);
  return filter === Filter.Completed ? completed : !completed;
}

// A group counts once. What waits on the service or on a choice — a magnet (#137), a link that
// opens into several files (#181) — is in the list and not finished, whatever the service does
// with it.
export function countByFilter(entries: readonly ListEntry[], waiting = 0): Record<Filter, number> {
  const completed = entries.filter(entryCompleted).length;
  return {
    all: entries.length + waiting,
    active: entries.length - completed + waiting,
    completed,
  };
}
