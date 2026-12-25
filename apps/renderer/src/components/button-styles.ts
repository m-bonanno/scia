import { cn } from '@/lib/cn.ts';

export const FOCUS_RING =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring';

// A button that says what it does in a word, where the action is not the page's main one.
export const TEXT_BUTTON = cn(
  'inline-flex h-8 shrink-0 items-center rounded-lg px-3 text-sm font-medium transition-colors',
  FOCUS_RING,
  'bg-tonal text-foreground',
  'hover:bg-border disabled:opacity-40 disabled:hover:bg-tonal',
  'aria-disabled:opacity-40 aria-disabled:hover:bg-tonal',
);
