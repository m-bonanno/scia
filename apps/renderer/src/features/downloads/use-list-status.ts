import { useEffect, useRef } from 'react';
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
// and says nothing, nor silences what arrives with it. A refused removal takes them back, or a
// magnet would never be said ready.
export interface Removals {
  readonly ids: ReadonlySet<string>;
  readonly removing: <T>(ids: readonly string[], ask: Promise<T>) => Promise<T>;
  // Those that left the list are done with.
  readonly keepListed: (listed: ReadonlySet<string>) => void;
}

export function personRemovals(): Removals {
  const removed = new Set<string>();
  return {
    ids: removed,
    removing: (ids, ask) => {
      for (const id of ids) removed.add(id);
      return ask.catch((error: unknown) => {
        for (const id of ids) removed.delete(id);
        throw error;
      });
    },
    keepListed: (listed) => {
      for (const id of removed) if (!listed.has(id)) removed.delete(id);
    },
  };
}

const inFront = () => document.hasFocus() && document.visibilityState === 'visible';

// Says through the page's status region what changed in the list that a person waits on (#336):
// only with the window in front, and never for the first list or the first after the engine came
// back, which are no change of the person's.
export function useListStatus(
  live: LiveState,
  removals: Removals,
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
    const changes = changesBetween(before.lists, lists, removals.ids);
    removals.keepListed(new Set([...downloads, ...magnets, ...bundles].map((row) => row.id)));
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
  }, [connection, downloads, magnets, bundles, groups, removals, follow]);
}
