import { useCallback, useLayoutEffect, useRef } from 'react';

// Long enough for a press already on its way to land.
export const SETTLE_MS = 500;

// Whether a button that acts on a scope has just gone, by itself, to act on more: a press on its way
// meant what the button said before (#924). A change of `scopeKey` is the person's own, but one that
// comes with a change of `byItself`, the count of those that were not.
export function useJustWidened(scopeKey: string, whole: boolean, byItself: number): () => boolean {
  const last = useRef({ scopeKey, whole, byItself });
  const widenedAt = useRef<number | null>(null);
  useLayoutEffect(() => {
    const before = last.current;
    last.current = { scopeKey, whole, byItself };
    if (scopeKey !== before.scopeKey) {
      widenedAt.current = byItself === before.byItself ? null : performance.now();
    } else if (whole && !before.whole) widenedAt.current = performance.now();
  }, [scopeKey, whole, byItself]);
  return useCallback(
    () => widenedAt.current !== null && performance.now() - widenedAt.current < SETTLE_MS,
    [],
  );
}
