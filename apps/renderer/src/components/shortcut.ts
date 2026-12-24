// The keys that do what a button does: as a person reads them, and as `aria-keyshortcuts` wants them.
export interface Shortcut {
  readonly shown: string;
  readonly keys: string;
}

// The keys are said where a person looks for what a button does: its tooltip (#536).
export function shortcutProps(label: string, { shown, keys }: Shortcut) {
  return { title: `${label} (${shown})`, 'aria-keyshortcuts': keys };
}
