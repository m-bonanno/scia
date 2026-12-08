import { useCallback, useEffect, useRef, useState } from 'react';

// A run of gestures — Shift+↓ held, a drag — is said once, at its end.
export const SAY_LATER_MS = 500;
export const HOLD_MS = 1000;

export interface Status {
  readonly text: string;
  // How many sentences were said: the region draws each as a node of its own, so that the same
  // sentence said again is a change a screen reader hears.
  readonly said: number;
  // At once, letting go of a sentence still waiting.
  readonly say: (text: string) => void;
  // After `SAY_LATER_MS`, unless a newer sentence comes first.
  readonly sayLater: (text: string) => void;
  // After whatever a gesture said or is about to say, never cut and never dropped.
  readonly follow: (text: string) => void;
}

// What a `role="status"` region says (#411).
export function useStatus(): Status {
  const [{ text, said }, setSpoken] = useState({ text: '', said: 0 });
  const waiting = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const waitingUntil = useRef<number | undefined>(undefined);
  const following = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const followed = useRef<string[]>([]);
  const lastSaid = useRef(Number.NEGATIVE_INFINITY);
  useEffect(
    () => () => {
      clearTimeout(waiting.current);
      clearTimeout(following.current);
    },
    [],
  );
  const setText = useCallback((next: string) => {
    lastSaid.current = performance.now();
    setSpoken((spoken) => ({ text: next, said: spoken.said + 1 }));
  }, []);
  const say = useCallback(
    (next: string) => {
      clearTimeout(waiting.current);
      waitingUntil.current = undefined;
      setText(next);
    },
    [setText],
  );
  const sayLater = useCallback(
    (next: string) => {
      clearTimeout(waiting.current);
      waitingUntil.current = performance.now() + SAY_LATER_MS;
      waiting.current = setTimeout(() => {
        waitingUntil.current = undefined;
        setText(next);
      }, SAY_LATER_MS);
    },
    [setText],
  );
  // What the list says waits behind what a gesture said, or will say, by `HOLD_MS`, so that it
  // neither cuts that sentence nor is cut by it; a gesture said meanwhile only makes it wait longer.
  const sayFollowed = useCallback(
    function sayWhenHeld() {
      clearTimeout(following.current);
      const heldUntil =
        Math.max(lastSaid.current, waitingUntil.current ?? Number.NEGATIVE_INFINITY) + HOLD_MS;
      const wait = heldUntil - performance.now();
      if (wait > 0) {
        following.current = setTimeout(sayWhenHeld, wait);
        return;
      }
      const next = followed.current.join(' ');
      followed.current = [];
      setText(next);
    },
    [setText],
  );
  const follow = useCallback(
    (next: string) => {
      followed.current.push(next);
      sayFollowed();
    },
    [sayFollowed],
  );
  return { text, said, say, sayLater, follow };
}
