import { useEffect, useState } from 'react';

// An answer that comes sooner is not shown to be waited for: the spinner takes the place of the
// button's word, which would blink at every press this computer answers by itself.
export const SPINS_AFTER_MS = 200;

// Whether a wait has gone on for long enough to be shown.
export function useSpins(waits: boolean): boolean {
  const [long, setLong] = useState(false);
  if (long && !waits) setLong(false);
  useEffect(() => {
    if (!waits) return undefined;
    const timer = setTimeout(() => {
      setLong(true);
    }, SPINS_AFTER_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [waits]);
  return long && waits;
}

// Of the buttons that do nothing until the same answer comes, the one pressed shows the wait.
// `pressed` is called with what makes it busy, in the same event.
export function usePressSpins(busy: boolean): {
  readonly spins: boolean;
  readonly pressed: () => void;
} {
  const [mine, setMine] = useState(false);
  if (mine && !busy) setMine(false);
  return {
    spins: useSpins(mine && busy),
    pressed: () => {
      setMine(true);
    },
  };
}
