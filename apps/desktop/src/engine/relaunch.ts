import { isAbsolute } from 'node:path';

export const RelaunchBy = { Electron: 'electron', Waiter: 'waiter' } as const;

// What starts Scia once this process has ended: Electron's app.relaunch, with these options; or a
// waiter of the system's own, run detached.
export type Relaunch =
  | { readonly by: typeof RelaunchBy.Electron; readonly options: { args: string[] } }
  | { readonly by: typeof RelaunchBy.Waiter; readonly command: string; readonly args: string[] };

// The system's shell, outside any AppImage's mount.
export const WAITER_SHELL = '/bin/sh';
// How long the waiter waits for this process to end before it gives up, starting nothing: a Scia
// that never ends is not met by a second one.
export const WAITER_LIMIT_S = 60;
const WAITER_BEAT_S = 0.2;

// A waiter: the system's shell waits for `pid` to end, a beat at a time, then becomes what it starts
// (exec); past `limitS` it gives up and starts nothing.
export function waiter({
  pid,
  start,
  limitS = WAITER_LIMIT_S,
}: {
  pid: number;
  start: readonly string[];
  limitS?: number;
}): { command: string; args: string[] } {
  const beats = Math.ceil(limitS / WAITER_BEAT_S);
  const script = `pid=$1; shift; i=0; while kill -0 "$pid" 2>/dev/null; do i=$((i+1)); [ "$i" -gt ${String(beats)} ] && exit 1; sleep ${String(WAITER_BEAT_S)}; done; exec "$@"`;
  // `sh -c` takes the argument after the script as $0: the waiter's own name.
  return { command: WAITER_SHELL, args: ['-c', script, 'scia-waiter', String(pid), ...start] };
}

// What starts Scia again once this process has ended (ADR 0029, amended by #422). An AppImage's
// executable runs inside the mount its runtime made, which ends with this process; Electron's
// relauncher is the app's own helper, inside that mount (Electron 44.10.1,
// shell/browser/relauncher.cc, RelaunchApp: CHILD_PROCESS_EXE), and through it a restart to
// update started nothing (#422). So an AppImage is started again from its own file (APPIMAGE, the
// file an update replaced in place) by a waiter of the system's own, from outside the mount.
// Anything else starts as it was started, through Electron. Scia's own switches go with it: a
// scratch profile stays one.
export function relaunchOf({
  appImage,
  appImageFile,
  args,
  pid,
}: {
  appImage: boolean;
  appImageFile: string | undefined;
  args: readonly string[];
  pid: number;
}): Relaunch {
  if (appImage && appImageFile !== undefined && isAbsolute(appImageFile)) {
    return { by: RelaunchBy.Waiter, ...waiter({ pid, start: [appImageFile, ...args] }) };
  }
  return { by: RelaunchBy.Electron, options: { args: [...args] } };
}
