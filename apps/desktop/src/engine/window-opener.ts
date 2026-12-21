// What shows the window — the tray's "Open Scia", a notification's click, a second launch. Not
// once a quit has begun: the window would show, then vanish with the process.
export function opensUnlessQuitting(quitting: () => boolean, open: () => void): () => void {
  return () => {
    if (!quitting()) open();
  };
}
