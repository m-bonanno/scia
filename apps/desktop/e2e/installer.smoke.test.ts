import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { access, readdir, readFile, stat } from 'node:fs/promises';
import { join, win32 } from 'node:path';
import { promisify } from 'node:util';
import { DownloadStatus } from '@scia/core';
import { type RangeServer, startRangeServer } from '@scia/server/testing/range-server.ts';
import { installTestRoot, type TestRoot } from '@scia/server/testing/test-root.ts';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { YT_DLP_OF_PLATFORM, YT_DLP_VERSION } from '../src/engine/runtime-layout.ts';
import { type InstalledScia, launchInstalled } from './installed.ts';
import { expectLicences } from './licences.ts';
import {
  answerClose,
  downloadsOf,
  paste,
  type Profile,
  rowOf,
  scratchProfile,
  until,
} from './scia.ts';
import { expectYtDlpTrust } from './yt-dlp-trust.ts';

const run = promisify(execFile);

// The installer under test, and the version it was built with (docs/development/release-flow.md).
const INSTALLER = process.env.SCIA_INSTALLER;
const VERSION = process.env.SCIA_VERSION;
// A one-click install for the person (electron-builder.yml, `nsis`): its own folder under
// Programs, named after the app (#79).
const INSTALL_DIR = join(process.env.LOCALAPPDATA ?? '', 'Programs', 'scia');
const EXE = join(INSTALL_DIR, 'Scia.exe');
const UNINSTALLER = join(INSTALL_DIR, 'Uninstall Scia.exe');
// What the packing fetched beside the engine (electron-builder.yml, `extraResources`; ADR 0009).
const YT_DLP = join(INSTALL_DIR, 'resources', 'tools', YT_DLP_OF_PLATFORM.win32!.file);
// NSIS installs in seconds; a cold runner's disk is slow, and an uninstaller hands itself to a
// copy in the temporary folder and returns before it has removed anything.
const INSTALL_LIMIT_MS = 120_000;

// Where electron-builder's installer writes what it installed, under a key named after the app:
// DisplayVersion under the uninstaller's, InstallLocation under the app's own.
const UNINSTALL_KEYS = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall';
// Newer than any version this spec is run with.
const NEWER = '999.0.0';
// Windows' ERROR_PRODUCT_VERSION, the exit code of a refused install (build/installer.nsh).
const REFUSED = 1638;

const reg = async (...args: string[]) => (await run('reg', args, { timeout: 30_000 })).stdout;

// The uninstaller's key of the Scia this spec installed: the one whose uninstaller is in its folder.
const uninstallKey = async () => {
  const blocks = (await reg('query', UNINSTALL_KEYS, '/s', '/v', 'UninstallString')).split(
    /\r?\n\r?\n/,
  );
  const block = blocks.find((it) => it.toLowerCase().includes(UNINSTALLER.toLowerCase()));
  const key = block?.trim().split(/\r?\n/)[0];
  if (key === undefined) throw new Error(`No uninstaller key names ${UNINSTALLER}`);
  return key;
};

// eslint-disable-next-line no-restricted-syntax -- a registry key: a spec for Windows only
const appKey = (uninstall: string) => `HKCU\\Software\\${uninstall.split('\\').at(-1)!}`;

const displayVersion = async (key: string) =>
  /DisplayVersion\s+REG_SZ\s+(\S+)/.exec(await reg('query', key, '/v', 'DisplayVersion'))?.[1];

const setDisplayVersion = (key: string, version: string) =>
  reg('add', key, '/v', 'DisplayVersion', '/t', 'REG_SZ', '/d', version, '/f');

// What an install writes: the program's files and both keys. NSIS keeps the time a file was
// packed as its time of writing; a file it puts there again is created anew.
const footprint = async (key: string) => {
  const stamp = async (path: string) => {
    const { birthtimeMs, mtimeMs, size } = await stat(path);
    return { birthtimeMs, mtimeMs, size };
  };
  return {
    folder: await readdir(INSTALL_DIR),
    exe: await stamp(EXE),
    uninstaller: await stamp(UNINSTALLER),
    uninstallKey: await reg('query', key),
    appKey: await reg('query', appKey(key)),
  };
};

// What Windows opens a .torrent file with, for the person who installs: the program the files
// belong to, and those "Open with" offers (docs/adr/0033).
const CLASSES = win32.join('HKCU', 'Software', 'Classes');
const TORRENT = win32.join(CLASSES, '.torrent');
const PROGRAMS = win32.join(TORRENT, 'OpenWithProgids');
const OWN_TYPE = win32.join(CLASSES, 'Scia.torrent');
const ANOTHER = 'Another.torrent';
const MAGNET = win32.join(CLASSES, 'magnet');
const torrentPrograms = async () => ({
  ownedBy: /REG_SZ\s+(\S+)/.exec(await reg('query', TORRENT, '/ve'))?.[1],
  offered: [...(await reg('query', PROGRAMS)).matchAll(/^\s+(\S+)\s+REG_SZ/gm)]
    .map(([, program]) => program)
    .sort(),
});

// The program Windows itself says opens a magnet: AssocQueryString, for the name of a scheme
// (ASSOCF_IS_PROTOCOL, ASSOCSTR_EXECUTABLE). Nothing is opened.
const magnetProgram = async () => {
  const ask = `
    Add-Type -Namespace Spec -Name Assoc -MemberDefinition '[DllImport("shlwapi.dll", CharSet = CharSet.Unicode)] public static extern int AssocQueryStringW(int flags, int what, string name, string verb, System.Text.StringBuilder answer, ref int length);'
    $answer = New-Object System.Text.StringBuilder 1024
    $length = $answer.Capacity
    [void][Spec.Assoc]::AssocQueryStringW(0x1000, 2, 'magnet', 'open', $answer, [ref]$length)
    $answer.ToString()`;
  const { stdout } = await run('powershell', ['-NoProfile', '-NonInteractive', '-Command', ask], {
    timeout: 60_000,
  });
  return stdout.trim();
};

const exitCodeOf = (attempt: Promise<unknown>) =>
  attempt.then(
    () => 0,
    (error: unknown) => (error as { code?: unknown }).code,
  );

// An error of main's, or of the engine's, which main copies into its log as a line of its own.
const errorsIn = (log: string) => /\[error\]|"level":"error"/.test(log);

const exists = (path: string) =>
  access(path).then(
    () => true,
    () => false,
  );

// The installer is installed on the machine that runs this, over any Scia already there, and
// removed afterwards: never on a person's computer (ADR 0008). The specs are one road, in order.
describe('the installer, installed and started', () => {
  let profile: Profile | undefined;
  let scia: InstalledScia | undefined;
  let host: RangeServer | undefined;
  let held: RangeServer | undefined;
  let secure: RangeServer | undefined;
  let testRoot: TestRoot | undefined;

  beforeAll(async () => {
    if (
      process.env.CI !== 'true' ||
      process.platform !== 'win32' ||
      INSTALLER === undefined ||
      VERSION === undefined
    ) {
      throw new Error(
        'The smoke test installs Scia over the one on this machine: it runs on a Windows CI runner only, with SCIA_INSTALLER and SCIA_VERSION set.',
      );
    }
    profile = await scratchProfile();
  });

  // On a CI runner nothing else of the run is kept.
  afterEach(async ({ task }) => {
    if (task.result?.state === 'fail' && profile !== undefined) {
      console.error(`main.log of ${profile.path}:\n${await profile.log()}`);
    }
  });

  afterAll(async () => {
    await scia?.close();
    await host?.close();
    await held?.close();
    await secure?.close();
    await testRoot?.remove();
    await profile?.remove();
  });

  it('installs silently, into a folder of its own', async () => {
    // A program that .torrent files belong to, there before Scia.
    await reg('add', TORRENT, '/ve', '/d', ANOTHER, '/f');
    await reg('add', PROGRAMS, '/v', ANOTHER, '/t', 'REG_SZ', '/d', '', '/f');

    await run(INSTALLER!, ['/S'], { timeout: INSTALL_LIMIT_MS });

    expect(await exists(EXE)).toBe(true);
    expect(await exists(UNINSTALLER)).toBe(true);
    expect(await displayVersion(await uninstallKey())).toBe(VERSION);
  });

  // The installer reads the version installed from the key every installer writes: a newer one
  // is made there, rather than installed (docs/adr/0018).
  it('refuses, silently and writing nothing, to install over a newer Scia', async () => {
    const key = await uninstallKey();
    await setDisplayVersion(key, NEWER);
    try {
      const before = await footprint(key);

      const code = await exitCodeOf(run(INSTALLER!, ['/S'], { timeout: INSTALL_LIMIT_MS }));

      expect(code).toBe(REFUSED);
      expect(await footprint(key)).toEqual(before);
    } finally {
      await setDisplayVersion(key, VERSION!);
    }
  });

  it('installs the same version again, as a repair', async () => {
    await run(INSTALLER!, ['/S'], { timeout: INSTALL_LIMIT_MS });

    expect(await exists(EXE)).toBe(true);
    expect(await displayVersion(await uninstallKey())).toBe(VERSION);
  });

  // Installed twice by now, the second time over the first.
  it('is offered for .torrent files, which stay of the program they belong to', async () => {
    expect(await torrentPrograms()).toEqual({
      ownedBy: ANOTHER,
      offered: [ANOTHER, 'Scia.torrent'],
    });
    const command = await reg('query', win32.join(OWN_TYPE, 'shell', 'open', 'command'), '/ve');
    expect(command).toContain(`"${EXE}" "%1"`);
  });

  // No program of a runner has them (docs/adr/0041); build/installer.int.test.ts holds the rest.
  it('is what Windows opens a magnet with, where no program has them', async () => {
    expect(await magnetProgram()).toBe(EXE);
    const command = await reg('query', win32.join(MAGNET, 'shell', 'open', 'command'), '/ve');
    expect(command).toContain(`"${EXE}" -- "%1"`);
  });

  // Before Scia starts: it reads the computer's list once.
  it('is on a computer that trusts an authority of its own (#862)', async () => {
    testRoot = await installTestRoot({ env: process.env, platform: process.platform, run });
  });

  it('ships yt-dlp at the version it fixes, and yt-dlp answers', async () => {
    const { stdout } = await run(YT_DLP, ['--version'], { timeout: 60_000 });

    expect(stdout.trim()).toBe(YT_DLP_VERSION);
  });

  it('has yt-dlp trust what the computer trusts, and refuse what a browser refuses (#938)', async () => {
    await expectYtDlpTrust(YT_DLP, testRoot!.authority);
  });

  it('carries the licences of what its bundles are made of (#871)', async () => {
    await expectLicences(join(INSTALL_DIR, 'resources'));
  });

  // As it ships: with no --inspect to reach main by (installed.ts, #115).
  it('starts on a scratch profile as the packaged app of its version', async () => {
    scia = await launchInstalled(profile!, EXE, ['--inspect=0']);

    // Its fuse is off (electron-builder.yml): asked to, main opened no debugger to anyone who can
    // start it. Node says so on the stderr Chromium's own port was read from.
    expect(scia.stderr()).toMatch(/DevTools listening on/);
    expect(scia.stderr()).not.toMatch(/Debugger listening on/);

    const log = await profile!.log();
    expect(log).toContain(`boot { version: '${VERSION!}', packaged: true`);
    // The closing quote matters: the installed id is a prefix of the development one (#199).
    expect(log).toContain("app_id { id: 'app.scia.desktop' }");
    expect(log).toContain('engine_ready');
    // The installed app loads its one native module, which asks Windows which window is in use
    // (ADR 0020): without it every notification would be decided as for another window.
    expect(log).toContain('foreground_ready');
    expect(log).not.toContain('foreground_unavailable');
    expect(errorsIn(log)).toBe(false);
  });

  it('downloads a pasted link from a local host, byte for byte', async () => {
    const body = randomBytes(4 * 1024 * 1024);
    host = await startRangeServer({ body, fileName: 'sample.bin' });

    await paste(scia!.page, host.url);

    await rowOf(scia!.page, 'sample.bin')
      .getByRole('button', { name: 'Show in folder' })
      .waitFor({ timeout: 30_000 });
    const written = await readFile(join(profile!.downloads, 'sample.bin'));
    expect(Buffer.compare(written, body)).toBe(0);
    // The decision on its end was Windows' own, asked through koffi in the installed app (ADR 0020).
    await until(async () => /downloads_ended {[^}]*asked: 'answered'/.test(await profile!.log()));
  });

  it('downloads, byte for byte, from an https host signed by an authority only the computer trusts (#862)', async () => {
    const body = randomBytes(4 * 1024 * 1024);
    secure = await startRangeServer({
      body,
      fileName: 'signed-again.bin',
      tls: testRoot!.authority.signs(),
    });
    expect(secure.url).toMatch(/^https:/);

    await paste(scia!.page, secure.url);

    await rowOf(scia!.page, 'signed-again.bin')
      .getByRole('button', { name: 'Show in folder' })
      .waitFor({ timeout: 30_000 });
    const written = await readFile(join(profile!.downloads, 'signed-again.bin'));
    expect(Buffer.compare(written, body)).toBe(0);
  });

  // Started as Windows starts it, with the profile of this spec: a quote in the magnet, which a web
  // page writes, made several arguments of it, and what follows it is no option of any program.
  it('takes a magnet, and nothing a page wrote after it', async () => {
    const magnet = `magnet:?xt=urn:btih:${'c'.repeat(40)}&dn=Clicked.magnet`;
    const elsewhere = join(profile!.path, 'elsewhere');

    await run(
      EXE,
      [`--user-data-dir=${profile!.path}`, '--', magnet, `--user-data-dir=${elsewhere}`],
      { timeout: 60_000 },
    );

    const row = rowOf(scia!.page, 'Clicked.magnet');
    await row.waitFor({ timeout: 30_000 });
    expect(await exists(elsewhere)).toBe(false);
    await row.getByRole('button', { name: 'Remove', exact: true }).click();
    await row.waitFor({ state: 'detached' });
  });

  // An update by hand: the installer tells the Scia that runs that its session ends, and Scia
  // writes its state and ends before anything is replaced (build/installer.nsh, #13).
  it('is closed with its state written by an installer run during a download, which goes on at its next start', async () => {
    const body = randomBytes(8 * 1024 * 1024);
    held = await startRangeServer({
      body,
      fileName: 'during-install.bin',
      holdAfterBytes: 256 * 1024,
    });
    await paste(scia!.page, held.url);
    await until(async () =>
      (await downloadsOf(scia!.page)).some((download) => download.downloadedBytes > 0),
    );
    let ended = false;
    void scia!.exited.then(() => {
      ended = true;
    });

    await run(INSTALLER!, ['/S'], { timeout: INSTALL_LIMIT_MS });

    // The installer waited for it: it ended before the installer did.
    expect(ended).toBe(true);
    await scia!.close();
    const log = await profile!.log();
    // Read from this end on: the profile has quit before.
    const thisEnd = log.slice(log.lastIndexOf('session_ended'));
    // The stop's lines, in every run: how long the engine took, step by step, to stop under an
    // installer that writes Scia's files meanwhile — once it was ended before it wrote its state
    // (#428).
    console.warn(
      `the stop during the installer run:\n${thisEnd
        .split('\n')
        .filter((line) =>
          /session_ended|stopping|downloads_stopped|"stopped"|engine_stop_limit_passed|engine_exit_limit_passed|\squit\s*$/.test(
            line,
          ),
        )
        .join('\n')}`,
    );
    expect(log).toMatch(/session_ended {[^}]*'close-app'/);
    // What the engine wrote as it stopped: a download it was stopping is `queued`, and its
    // `stopped`, relayed from its output, which the stop reads to its end (#273), comes before
    // quit's own last line. An engine still stopping at main's limit is killed, and the log says
    // so: the bound working, not a state lost — on a runner whose disk the installer was writing,
    // an engine that stops in a tenth of a second once took longer than the limit (#428). A kill
    // can land before the state is written, which stays `downloading` at its last checkpoint, or
    // after, with `queued` and even `stopped` written. Either way the download goes on at the next
    // start, byte for byte, below.
    const state = JSON.parse(
      await readFile(join(profile!.path, 'engine', 'state.json'), 'utf8'),
    ) as { downloads: { fileName: string; status: string; segments: { downloaded: number }[] }[] };
    const during = state.downloads.find((download) => download.fileName === 'during-install.bin');
    if (thisEnd.includes('engine_stop_limit_passed')) {
      expect([DownloadStatus.Downloading, DownloadStatus.Queued]).toContain(during?.status);
    } else {
      expect(during?.status).toBe(DownloadStatus.Queued);
      expect(thisEnd).toMatch(/"event":"stopped"[\s\S]*\squit\s*$/);
    }
    expect(during?.segments.some((segment) => segment.downloaded > 0)).toBe(true);
    // Quit's own last line, written once the engine's process has ended: Scia ended itself, not
    // Electron at once.
    expect(log).toMatch(/\squit\s*$/);
    expect(log).not.toContain('update_installing');

    held.release();
    scia = await launchInstalled(profile!, EXE);

    await rowOf(scia.page, 'during-install.bin')
      .getByRole('button', { name: 'Show in folder' })
      .waitFor({ timeout: 60_000 });
    const written = await readFile(join(profile!.downloads, 'during-install.bin'));
    expect(Buffer.compare(written, body)).toBe(0);
  });

  it('quits when its window is closed with nothing to download', async () => {
    let ended = false;
    void scia!.exited.then(() => {
      ended = true;
    });

    await scia!.closeWindow();
    await answerClose(scia!.page, 'Quit Scia');

    await until(() => ended);
    // Its hosts and the connection to its port, which outlive it.
    await scia!.close();
    scia = undefined;
    const log = await profile!.log();
    expect(log).toMatch(/\bquit\b/);
    // Over the whole run, not only at its start.
    expect(errorsIn(log)).toBe(false);
    // A release's version updates itself (ADR 0007): what was tried is what is uninstalled.
    expect(log).not.toContain('update_installing');
  });

  it('uninstalls silently, leaving no program behind', async () => {
    await run(UNINSTALLER, ['/S'], { timeout: INSTALL_LIMIT_MS });

    // The uninstaller removes the program, then itself, then its folder: the folder is the end.
    await until(async () => !(await exists(INSTALL_DIR)), INSTALL_LIMIT_MS);
    // Nor its name among the programs of a .torrent file.
    expect(await torrentPrograms()).toEqual({ ownedBy: ANOTHER, offered: [ANOTHER] });
    expect(await exitCodeOf(reg('query', OWN_TYPE))).not.toBe(0);
    // Nor anything of it for magnets.
    for (const gone of [MAGNET, win32.join(CLASSES, 'Scia.magnet')]) {
      expect(await exitCodeOf(reg('query', gone))).not.toBe(0);
    }
  });
});
