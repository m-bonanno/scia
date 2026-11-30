import { mkdtemp, readdir, readFile, rm, writeFile, chmod } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { AppImageUpdater, DebUpdater, NsisUpdater } from 'electron-updater';
import type { AppAdapter } from 'electron-updater/out/AppAdapter';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UpdaterKind } from './engine/updater-kind.ts';
import { configuredUpdater } from './updater.ts';

const log = { info: () => undefined, warn: () => undefined };
const NO_STAGING_ID = '00000000-0000-0000-0000-000000000000';

let folder: string;
const relaunched: string[] = [];

// electron-updater's own seam: every updater takes the app it serves as its second argument.
const fakeApp = (): AppAdapter => ({
  version: '1.0.0',
  name: 'Scia',
  isPackaged: true,
  appUpdateConfigPath: join(folder, 'app-update.yml'),
  userDataPath: join(folder, 'user-data'),
  baseCachePath: join(folder, 'cache'),
  whenReady: () => Promise.resolve(),
  relaunch: () => {
    relaunched.push('app');
  },
  quit: () => undefined,
  onQuit: () => undefined,
});

// What a test reads and stubs of an updater's protected members.
interface Inside {
  stagingUserIdPromise: { value: Promise<string> };
  doInstall(options: { isSilent: boolean; isForceRunAfter: boolean }): boolean;
  determineSudoCommand(): string;
  runCommandWithSudoIfNeeded(command: string[]): string;
  isRunningAsRoot(): boolean;
}
const inside = (updater: object) => updater as unknown as Inside;
const withInstaller = (updater: object, path: string) => {
  Object.defineProperty(updater, 'installerPath', { get: () => path });
};

const make = (kind: UpdaterKind) =>
  configuredUpdater(log, kind, {
    app: fakeApp(),
    relaunchFrom: (path) => {
      relaunched.push(path);
    },
  });

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'scia-updater-'));
  relaunched.length = 0;
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await chmod(folder, 0o755).catch(() => undefined);
  await rm(folder, { recursive: true, force: true });
});

describe('configuredUpdater', () => {
  it.each([
    [UpdaterKind.Nsis, NsisUpdater],
    [UpdaterKind.AppImage, AppImageUpdater],
    [UpdaterKind.Deb, DebUpdater],
  ] as const)(
    'makes the %s updater with its own install on quit off and no id of the person',
    async (kind, kindClass) => {
      const updater = make(kind);

      expect(updater).toBeInstanceOf(kindClass);
      expect(updater.autoInstallOnAppQuit).toBe(false);
      expect(updater.autoDownload).toBe(false);
      expect(updater.allowDowngrade).toBe(false);
      expect(await inside(updater).stagingUserIdPromise.value).toBe(NO_STAGING_ID);
      // The id is never read from, or written to, the profile.
      expect(await readdir(folder)).toEqual([]);
    },
  );
});

describe('the .deb updater', () => {
  const debOf = (sudo: string, run: (command: string[]) => string) => {
    const updater = inside(make(UpdaterKind.Deb));
    withInstaller(updater, join(folder, 'Scia-1.1.0.deb'));
    const commands: string[][] = [];
    updater.isRunningAsRoot = () => false;
    updater.determineSudoCommand = () => sudo;
    updater.runCommandWithSudoIfNeeded = (command) => {
      commands.push(command);
      return run(command);
    };
    return { updater, commands };
  };

  // A sudo with no terminal would wait for a password nobody can type.
  it('installs nothing where the system has no graphical prompt for the password', () => {
    const { updater, commands } = debOf('sudo', () => '');

    expect(updater.doInstall({ isSilent: true, isForceRunAfter: true })).toBe(false);
    expect(commands).toEqual([]);
    expect(relaunched).toEqual([]);
  });

  // One refusal ends the install: no apt-get install -f, which would ask the password again.
  it('runs dpkg once and nothing after when the install fails or the password is refused', () => {
    const { updater, commands } = debOf('pkexec', () => {
      throw new Error('Request dismissed');
    });

    expect(updater.doInstall({ isSilent: true, isForceRunAfter: true })).toBe(false);
    expect(commands).toEqual([['dpkg', '-i', join(folder, 'Scia-1.1.0.deb')]]);
    expect(relaunched).toEqual([]);
  });

  it('installs with dpkg through the prompt, and starts Scia again only when asked', () => {
    const asked = debOf('pkexec', () => '');
    expect(asked.updater.doInstall({ isSilent: true, isForceRunAfter: true })).toBe(true);
    expect(asked.commands).toEqual([['dpkg', '-i', join(folder, 'Scia-1.1.0.deb')]]);
    expect(relaunched).toEqual(['app']);

    relaunched.length = 0;
    const atQuit = debOf('pkexec', () => '');
    expect(atQuit.updater.doInstall({ isSilent: true, isForceRunAfter: false })).toBe(true);
    expect(relaunched).toEqual([]);
  });
});

describe('the AppImage updater', () => {
  const appImageIn = async () => {
    const old = join(folder, 'Scia.AppImage');
    const downloaded = join(folder, 'update.AppImage');
    await writeFile(old, 'old');
    await writeFile(downloaded, 'new');
    vi.stubEnv('APPIMAGE', old);
    const updater = inside(make(UpdaterKind.AppImage));
    withInstaller(updater, downloaded);
    return { updater, old };
  };

  // Its file and the launchers that point at it start the new version.
  it('replaces the AppImage in place, under its own name, and starts that file when asked', async () => {
    const { updater, old } = await appImageIn();

    expect(updater.doInstall({ isSilent: true, isForceRunAfter: true })).toBe(true);
    expect(await readFile(old, 'utf8')).toBe('new');
    expect((await readdir(folder)).sort()).toEqual(['Scia.AppImage']);
    expect(relaunched).toEqual([old]);
  });

  it('starts nothing after an install at the quit', async () => {
    const { updater } = await appImageIn();

    expect(updater.doInstall({ isSilent: true, isForceRunAfter: false })).toBe(true);
    expect(relaunched).toEqual([]);
  });

  // Nothing is removed before Scia knows it can put the new file in its place.
  it('leaves the old AppImage as it was where its folder cannot be written', async () => {
    const { updater, old } = await appImageIn();
    await chmod(folder, 0o555);

    expect(updater.doInstall({ isSilent: true, isForceRunAfter: true })).toBe(false);
    expect(await readFile(old, 'utf8')).toBe('old');
    expect(relaunched).toEqual([]);
  });

  // A relative path is read from wherever Scia was started: the file it names is not trusted.
  it('installs nothing for an APPIMAGE that is not an absolute path, even one that names it', async () => {
    const { updater, old } = await appImageIn();
    vi.stubEnv('APPIMAGE', relative(process.cwd(), old));

    expect(updater.doInstall({ isSilent: true, isForceRunAfter: true })).toBe(false);
    expect(await readFile(old, 'utf8')).toBe('old');
    expect(relaunched).toEqual([]);
  });
});
