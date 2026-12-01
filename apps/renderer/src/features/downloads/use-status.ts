import { useCallback, useEffect, useRef, useState } from 'react';

// A run of gestures — Shift+↓ held, a drag — is said once, at its end.
const SAY_LATER_MS = 500;

export interface Status {
  readonly text: string;
  // At once, letting go of a sentence still waiting.
  readonly say: (text: string) => void;
  // After `SAY_LATER_MS`, unless a newer sentence comes first.
  readonly sayLater: (text: string) => void;
}

// What a `role="status"` region says (#411).
export function useStatus(): Status {
  const [text, setText] = useState('');
  const waiting = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(
    () => () => {
      clearTimeout(waiting.current);
    },
    [],
  );
  const say = useCallback((next: string) => {
    clearTimeout(waiting.current);
    setText(next);
  }, []);
  const sayLater = useCallback((next: string) => {
    clearTimeout(waiting.current);
    waiting.current = setTimeout(() => {
      setText(next);
    }, SAY_LATER_MS);
  }, []);
  return { text, say, sayLater };
}
