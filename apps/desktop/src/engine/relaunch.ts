import { isAbsolute } from 'node:path';

export interface Relaunch {
  readonly execPath?: string;
  readonly args: string[];
}

// What Electron's app.relaunch starts once this process has ended. An AppImage's executable runs
// inside the mount its runtime made, which is gone by then: the start goes through the AppImage's
// own file (APPIMAGE), the file an update replaced in place too (ADR 0029). Anything else starts
// as it was started. Scia's own switches go with it: a scratch profile stays one.
export function relaunchOf({
  appImage,
  appImageFile,
  args,
}: {
  appImage: boolean;
  appImageFile: string | undefined;
  args: readonly string[];
}): Relaunch {
  if (appImage && appImageFile !== undefined && isAbsolute(appImageFile)) {
    return { execPath: appImageFile, args: [...args] };
  }
  return { args: [...args] };
}
