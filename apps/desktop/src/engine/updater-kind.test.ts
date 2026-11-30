import { describe, expect, it } from 'vitest';
import { UpdaterKind, updaterKind } from './updater-kind.ts';

describe('updaterKind', () => {
  it('gives Windows its installer', () => {
    expect(updaterKind({ platform: 'win32', appImage: false, packageType: undefined })).toBe(
      UpdaterKind.Nsis,
    );
  });

  // electron-builder writes `deb` into resources/package-type, which electron-updater reads too.
  it('gives the .deb its own', () => {
    expect(updaterKind({ platform: 'linux', appImage: false, packageType: 'deb' })).toBe(
      UpdaterKind.Deb,
    );
  });

  // electron-builder writes package-type into the resources every Linux target shares: an
  // AppImage packed after the .deb holds `deb` too, and is still an AppImage.
  it('gives the AppImage its own, whatever its resources say', () => {
    expect(updaterKind({ platform: 'linux', appImage: true, packageType: undefined })).toBe(
      UpdaterKind.AppImage,
    );
    expect(updaterKind({ platform: 'linux', appImage: true, packageType: 'deb' })).toBe(
      UpdaterKind.AppImage,
    );
  });

  // A package electron-builder makes that Scia does not ship, or resources that say nothing.
  it('gives no updater to a Linux run that is neither', () => {
    expect(
      updaterKind({ platform: 'linux', appImage: false, packageType: undefined }),
    ).toBeUndefined();
    expect(updaterKind({ platform: 'linux', appImage: false, packageType: 'rpm' })).toBeUndefined();
  });

  it('gives no updater where no release carries a package, whatever its package says', () => {
    expect(
      updaterKind({ platform: 'darwin', appImage: false, packageType: undefined }),
    ).toBeUndefined();
    expect(updaterKind({ platform: 'darwin', appImage: true, packageType: 'deb' })).toBeUndefined();
  });
});
