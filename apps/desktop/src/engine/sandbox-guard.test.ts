import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isAppImage, RefusalCause, sandboxRefusal } from './sandbox-guard.ts';

const TITLE = 'Scia cannot start without its sandbox';
const namespaces = (refused: boolean) => {
  const asked = { count: 0 };
  return {
    asked,
    ask: () => {
      asked.count += 1;
      return Promise.resolve(refused);
    },
  };
};

describe('sandboxRefusal', () => {
  it('never refuses a run that is not packaged: a development run and the E2E suite start', async () => {
    const { ask, asked } = namespaces(true);
    expect(
      await sandboxRefusal({ packaged: false, noSandbox: true, appImage: true }, ask),
    ).toBeUndefined();
    expect(
      await sandboxRefusal({ packaged: false, noSandbox: true, appImage: false }, ask),
    ).toBeUndefined();
    expect(asked.count).toBe(0);
  });

  it('lets a packaged Scia start with its sandbox, asking the system nothing', async () => {
    const { ask, asked } = namespaces(true);
    expect(
      await sandboxRefusal({ packaged: true, noSandbox: false, appImage: true }, ask),
    ).toBeUndefined();
    expect(
      await sandboxRefusal({ packaged: true, noSandbox: false, appImage: false }, ask),
    ).toBeUndefined();
    expect(asked.count).toBe(0);
  });

  it('blames the system and points to the .deb when it refuses the AppImage its namespaces', async () => {
    const refusal = await sandboxRefusal(
      { packaged: true, noSandbox: true, appImage: true },
      namespaces(true).ask,
    );

    expect(refusal?.cause).toBe(RefusalCause.System);
    expect(refusal?.title).toBe(TITLE);
    expect(refusal?.body).toContain("does not let the AppImage use Chromium's sandbox");
    expect(refusal?.body).toContain('.deb');
  });

  // electron-builder's AppRun adds the switch only when the system refuses the namespaces: an
  // AppImage given it on a system that allows them was given it by hand.
  it('says the switch was given, not the system, for an AppImage the system lets sandbox', async () => {
    const refusal = await sandboxRefusal(
      { packaged: true, noSandbox: true, appImage: true },
      namespaces(false).ask,
    );

    expect(refusal?.cause).toBe(RefusalCause.Switch);
    expect(refusal?.title).toBe(TITLE);
    expect(refusal?.body).toContain('--no-sandbox');
    expect(refusal?.body).not.toContain('.deb');
    expect(refusal?.body).not.toContain('system');
  });

  it('says the switch was given for any other package, asking the system nothing', async () => {
    const { ask, asked } = namespaces(true);
    const refusal = await sandboxRefusal({ packaged: true, noSandbox: true, appImage: false }, ask);

    expect(refusal?.cause).toBe(RefusalCause.Switch);
    expect(refusal?.body).toContain('--no-sandbox');
    expect(refusal?.body).not.toContain('.deb');
    expect(asked.count).toBe(0);
  });
});

describe('isAppImage', () => {
  const appDir = join('/tmp', '.mount_Scia.abc');

  it('is an AppImage when the executable runs from inside the AppImage it was mounted from', () => {
    expect(isAppImage({ appDir, execPath: join(appDir, 'scia') })).toBe(true);
  });

  // APPDIR is inherited: a Scia started from a shell an AppImage started is not one.
  it('is not an AppImage when the executable runs from elsewhere, whatever it inherited', () => {
    expect(isAppImage({ appDir, execPath: join('/opt', 'Scia', 'scia') })).toBe(false);
    expect(isAppImage({ appDir, execPath: `${appDir}-other${join('/', 'scia')}` })).toBe(false);
    expect(isAppImage({ appDir: undefined, execPath: join(appDir, 'scia') })).toBe(false);
    expect(isAppImage({ appDir, execPath: appDir })).toBe(false);
  });

  // Held on Windows, where `relative` answers a path on another drive whole; CI runs it there.
  it('is not an AppImage when the executable is on another drive than APPDIR', () => {
    expect(isAppImage({ appDir: 'C:\\Scia', execPath: 'D:\\Scia\\scia.exe' })).toBe(false);
  });
});
