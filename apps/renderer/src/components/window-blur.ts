// The window losing the activation blurs the focused element and leaves it the document's focus; a
// move of the focus takes it away before the blur is dispatched. So a blur whose element still
// holds the focus is the window's, and lets go of nothing.
export const isWindowBlur = (event: { readonly target: EventTarget }): boolean =>
  event.target === document.activeElement;
