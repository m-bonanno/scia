import { type RefObject, useEffect, useRef } from 'react';
import { Connection, type LiveState } from '@/lib/live.ts';
import {
  type Changes,
  changesBetween,
  type Lists,
  listSentence,
  mergeChanges,
} from './list-changes.ts';

// A batch of the list's changes is said once, this long after its first change: a paste of
// several links, or a magnet's files arriving, is one sentence, not one each.
export const GATHER_MS = 1000;

// Marks the rows the person asked to remove while the ask is on its way: their leaving is theirs,
// and says nothing. A refused removal takes them back, or a magnet would never be said ready.
export function removing<T>(
  removed: Set<string>,
  ids: readonly string[],
  ask: Promise<T>,
): Promise<T> {
  for (const id of ids) removed.add(id);
  return ask.catch((error: unknown) => {
    for (const id of ids) removed.delete(id);
    throw error;
  });
}

const inFront = () => document.hasFocus() && document.visibilityState === 'visible';

// Says through the page's status region what changed in the list that a person waits on (#336):
// only with the window in front, and never for the first list or the first after the engine came
// back, which are no change of the person's.
export function useListStatus(
  live: LiveState,
  removed: RefObject<Set<string>>,
  follow: (text: string) => void,
): void {
  const last = useRef<{ readonly live: boolean; readonly lists: Lists } | undefined>(undefined);
  const pending = useRef<Changes | undefined>(undefined);
  const gathering = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(
    () => () => {
      clearTimeout(gathering.current);
    },
    [],
  );
  const { connection, downloads, magnets, bundles, groups } = live;
  useEffect(() => {
    const lists: Lists = { downloads, magnets, bundles, groups };
    const isLive = connection === Connection.Live;
    const before = last.current;
    last.current = { live: isLive, lists };
    if (!isLive || !before?.live) return;
    const changes = changesBetween(before.lists, lists, removed.current);
    const listed = new Set([...magnets, ...bundles].map((row) => row.id));
    for (const id of removed.current) if (!listed.has(id)) removed.current.delete(id);
    if (listSentence(changes) === null) return;
    pending.current =
      pending.current === undefined ? changes : mergeChanges(pending.current, changes);
    if (gathering.current !== undefined) return;
    gathering.current = setTimeout(() => {
      gathering.current = undefined;
      const batch = pending.current;
      pending.current = undefined;
      const sentence = batch === undefined ? null : listSentence(batch);
      if (sentence !== null && inFront()) follow(sentence);
    }, GATHER_MS);
  }, [connection, downloads, magnets, bundles, groups, removed, follow]);
}
