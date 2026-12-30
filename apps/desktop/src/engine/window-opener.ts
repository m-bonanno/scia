// Said once to who starts Scia again while it quits, when that start opens nothing (the owner, #13).
export const STILL_CLOSING_NOTICE = {
  title: 'Scia is still closing',
  body: 'Open it again in a moment.',
} as const;

// What shows the window — the tray's "Open Scia", a notification's click, a second launch. Not
// once a quit has begun: the window would show, then vanish with the process.
export function opensUnlessQuitting(quitting: () => boolean, open: () => void): () => void {
  return () => {
    if (!quitting()) open();
  };
}
