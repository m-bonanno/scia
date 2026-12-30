import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { UpdateCheck, UpdateStage } from '@scia/contracts/bridge';
import { AppImageUpdater, DebUpdater, NsisUpdater } from 'electron-updater';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UpdaterKind } from './engine/updater-kind.ts';
import {
  UPDATE_CHECK_EVERY_MS,
  UPDATE_CHECK_LIMIT_MS,
  UPDATE_RETRY_MS,
  Updates,
} from './engine/updates.ts';
import {
  latestRelease,
  latestYml,
  releasesFeed,
  releasesHost,
  type HeldRequest,
} from './testing/releases-host.ts';
import {
  inside,
  madeUpdater,
  servedApp,
  withDownloaded,
  withInstaller,
} from './testing/updater.ts';
import { createUpdater } from './updater.ts';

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

// electron-updater itself, asking a host that answers only when the spec says so: a hand-made check
// could not show the library joining a new check to one that never ended.
describe('a check GitHub does not answer (#916)', () => {
  interface Timer {
    readonly ms: number;
    readonly run: () => void;
    over: boolean;
  }

  async function updating() {
    await writeFile(
      join(folder, 'app-update.yml'),
      'provider: github\nowner: someone\nrepo: scia\nupdaterCacheDirName: scia-updater\n',
    );
    const timers: Timer[] = [];
    const lines: string[] = [];
    const betas = { on: false };
    const wait = (ms: number, run: () => void) => {
      const timer: Timer = { ms, run, over: false };
      timers.push(timer);
      return () => {
        timer.over = true;
      };
    };
    const record = (event: string) => {
      lines.push(event);
    };
    const log = { info: record, warn: record };
    const { requests, http } = releasesHost();
    const updates = new Updates({
      version: '1.0.0',
      keep: async () => undefined,
      isFile: async () => true,
      betas: async () => betas.on,
      ...createUpdater(log, UpdaterKind.Nsis, {
        app: servedApp(folder),
        relaunch: () => undefined,
        wait,
        http,
      }),
      wait,
      log,
    });
    const waiting = () => timers.filter((timer) => !timer.over);
    return {
      updates,
      requests,
      lines,
      betas,
      waiting,
      // The library reads its file from the disk before it asks.
      asked: async (count: number): Promise<HeldRequest> => {
        await vi.waitFor(() => {
          expect(requests).toHaveLength(count);
        });
        return requests[count - 1]!;
      },
      elapse: (ms: number) => {
        const timer = waiting().find((each) => each.ms === ms);
        expect(timer, `a timer of ${String(ms)} ms`).toBeDefined();
        timer!.over = true;
        timer!.run();
      },
    };
  }
  type Run = Awaited<ReturnType<typeof updating>>;

  // Answers a check whose first request is the `first`th made.
  async function answering({ asked, betas }: Run, first: number, version: string): Promise<void> {
    const bodies = betas.on
      ? [releasesFeed(version), latestYml(version)]
      : [releasesFeed(version), latestRelease(version), latestYml(version)];
    for (const [index, body] of bodies.entries()) (await asked(first + index)).answer(body);
  }
  const msOf = (timers: Timer[]) => timers.map((timer) => timer.ms);

  it('is given up after thirty seconds, for a press: failed, its request ended, the next in an hour', async () => {
    const run = await updating();
    const press = run.updates.check();
    const request = await run.asked(1);
    expect(UPDATE_CHECK_LIMIT_MS).toBe(30_000);
    expect(msOf(run.waiting())).toEqual([UPDATE_CHECK_LIMIT_MS]);

    run.elapse(UPDATE_CHECK_LIMIT_MS);

    expect(await press).toBe(UpdateCheck.Failed);
    expect(request.aborted).toBe(true);
    expect(msOf(run.waiting())).toEqual([UPDATE_RETRY_MS]);
    expect(run.lines).toContain('update_check_failed');
  });

  it('is given up for Scia itself too', async () => {
    const run = await updating();
    run.updates.start();
    const request = await run.asked(1);

    run.elapse(UPDATE_CHECK_LIMIT_MS);

    await vi.waitFor(() => {
      expect(msOf(run.waiting())).toEqual([UPDATE_RETRY_MS]);
    });
    expect(request.aborted).toBe(true);
  });

  it('is given up when only its last request has no answer', async () => {
    const run = await updating();
    const press = run.updates.check();
    (await run.asked(1)).answer(releasesFeed('1.3.0'));
    (await run.asked(2)).answer(latestRelease('1.3.0'));
    const last = await run.asked(3);

    run.elapse(UPDATE_CHECK_LIMIT_MS);

    expect(await press).toBe(UpdateCheck.Failed);
    expect(last.aborted).toBe(true);
  });

  it('is not joined by the next one, which asks GitHub again and gets its answer', async () => {
    const run = await updating();
    const lost = run.updates.check();
    await run.asked(1);
    run.elapse(UPDATE_CHECK_LIMIT_MS);
    await lost;

    const press = run.updates.check();
    await answering(run, 2, '1.3.0');

    expect(await press).toBe(UpdateCheck.Found);
    expect((await run.updates.state()).coming).toEqual({
      version: '1.3.0',
      stage: UpdateStage.Waiting,
    });
    expect(msOf(run.waiting())).toEqual([UPDATE_CHECK_EVERY_MS]);
  });

  it('changes nothing when its answer comes late, nor what is then downloaded', async () => {
    const run = await updating();
    const found = run.updates.check();
    await answering(run, 1, '1.3.0');
    expect(await found).toBe(UpdateCheck.Found);
    run.betas.on = true;
    const lost = run.updates.check();
    await run.asked(4);
    run.elapse(UPDATE_CHECK_LIMIT_MS);
    expect(await lost).toBe(UpdateCheck.Failed);
    const before = await run.updates.state();
    expect(before.coming).toEqual({ version: '1.3.0', stage: UpdateStage.Waiting });

    await answering(run, 4, '1.4.0-beta.1');
    // The library's own line, once it has taken the late answer.
    await vi.waitFor(() => {
      expect(run.lines.filter((line) => line.startsWith('Found version'))).toHaveLength(2);
    });

    expect(await run.updates.state()).toEqual(before);
    expect(msOf(run.waiting())).toEqual([UPDATE_RETRY_MS]);
    run.updates.engineSays({ idle: true });
    expect((await run.asked(6)).path).toContain('/v1.3.0/');
    await run.updates.atQuit({ askedByPerson: true });
  });

  it('ends no request of the download that follows a check that answered', async () => {
    const run = await updating();
    const found = run.updates.check();
    await answering(run, 1, '1.3.0');
    await found;
    run.updates.engineSays({ idle: true });
    const download = await run.asked(4);
    const lost = run.updates.check();
    await run.asked(5);

    run.elapse(UPDATE_CHECK_LIMIT_MS);

    expect(await lost).toBe(UpdateCheck.Failed);
    expect(download.aborted).toBe(false);
    expect((await run.updates.state()).coming?.stage).toBe(UpdateStage.Downloading);
    await run.updates.atQuit({ askedByPerson: true });
  });
});
