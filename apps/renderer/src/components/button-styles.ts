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

// The same word while it asks to throw something away: the colour of what cannot be undone.
export const DESTRUCTIVE_TEXT_BUTTON = cn(
  TEXT_BUTTON_SHAPE,
  'bg-destructive text-destructive-foreground',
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

// An action beside the filters: its icon, which no filter has, and no ground, which is the filter
// in use's (#531). Where the list's column is narrower than its full 45rem — a small window, or the
// account's panel open — the icon is all of it, a square as an icon button is, so that the filters'
// line stays one (#534).
export const ACTION_BESIDE_FILTERS = cn(QUIET_BUTTON, 'gap-1.5 @max-[45rem]:px-2');
export const WORD_BESIDE_FILTERS = '@max-[45rem]:sr-only';

// The quiet one on a `tonal` ground (the question of an update): under the pointer, the next tone.
export const QUIET_BUTTON_ON_TONAL = cn(QUIET_BUTTON_SHAPE, 'hover:bg-border');

// The one action a question leads to, in the accent, as the field's "Download".
export const PRIMARY_BUTTON = cn(
  'inline-flex h-8 shrink-0 items-center rounded-lg bg-accent px-3 text-sm font-semibold text-accent-foreground transition-opacity',
  'aria-disabled:opacity-40',
  FOCUS_RING,
);

const ICON_BUTTON_SHAPE = cn(
  'inline-flex size-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors',
  'hover:text-foreground disabled:opacity-40 disabled:hover:bg-transparent',
  FOCUS_RING,
);

// What a button that is only an icon looks like: `IconButton`, and the button that asks once
// more, which looks like one until it is pressed.
export const ICON_BUTTON = cn(ICON_BUTTON_SHAPE, 'hover:bg-tonal');

// The same on a ground that is already `tonal` (a notice): under the pointer it takes the next
// step of tone, or it would not change at all.
export const ICON_BUTTON_ON_TONAL = cn(ICON_BUTTON_SHAPE, 'hover:bg-border');
