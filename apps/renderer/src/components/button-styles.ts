import { cn } from '@/lib/cn.ts';

export const FOCUS_RING =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring';

const TEXT_BUTTON_SHAPE = cn(
  'inline-flex h-8 shrink-0 items-center rounded-lg px-3 text-sm font-medium transition-colors',
  FOCUS_RING,
);

// A button that says what it does in a word, where the action is not the page's main one.
export const TEXT_BUTTON = cn(
  TEXT_BUTTON_SHAPE,
  'bg-tonal text-foreground',
  'hover:bg-border disabled:opacity-40 disabled:hover:bg-tonal',
  'aria-disabled:opacity-40 aria-disabled:hover:bg-tonal',
);

const QUIET_BUTTON_SHAPE = cn(
  'inline-flex h-8 shrink-0 items-center rounded-lg px-3 text-sm font-medium text-muted-foreground transition-colors',
  'hover:text-foreground',
  // It can be reached while it does nothing — `aria-disabled` — so the focus is never left on
  // a control that is gone from the order.
  'aria-disabled:opacity-40 aria-disabled:hover:bg-transparent aria-disabled:hover:text-muted-foreground',
  FOCUS_RING,
);

// The way back from what a text button beside it would do: the same size, without its fill.
export const QUIET_BUTTON = cn(QUIET_BUTTON_SHAPE, 'hover:bg-tonal');

// The quiet one on a `tonal` ground (the question of an update): under the pointer, the next tone.
export const QUIET_BUTTON_ON_TONAL = cn(QUIET_BUTTON_SHAPE, 'hover:bg-border');

// The one action a question leads to, on the ground of the field's "Download".
export const PRIMARY_BUTTON = cn(
  'inline-flex h-8 shrink-0 items-center rounded-lg bg-primary px-3 text-sm font-semibold text-primary-foreground transition-opacity',
  'aria-disabled:opacity-40',
  FOCUS_RING,
);
