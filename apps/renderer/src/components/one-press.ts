import { type KeyboardEvent, type MouseEvent, useRef } from 'react';

// Longer than the longest time a system counts two clicks as one double click.
const BURST_MS = 1000;

export interface OnePress {
  // Whether this click is a later one of a burst this button saw begin. It records the click. A
  // button that spins, and does something else after the answer, gives it its `onClickCapture` too:
  // ViraUI calls no `onClick` meanwhile, and the click after would be taken for a press of its own.
  readonly sawTheOneBefore: (event: MouseEvent) => boolean;
  // Turns away the repeats of Enter held down. Of Enter alone: a held Tab must walk on.
  readonly onKeyDown: (event: KeyboardEvent) => void;
}

// A press is one press however it is repeated (apps/renderer/CLAUDE.md, "Forgiving"). A click
// that says it is the second, on a button that saw no first, is a new press — someone clearing a
// list whose rows slide under the pointer — so only the button's own burst is recognised.
export function useOnePress(): OnePress {
  const lastClick = useRef<{ detail: number; at: number; event: Event | null; repeats: boolean }>({
    detail: 0,
    at: 0,
    event: null,
    repeats: false,
  });
  return {
    sawTheOneBefore: ({ detail, nativeEvent }) => {
      const last = lastClick.current;
      if (last.event === nativeEvent) return last.repeats;
      const at = Date.now();
      const repeats = detail > 1 && last.detail === detail - 1 && at - last.at < BURST_MS;
      lastClick.current = { detail, at, event: nativeEvent, repeats };
      return repeats;
    },
    onKeyDown: (event) => {
      if (event.repeat && event.key === 'Enter') event.preventDefault();
    },
  };
}
