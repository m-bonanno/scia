// Where Electron makes a Tray that may be drawn nowhere, and does not say so (tray.ts): on Linux the
// tray is a StatusNotifierItem, and a desktop with no StatusNotifier host shows none. Windows draws
// every tray it makes.
export const TRAY_HOST_ASKED_ON: readonly string[] = ['linux'];

// The bus answers in milliseconds where it answers at all (#417: one second at most).
export const TRAY_HOST_LIMIT_MS = 1_000;

// `gdbus`'s argv: whether the session bus's StatusNotifierWatcher has a host registered.
export const TRAY_HOST_QUERY: readonly string[] = [
  'call',
  '--session',
  '--timeout',
  // gdbus's own limit on the call, in whole seconds; the adapter's limit is the one that ends it.
  String(Math.ceil(TRAY_HOST_LIMIT_MS / 1_000)),
  '--dest',
  'org.kde.StatusNotifierWatcher',
  '--object-path',
  '/StatusNotifierWatcher',
  '--method',
  'org.freedesktop.DBus.Properties.Get',
  'org.kde.StatusNotifierWatcher',
  'IsStatusNotifierHostRegistered',
];

// gdbus prints a boolean property as a variant in a tuple: `(<true>,)`.
export const trayHostShown = (answer: string): boolean => answer.trim() === '(<true>,)';

export const TrayAsked = {
  NotMade: 'not_made',
  NotAsked: 'not_asked',
  Answered: 'answered',
  NoAnswer: 'no_answer',
} as const;
export type TrayAsked = (typeof TrayAsked)[keyof typeof TrayAsked];

// Whether a tray is shown, at the moment of a close: a panel started after Scia, or restarted, is
// read anew. What cannot be told is no tray (the owner, #417: "Esce (proposto)"): a close then
// quits, also with downloads running, which go on at the next start (#13).
export async function trayShown({
  trayMade,
  platform,
  askHost,
}: {
  trayMade: boolean;
  platform: string;
  askHost: () => Promise<string>;
}): Promise<{ shown: boolean; asked: TrayAsked }> {
  if (!trayMade) return { shown: false, asked: TrayAsked.NotMade };
  if (!TRAY_HOST_ASKED_ON.includes(platform)) return { shown: true, asked: TrayAsked.NotAsked };
  try {
    return { shown: trayHostShown(await askHost()), asked: TrayAsked.Answered };
  } catch {
    return { shown: false, asked: TrayAsked.NoAnswer };
  }
}
