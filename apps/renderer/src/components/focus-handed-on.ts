import { useCallback, useLayoutEffect, useRef } from 'react';

// For what may leave the page with the focus in it: read as it leaves, and `handOn` moves the focus
// in the same change. The ref goes on the element that leaves.
export function useFocusHandedOn(
  handOn: () => void,
): (node: HTMLElement | null) => (() => void) | undefined {
  const leftFocused = useRef(false);
  useLayoutEffect(() => {
    if (!leftFocused.current) return;
    leftFocused.current = false;
    handOn();
  });
  return useCallback((node: HTMLElement | null) => {
    if (node === null) return undefined;
    // React's StrictMode, in development, takes the ref off and puts it back: nothing left.
    leftFocused.current = false;
    return () => {
      if (node.contains(document.activeElement)) leftFocused.current = true;
    };
  }, []);
}
