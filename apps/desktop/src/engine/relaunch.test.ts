import { describe, expect, it } from 'vitest';
import { relaunchOf } from './relaunch.ts';

const args = ['--user-data-dir=/tmp/profile'];

describe('relaunchOf', () => {
  // The running executable is inside the AppImage's mount, gone once this process has ended: the
  // start goes through the AppImage's own file.
  it('starts an AppImage again from its file, with the switches it was given', () => {
    expect(
      relaunchOf({ appImage: true, appImageFile: '/home/m/Apps/Scia.AppImage', args }),
    ).toEqual({ execPath: '/home/m/Apps/Scia.AppImage', args });
  });

  it('starts anything else again as it was started', () => {
    expect(
      relaunchOf({ appImage: false, appImageFile: '/home/m/Apps/Scia.AppImage', args }),
    ).toEqual({ args });
    expect(relaunchOf({ appImage: false, appImageFile: undefined, args })).toEqual({ args });
  });

  // An APPIMAGE that names no file Scia can trust is not started.
  it('starts an AppImage whose file is unknown or not an absolute path as it was started', () => {
    expect(relaunchOf({ appImage: true, appImageFile: undefined, args })).toEqual({ args });
    expect(relaunchOf({ appImage: true, appImageFile: 'Scia.AppImage', args })).toEqual({ args });
  });
});
