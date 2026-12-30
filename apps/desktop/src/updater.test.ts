import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AppImageUpdater, DebUpdater, NsisUpdater } from 'electron-updater';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { UpdaterKind } from './engine/updater-kind.ts';
import { inside, madeUpdater, withDownloaded, withInstaller } from './testing/updater.ts';

const NO_STAGING_ID = '00000000-0000-0000-0000-000000000000';

let folder: string;

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'scia-updater-'));
});

afterEach(async () => {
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
      const { updater } = madeUpdater(kind, folder);

      expect(updater).toBeInstanceOf(kindClass);
      expect(updater.autoInstallOnAppQuit).toBe(false);
      expect(updater.autoDownload).toBe(false);
      expect(updater.allowDowngrade).toBe(false);
      expect(await inside(updater).stagingUserIdPromise.value).toBe(NO_STAGING_ID);
      // The id is never read from, or written to, the profile.
      expect(await readdir(folder)).toEqual([]);
    },
  );

  // The release carries the whole installer, not a web installer that fetches a package.
  it('takes no web installer on Windows', () => {
    const { updater } = madeUpdater(UpdaterKind.Nsis, folder);

    expect(updater).toHaveProperty('disableWebInstaller', true);
  });
});

// electron-updater says where it put an update: under the person's own folder (#829).
it.each(['info', 'warn'] as const)(
  'writes %s lines of electron-updater with no path of the person’s',
  (level) => {
    const { updater, lines } = madeUpdater(UpdaterKind.Nsis, folder);

    updater.logger?.[level](
      'New version 1.2.0 has been downloaded to C:\\Users\\ada\\AppData\\Local\\scia-updater\\pending\\Scia.exe',
    );

    expect(JSON.stringify(lines)).toContain('New version 1.2.0 has been downloaded to <path>');
    expect(JSON.stringify(lines)).not.toContain('ada');
  },
);

describe('the downloaded file', () => {
  it.each([UpdaterKind.Nsis, UpdaterKind.AppImage, UpdaterKind.Deb])(
    'is none for the %s updater before a download',
    (kind) => {
      expect(madeUpdater(kind, folder).updater.downloadedFile()).toBeUndefined();
    },
  );

  // The .deb's installerPath is escaped for a shell (electron-updater's LinuxUpdater): the file
  // shown to the person is the one on the disk (#455).
  it.each([UpdaterKind.Nsis, UpdaterKind.AppImage, UpdaterKind.Deb])(
    'is the file on the disk for the %s updater, never a path escaped for a shell',
    (kind) => {
      const file = join(folder, 'a cache (1)', 'Scia-1.1.0.deb');
      const { updater } = madeUpdater(kind, folder);
      withDownloaded(updater, file);

      expect(updater.downloadedFile()).toBe(file);
    },
  );

  it("differs from the .deb updater's installerPath where a shell would read the path apart", () => {
    const file = join(folder, 'a cache', 'Scia-1.1.0.deb');
    const { updater } = madeUpdater(UpdaterKind.Deb, folder);
    withDownloaded(updater, file);

    expect(Reflect.get(updater, 'installerPath')).not.toBe(file);
  });
});

describe('the .deb updater', () => {
  const deb = join('/tmp', 'scia-updater-cache', 'Scia-1.1.0.deb');
  const debOf = (sudo: string, run: (command: string[]) => string) => {
    const made = madeUpdater(UpdaterKind.Deb, folder);
    const updater = inside(made.updater);
    withInstaller(updater, deb);
    const commands: string[][] = [];
    updater.isRunningAsRoot = () => false;
    updater.determineSudoCommand = () => sudo;
    updater.runCommandWithSudoIfNeeded = (command) => {
      commands.push(command);
      return run(command);
    };
    return { ...made, doInstall: updater.doInstall.bind(updater), commands };
  };
  const logged = (lines: { event: string }[]) => lines.map(({ event }) => event);

  // A sudo with no terminal would wait for a password nobody can type.
  it('installs nothing, and says so, where the system has no graphical prompt for the password', () => {
    const { doInstall, commands, relaunched, lines } = debOf('sudo', () => '');

    expect(doInstall({ isSilent: true, isForceRunAfter: true })).toBe(false);
    expect(commands).toEqual([]);
    expect(relaunched).toEqual([]);
    expect(logged(lines)).toContain('updater_error');
  });

  // apt resolves the package's dependencies before it unpacks anything: a missing one fails with
  // nothing changed (the owner, #419: "apt-get install"); and it removes none of the person's
  // packages for it (`--no-remove`: a version that would need one is refused). One command, one
  // prompt.
  it('installs with apt-get, once, through the prompt, and starts Scia again only when asked', () => {
    const asked = debOf('pkexec', () => '');
    expect(asked.doInstall({ isSilent: true, isForceRunAfter: true })).toBe(true);
    expect(asked.commands).toEqual([['apt-get', 'install', '-y', '--no-remove', deb]]);
    // By Scia's own start, which a file opened with this one is no part of (#598).
    expect(asked.relaunched).toEqual(['scia']);

    const atQuit = debOf('pkexec', () => '');
    expect(atQuit.doInstall({ isSilent: true, isForceRunAfter: false })).toBe(true);
    expect(atQuit.relaunched).toEqual([]);
  });

  it('asks nothing again, starts nothing, and says so when the install fails or the password is refused', () => {
    const { doInstall, commands, relaunched, lines } = debOf('pkexec', () => {
      throw new Error('Request dismissed');
    });

    expect(doInstall({ isSilent: true, isForceRunAfter: true })).toBe(false);
    expect(commands).toEqual([['apt-get', 'install', '-y', '--no-remove', deb]]);
    expect(relaunched).toEqual([]);
    expect(logged(lines)).toContain('updater_error');
  });
});
