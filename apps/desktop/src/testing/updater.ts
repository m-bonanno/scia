import { join } from 'node:path';
import type { AppAdapter } from 'electron-updater/out/AppAdapter';
import type { UpdaterKind } from '../engine/updater-kind.ts';
import { configuredUpdater } from '../updater.ts';

// What a spec reads and stubs of an updater's protected members.
export interface Inside {
  stagingUserIdPromise: { value: Promise<string> };
  doInstall(options: { isSilent: boolean; isForceRunAfter: boolean }): boolean;
  determineSudoCommand(): string;
  runCommandWithSudoIfNeeded(command: string[]): string;
  isRunningAsRoot(): boolean;
}

export const inside = (updater: object): Inside => updater as unknown as Inside;

// The downloaded file an install takes, where electron-updater keeps it.
export function withInstaller(updater: object, path: string): void {
  Object.defineProperty(updater, 'installerPath', { get: () => path });
}

// The file electron-updater downloaded, as its helper keeps it once a download is checked.
export function withDownloaded(updater: object, file: string): void {
  Object.assign(updater, { downloadedUpdateHelper: { file } });
}

export interface Made {
  readonly updater: ReturnType<typeof configuredUpdater>;
  // main's log, as the updater writes it: `updater_error` for what failed.
  readonly lines: { event: string; details?: object }[];
  // `app` for electron-updater's own relaunch, `scia` for main's (engine/relaunch.ts).
  readonly relaunched: string[];
}

// A fake of electron-updater's own seam: every updater takes the app it serves as its second
// argument. Its profile and cache are in `folder`.
export function servedApp(folder: string, relaunch: () => void = () => undefined): AppAdapter {
  return {
    version: '1.0.0',
    name: 'Scia',
    isPackaged: true,
    appUpdateConfigPath: join(folder, 'app-update.yml'),
    userDataPath: join(folder, 'user-data'),
    baseCachePath: join(folder, 'cache'),
    whenReady: () => Promise.resolve(),
    relaunch,
    quit: () => undefined,
    onQuit: () => undefined,
  };
}

// An updater of a kind, set up as main sets it up.
export function madeUpdater(kind: UpdaterKind, folder: string): Made {
  const lines: Made['lines'] = [];
  const relaunched: string[] = [];
  const record = (event: string, details?: object) => {
    lines.push(details === undefined ? { event } : { event, details });
  };
  const app = servedApp(folder, () => {
    relaunched.push('app');
  });
  const updater = configuredUpdater({ info: record, warn: record }, kind, {
    app,
    relaunch: () => {
      relaunched.push('scia');
    },
  });
  return { updater, lines, relaunched };
}
