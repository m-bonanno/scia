import { describe, expect, it } from 'vitest';
import { UpdaterKind, updaterKind } from './updater-kind.ts';

describe('updaterKind', () => {
  it('gives Windows its installer', () => {
    expect(updaterKind({ platform: 'win32', appImage: false, packageType: undefined })).toBe(
      UpdaterKind.Nsis,
    );
  });

  // electron-builder writes `deb` into resources/package-type, which electron-updater reads too.
  it('gives the .deb its own, whatever else the run says', () => {
    expect(updaterKind({ platform: 'linux', appImage: false, packageType: 'deb' })).toBe(
      UpdaterKind.Deb,
    );
    expect(updaterKind({ platform: 'linux', appImage: true, packageType: 'deb' })).toBe(
      UpdaterKind.Deb,
    );
  });

  it('gives the AppImage its own', () => {
    expect(updaterKind({ platform: 'linux', appImage: true, packageType: undefined })).toBe(
      UpdaterKind.AppImage,
    );
  });

  // A `linux-unpacked` folder, or a package electron-builder makes that Scia does not ship.
  it('gives no updater to a Linux run that is neither', () => {
    expect(
      updaterKind({ platform: 'linux', appImage: false, packageType: undefined }),
    ).toBeUndefined();
    expect(updaterKind({ platform: 'linux', appImage: false, packageType: 'rpm' })).toBeUndefined();
  });

  it('gives no updater where no release carries a package', () => {
    expect(
      updaterKind({ platform: 'darwin', appImage: false, packageType: undefined }),
    ).toBeUndefined();
  });
});
