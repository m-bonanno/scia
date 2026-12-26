import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react';
import type { AccountRead } from './use-account-magnets.ts';

// How soon an ask that gave no answer is made again.
export const RETRY_MS = 60_000;

// An answer, and how long it stands before it is asked for again.
interface Answer<T> {
  readonly value: T;
  readonly standsMs: number;
}

interface Asked<T> {
  // The last the service said; null before the first.
  readonly answer: T | null;
  readonly asking: boolean;
  // The last ask gave no answer.
  readonly failed: boolean;
  // Asks again at once: what it knows is old.
  readonly askAgain: () => void;
}

// What the page asks of the account beside its magnets, one ask at a time: when it opens, when
// Settings closes (`again`), at `askAgain`, and with an answer of the magnets (`read`) once the last
// one is old. So nothing is asked while the window is hidden, and a window shown the next day says
// that day's. An answer asked for before the last of these is dropped, and asked for again.
export function useAsked<T>(
  ask: (before: T | null) => Promise<Answer<T>>,
  again: number,
  read: AccountRead,
): Asked<T> {
  const [answer, setAnswer] = useState<T | null>(null);
  const [asking, setAsking] = useState(true);
  const [failed, setFailed] = useState(false);
  const onItsWay = useRef(false);
  const dueAt = useRef(-Infinity);

  // Asked by an effect, so with what the page holds then.
  const [wanted, setWanted] = useState(0);
  const askAgain = useCallback(() => {
    setWanted((times) => times + 1);
  }, []);

  const askWhenDue = useEffectEvent(() => {
    if (onItsWay.current || performance.now() < dueAt.current) return;
    onItsWay.current = true;
    dueAt.current = Infinity;
    setAsking(true);
    void ask(answer)
      .catch(() => null)
      .then((said) => {
        onItsWay.current = false;
        if (dueAt.current !== Infinity) {
          askAgain();
          return;
        }
        dueAt.current = performance.now() + (said?.standsMs ?? RETRY_MS);
        if (said !== null) setAnswer(said.value);
        setFailed(said === null);
        setAsking(false);
      });
  });
  useEffect(() => {
    dueAt.current = -Infinity;
    askWhenDue();
  }, [again, wanted]);

  useEffect(() => {
    askWhenDue();
  }, [read]);

  return { answer, asking, failed, askAgain };
}
