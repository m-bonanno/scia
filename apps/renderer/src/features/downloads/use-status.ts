import { useCallback, useEffect, useRef, useState } from 'react';

// A run of gestures — Shift+↓ held, a drag — is said once, at its end.
const SAY_LATER_MS = 500;

export interface Status {
  readonly text: string;
  // How many sentences were said: the region draws each as a node of its own, so that the same
  // sentence said again is a change a screen reader hears.
  readonly said: number;
  // At once, letting go of a sentence still waiting.
  readonly say: (text: string) => void;
  // After `SAY_LATER_MS`, unless a newer sentence comes first.
  readonly sayLater: (text: string) => void;
}

// What a `role="status"` region says (#411).
export function useStatus(): Status {
  const [{ text, said }, setSpoken] = useState({ text: '', said: 0 });
  const waiting = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(
    () => () => {
      clearTimeout(waiting.current);
    },
    [],
  );
  const setText = useCallback((next: string) => {
    setSpoken((spoken) => ({ text: next, said: spoken.said + 1 }));
  }, []);
  const say = useCallback(
    (next: string) => {
      clearTimeout(waiting.current);
      setText(next);
    },
    [setText],
  );
  const sayLater = useCallback(
    (next: string) => {
      clearTimeout(waiting.current);
      waiting.current = setTimeout(() => {
        setText(next);
      }, SAY_LATER_MS);
    },
    [setText],
  );
  return { text, said, say, sayLater };
}
