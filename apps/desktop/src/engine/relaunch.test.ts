import { describe, expect, it } from 'vitest';
import { RelaunchBy, relaunchOf, waiter, WAITER_LIMIT_S, WAITER_SHELL } from './relaunch.ts';

const args = ['--user-data-dir=/tmp/profile'];
const pid = 4242;

describe('relaunchOf', () => {
  // Electron's relauncher is the app's own helper, inside the AppImage's mount, which ends with
  // the app (#422): the start is left to a waiter of the system's own, which starts the
  // AppImage's file once this process has ended.
  it('starts an AppImage again from its file, through a waiter outside its mount', () => {
    const relaunch = relaunchOf({
      appImage: true,
      appImageFile: '/home/m/Apps/Scia.AppImage',
      args,
      pid,
    });

    expect(relaunch).toMatchObject({ by: RelaunchBy.Waiter, command: WAITER_SHELL });
    expect(relaunch.by === RelaunchBy.Waiter && relaunch.args.slice(3)).toEqual([
      String(pid),
      '/home/m/Apps/Scia.AppImage',
      ...args,
    ]);
  });

  it('starts anything else again through Electron, as it was started', () => {
    expect(
      relaunchOf({ appImage: false, appImageFile: '/home/m/Apps/Scia.AppImage', args, pid }),
    ).toEqual({ by: RelaunchBy.Electron, options: { args } });
    expect(relaunchOf({ appImage: false, appImageFile: undefined, args, pid })).toEqual({
      by: RelaunchBy.Electron,
      options: { args },
    });
  });

  // An APPIMAGE that names no file Scia can trust is not started by the waiter.
  it('starts an AppImage whose file is unknown or not an absolute path through Electron', () => {
    for (const appImageFile of [undefined, 'Scia.AppImage']) {
      expect(relaunchOf({ appImage: true, appImageFile, args, pid })).toEqual({
        by: RelaunchBy.Electron,
        options: { args },
      });
    }
  });

  // A Scia that never ends is not met by a second one: the waiter gives up.
  it('waits a bounded time for this process to end, the limit it gives its waiter', () => {
    expect(WAITER_LIMIT_S).toBe(60);
    const start = ['/home/m/Apps/Scia.AppImage', ...args];
    expect(
      relaunchOf({ appImage: true, appImageFile: '/home/m/Apps/Scia.AppImage', args, pid }),
    ).toEqual({ by: RelaunchBy.Waiter, ...waiter({ pid, start, limitS: WAITER_LIMIT_S }) });
    expect(waiter({ pid, start, limitS: 1 })).not.toEqual(waiter({ pid, start }));
  });
});
