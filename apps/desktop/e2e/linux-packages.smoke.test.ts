import { execFile, spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { access, mkdtemp, open, readdir, readFile, rm, stat, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { DownloadStatus } from '@scia/core';
import {
  type RangeServer,
  type RangeServerOptions,
  startRangeServer,
} from '@scia/server/testing/range-server.ts';
import { installTestRoot, type TestRoot } from '@scia/server/testing/test-root.ts';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { YT_DLP_OF_PLATFORM, YT_DLP_VERSION } from '../src/engine/runtime-layout.ts';
import {
  closeManagedWindow,
  type InstalledScia,
  launchInstalled,
  type ManagedWindow,
  windowsOf,
} from './installed.ts';
import { expectLicences } from './licences.ts';
import { isRenderer, processesUnder } from './linux-processes.ts';
import {
  answerClose,
  downloadsOf,
  endProcess,
  paste,
  type Profile,
  rowOf,
  scratchProfile,
  until,
  within,
} from './scia.ts';
import { expectYtDlpTrust } from './yt-dlp-trust.ts';

const run = promisify(execFile);

// The packages under test, and the version they were built with (docs/development/release-flow.md).
const APPIMAGE = process.env.SCIA_APPIMAGE;
const DEB = process.env.SCIA_DEB;
const VERSION = process.env.SCIA_VERSION;
const YT_DLP = YT_DLP_OF_PLATFORM.linux!;
// Where the .deb installs Scia, and what its menu entry starts (electron-builder's deb target).
const DEB_DIR = '/opt/Scia';
const DEB_DESKTOP_FILE = '/usr/share/applications/scia.desktop';
// What a software centre reads for Scia (#434): the metainfo as committed, and its summary as the
// control file's synopsis (src/engine/linux-metadata.test.ts holds them equal to the yml).
const METAINFO = join(import.meta.dirname, '..', 'build', 'linux', 'app.scia.desktop.metainfo.xml');
const DEB_METAINFO = '/usr/share/metainfo/app.scia.desktop.metainfo.xml';
// apt resolves the .deb's dependencies on a cold runner: tens of seconds, at times more.
const APT_LIMIT_MS = 300_000;
const REMOVE_LIMIT_MS = 120_000;

// An error of main's, or of the engine's, which main copies into its log as a line of its own.
const errorsIn = (log: string) => /\[error\]|"level":"error"/.test(log);

const exists = (path: string) =>
  access(path).then(
    () => true,
    () => false,
  );

const sha256Of = async (path: string) =>
  createHash('sha256')
    .update(await readFile(path))
    .digest('hex');

// What the packing put beside the engine (electron-builder.yml, `extraResources`; ADR 0009):
// executable, the build fixed by its checksum, answering with its version.
async function expectShippedYtDlp(resources: string): Promise<void> {
  const ytDlp = join(resources, 'tools', YT_DLP.file);
  expect((await stat(ytDlp)).mode & 0o111).not.toBe(0);
  expect(await sha256Of(ytDlp)).toBe(YT_DLP.sha256);
  const { stdout } = await run(ytDlp, ['--version'], { timeout: 60_000 });
  expect(stdout.trim()).toBe(YT_DLP_VERSION);
}

async function expectResources(resources: string): Promise<void> {
  await expectShippedYtDlp(resources);
  await expectLicences(resources);
}

// What GLib says opens a .torrent file and a magnet: the program a desktop takes, and every one that
// names the type (docs/adr/0033, docs/adr/0041).
const torrentPrograms = async () =>
  (
    await Promise.all(
      ['application/x-bittorrent', 'x-scheme-handler/magnet'].map((type) =>
        run('gio', ['mime', type]),
      ),
    )
  )
    .map(({ stdout }) => stdout)
    .join('');

// The command of a .desktop entry's `Exec=` line, without the field codes a launcher fills in.
function execOf(desktopEntry: string): string[] {
  const exec = /^Exec=(.*)$/m.exec(desktopEntry)?.[1];
  if (exec === undefined) throw new Error(`No Exec= line in:\n${desktopEntry}`);
  return exec.split(/\s+/).filter((word) => word !== '' && !/^%[a-zA-Z]$/.test(word));
}

// Started as it ships, with its sandbox: every renderer under seccomp-bpf, nothing given
// --no-sandbox (docs/adr/0027). Read from /proc, under the process the spec started.
async function expectSandboxed(scia: InstalledScia): Promise<void> {
  const processes = await processesUnder(scia.pid);
  // Printed when a hold fails: what was read is what the runner alone shows.
  const seen = processes
    .map(
      ({ pid, seccomp, cmdline }) =>
        `${String(pid)} seccomp=${String(seccomp)} ${cmdline.join(' ')}`,
    )
    .join('\n');
  const renderers = processes.filter(isRenderer);
  expect(renderers.length, seen).toBeGreaterThan(0);
  for (const renderer of renderers) expect(renderer.seccomp, seen).toBe(2);
  for (const { cmdline } of processes) expect(cmdline, seen).not.toContain('--no-sandbox');
}

async function expectStartedAsPackaged(profile: Profile): Promise<void> {
  const log = await profile.log();
  expect(log).toContain(`boot { version: '${VERSION!}', packaged: true`);
  expect(log).toContain('engine_ready');
  expect(errorsIn(log)).toBe(false);
}

interface Served {
  readonly host: RangeServer;
  readonly fileName: string;
  readonly body: Buffer;
}

async function expectDownloads(scia: InstalledScia, profile: Profile, served: Served) {
  await paste(scia.page, served.host.url);
  await rowOf(scia.page, served.fileName)
    .getByRole('button', { name: 'Show in folder' })
    .waitFor({ timeout: 30_000 });
  const written = await readFile(join(profile.downloads, served.fileName));
  expect(Buffer.compare(written, served.body)).toBe(0);
}

// Closed by its window with nothing to download, Scia quits; over the whole run nothing failed and
// no update was installed at the quit (ADR 0007): what was tried is what is removed.
async function expectQuitsWhenClosed(scia: InstalledScia, profile: Profile): Promise<void> {
  let ended = false;
  void scia.exited.then(() => {
    ended = true;
  });

  await scia.closeWindow();
  await answerClose(scia.page, 'Quit Scia');

  await until(() => ended);
  // Its hosts and the connection to its port, which outlive it.
  await scia.close();
  const log = await profile.log();
  expect(log).toMatch(/\bquit\b/);
  expect(errorsIn(log)).toBe(false);
  expect(log).not.toContain('update_installing');
}

const debInstalled = async () =>
  run('dpkg-query', ['-W', '-f=${Status}', 'scia']).then(
    ({ stdout }) => stdout.includes('install ok installed'),
    () => false,
  );

// The AppImage is run as a person runs it, and the .deb installed as a person installs it, on the
// runner that runs this, then removed: never on a person's computer (ADR 0008, docs/adr/0027). The
// specs are one road, in order.
describe.skipIf(process.platform !== 'linux')('the Linux packages, run and installed', () => {
  const profiles: Profile[] = [];
  let profile: Profile | undefined;
  let scia: InstalledScia | undefined;
  const hosts: RangeServer[] = [];
  let testRoot: TestRoot | undefined;
  let exe: string[] = [];

  const newProfile = async () => {
    profile = await scratchProfile();
    profiles.push(profile);
    return profile;
  };
  const newHost = async (fileName: string, tls?: RangeServerOptions['tls']): Promise<Served> => {
    const body = randomBytes(4 * 1024 * 1024);
    const host = await startRangeServer({ body, fileName, ...(tls === undefined ? {} : { tls }) });
    hosts.push(host);
    return { host, fileName, body };
  };

  beforeAll(async () => {
    if (
      process.env.CI !== 'true' ||
      APPIMAGE === undefined ||
      DEB === undefined ||
      VERSION === undefined
    ) {
      throw new Error(
        'The smoke test installs Scia on this machine: it runs on a Linux CI runner only, with SCIA_APPIMAGE, SCIA_DEB and SCIA_VERSION set.',
      );
    }
    await newProfile();
  });

  // On a CI runner nothing else of the run is kept.
  afterEach(async ({ task }) => {
    if (task.result?.state === 'fail' && profile !== undefined) {
      console.error(`main.log of ${profile.path}:\n${await profile.log()}`);
    }
  });

  afterAll(async () => {
    await scia?.close();
    for (const host of hosts) await host.close();
    await testRoot?.remove();
    for (const each of profiles) await each.remove();
    if (await debInstalled()) {
      await run('sudo', ['apt-get', 'remove', '-y', 'scia'], { timeout: APT_LIMIT_MS });
    }
  });

  // A static runtime: Ubuntu 22.04 and later do not install libfuse2 (electron-builder.yml). The
  // default runtime loads it with dlopen(), which `readelf -d` does not list: its name is looked for
  // in the runtime's own bytes, the ones before the squashfs the AppImage holds.
  it('runs the AppImage with no need of libfuse.so.2', async () => {
    const { stdout } = await run(resolve(APPIMAGE!), ['--appimage-offset'], { timeout: 30_000 });
    const runtimeBytes = Number(stdout.trim());
    expect(runtimeBytes).toBeGreaterThan(0);
    const file = await open(resolve(APPIMAGE!));
    try {
      const runtime = Buffer.alloc(runtimeBytes);
      await file.read(runtime, 0, runtimeBytes, 0);

      expect(runtime.includes('libfuse.so.2')).toBe(false);
    } finally {
      await file.close();
    }
  });

  it('holds yt-dlp as it ships, and a desktop entry that keeps the sandbox', async () => {
    const into = await mkdtemp(join(tmpdir(), 'scia-appimage-'));
    try {
      await run(resolve(APPIMAGE!), ['--appimage-extract'], { cwd: into, timeout: 120_000 });
      const root = join(into, 'squashfs-root');

      await expectResources(join(root, 'resources'));
      const desktopFile = (await readdir(root)).find((name) => name.endsWith('.desktop'));
      expect(desktopFile).toBeDefined();
      const entry = await readFile(join(root, desktopFile!), 'utf8');
      expect(execOf(entry)).not.toContain('--no-sandbox');
      expect(entry).toMatch(/^MimeType=application\/x-scia;$/m);
    } finally {
      await rm(into, { recursive: true, force: true });
    }
  });

  // A refused start: the log says why and with which cause, the box shows, no engine starts, and
  // Scia exits 1 once the box is closed (engine/sandbox-guard.ts).
  const expectRefused = async (args: readonly string[], cause: string) => {
    const refused = await scratchProfile();
    profiles.push(refused);
    const child = spawn(resolve(APPIMAGE!), [...args, `--user-data-dir=${refused.path}`], {
      stdio: 'ignore',
    });
    const exitCode = new Promise<number | null>((ended, failed) => {
      child.once('exit', (code) => {
        ended(code);
      });
      child.once('error', failed);
    });
    const pid = child.pid;
    if (pid === undefined) throw new Error(`The AppImage did not start: ${String(await exitCode)}`);
    try {
      const said = new RegExp(`sandbox_refused {[^}]*appImage: true, cause: '${cause}'`);
      await until(async () => said.test(await refused.log()));
      let box: ManagedWindow[] = [];
      await until(async () => {
        box = await windowsOf(pid);
        return box.length > 0;
      });
      // The box's own words are drawn by GTK, where no spec reads them: its window is held.
      expect(box, JSON.stringify(box)).toHaveLength(1);
      // The engine is a utility process of its own (apps/desktop/CLAUDE.md, "Process model").
      const processes = await processesUnder(pid);
      expect(
        processes.filter(({ cmdline }) =>
          cmdline.includes('--utility-sub-type=node.mojom.NodeService'),
        ),
      ).toEqual([]);
      expect(await refused.log()).not.toContain('engine_ready');

      await closeManagedWindow(box[0]!);

      expect(await within(exitCode, 30_000, 'Scia did not exit once its box was closed')).toBe(1);
    } finally {
      await endProcess(pid);
    }
  };

  // Typed by hand, on a runner whose restriction the action lifted: the box says the switch was
  // given, not that the system refused.
  it('refuses to start with --no-sandbox typed: logs why, says it in a box, starts no engine, exits 1', async () => {
    await expectRefused(['--no-sandbox'], 'switch');
  });

  // Ubuntu's restriction on unprivileged user namespaces, put back for this spec alone: AppRun
  // adds --no-sandbox by itself, and the box blames the system and points to the .deb. The
  // runner is thrown away after the job; the restriction is lifted again for the specs after it.
  it('refuses to start where the system refuses its sandbox: AppRun adds the switch, the box says why', async () => {
    const restriction = 'kernel.apparmor_restrict_unprivileged_userns';
    await run('sudo', ['sysctl', '-w', `${restriction}=1`]);
    try {
      await expectRefused([], 'system');
    } finally {
      await run('sudo', ['sysctl', '-w', `${restriction}=0`]);
    }
  });

  // Before Scia starts: it reads the computer's list once.
  it('is on a computer that trusts an authority of its own (#862)', async () => {
    testRoot = await installTestRoot({ env: process.env, platform: process.platform, run });
  });

  it('starts the AppImage on a scratch profile, packaged and sandboxed', async () => {
    exe = [resolve(APPIMAGE!)];
    scia = await launchInstalled(profile!, exe[0]!);

    await expectStartedAsPackaged(profile!);
    await expectSandboxed(scia);
  });

  it('downloads a pasted link from a local host with the AppImage, byte for byte', async () => {
    await expectDownloads(scia!, profile!, await newHost('appimage.bin'));
  });

  it('downloads, byte for byte, from an https host signed by an authority only the computer trusts, with the AppImage (#862)', async () => {
    const served = await newHost('appimage-signed-again.bin', testRoot!.authority.signs());
    expect(served.host.url).toMatch(/^https:/);

    await expectDownloads(scia!, profile!, served);
  });

  // The runner starts no session bus: no tray host can answer, so no tray is shown, and a close
  // with a download running quits rather than hide Scia where nobody can reach it (the owner, #13,
  // #417; engine/tray-host.ts). The download goes on at the next start.
  it('quits the AppImage on a close with a download running, where no tray is shown, and goes on at the next start', async () => {
    const body = randomBytes(8 * 1024 * 1024);
    const held = await startRangeServer({
      body,
      fileName: 'during-close.bin',
      holdAfterBytes: 256 * 1024,
    });
    hosts.push(held);
    await paste(scia!.page, held.url);
    await until(async () =>
      (await downloadsOf(scia!.page)).some((download) => download.downloadedBytes > 0),
    );
    let ended = false;
    void scia!.exited.then(() => {
      ended = true;
    });

    await scia!.closeWindow();
    // No tray to stay in: it is not offered (#740).
    const question = scia!.page.getByRole('dialog', { name: 'Close Scia?' });
    await question.waitFor();
    expect(await question.getByRole('button').allTextContents()).not.toContain('Keep in the tray');
    await answerClose(scia!.page, 'Quit Scia');

    await until(() => ended);
    await scia!.close();
    const log = await profile!.log();
    // No bus to reach: gdbus is handed no DISPLAY to start one with (tray-host.ts), and the log
    // says so by its code.
    expect(log).toMatch(/tray_host {[^}]*shown: false[^}]*noAnswer: 'no_bus'/);
    expect(log).not.toContain('window_hidden_to_tray');
    // What the engine wrote as it stopped: a download it was stopping is `queued`, with its bytes.
    const state = JSON.parse(
      await readFile(join(profile!.path, 'engine', 'state.json'), 'utf8'),
    ) as { downloads: { fileName: string; status: string; segments: { downloaded: number }[] }[] };
    const during = state.downloads.find((download) => download.fileName === 'during-close.bin');
    expect(during?.status).toBe(DownloadStatus.Queued);
    expect(during?.segments.some((segment) => segment.downloaded > 0)).toBe(true);

    held.release();
    scia = await launchInstalled(profile!, resolve(APPIMAGE!));

    await rowOf(scia.page, 'during-close.bin')
      .getByRole('button', { name: 'Show in folder' })
      .waitFor({ timeout: 60_000 });
    const written = await readFile(join(profile!.downloads, 'during-close.bin'));
    expect(Buffer.compare(written, body)).toBe(0);
  });

  it('quits the AppImage when its window is closed with nothing to download', async () => {
    await expectQuitsWhenClosed(scia!, profile!);
    scia = undefined;
  });

  it('removes the AppImage as a file is deleted, and keeps the profile', async () => {
    await unlink(resolve(APPIMAGE!));

    expect(await exists(join(profile!.path, 'engine', 'state.json'))).toBe(true);
  });

  it('installs the .deb as a person installs it, its dependencies resolved', async () => {
    await run('sudo', ['apt-get', 'install', '-y', 'desktop-file-utils', 'libglib2.0-bin'], {
      timeout: APT_LIMIT_MS,
    });
    const programs = await torrentPrograms();

    await run('sudo', ['apt-get', 'install', '-y', resolve(DEB!)], { timeout: APT_LIMIT_MS });

    expect(await debInstalled()).toBe(true);
    exe = execOf(await readFile(DEB_DESKTOP_FILE, 'utf8'));
    expect(exe).toEqual([join(DEB_DIR, 'scia')]);
    await expectResources(join(DEB_DIR, 'resources'));
    // A program a person may choose for a .torrent file or a magnet, and that no desktop takes by itself.
    const entry = await readFile(DEB_DESKTOP_FILE, 'utf8');
    expect(entry).toMatch(/^Exec=.* %U$/m);
    expect(entry).toMatch(/^MimeType=application\/x-scia;$/m);
    expect(await torrentPrograms()).toBe(programs);
  });

  it('has yt-dlp trust what the computer trusts, and refuse what a browser refuses (#938)', async () => {
    await expectYtDlpTrust(join(DEB_DIR, 'resources', 'tools', YT_DLP.file), testRoot!.authority);
  });

  it('gives a software centre the name, the words and the section of Scia', async () => {
    const committed = await readFile(METAINFO);
    const summary = /<summary>([^<]+)<\/summary>/.exec(committed.toString('utf8'))?.[1];
    const words = /<p>([^<]+)<\/p>/.exec(committed.toString('utf8'))?.[1];
    const { stdout } = await run('dpkg-query', ['-W', '-f=${Section}\n${Description}', 'scia']);
    const [section, synopsis, description] = stdout.split('\n');

    expect(section).toBe('net');
    expect(synopsis).toBe(summary);
    expect(description).toBe(` ${words}`);
    expect(Buffer.compare(await readFile(DEB_METAINFO), committed)).toBe(0);
  });

  it('brings the program that reads the clipboard on Wayland, where the system lets it', async () => {
    const { stdout } = await run('dpkg-query', ['-W', '-f=${Recommends}', 'scia']);

    expect(stdout.split(', ')).toEqual(['libappindicator3-1', 'wl-clipboard']);
  });

  it('starts the .deb on a new scratch profile, packaged and sandboxed', async () => {
    const [command, ...args] = exe;
    scia = await launchInstalled(await newProfile(), command!, args);

    await expectStartedAsPackaged(profile!);
    await expectSandboxed(scia);
  });

  it('downloads a pasted link from a local host with the .deb, byte for byte', async () => {
    await expectDownloads(scia!, profile!, await newHost('deb.bin'));
  });

  it('downloads, byte for byte, from an https host signed by an authority only the computer trusts, with the .deb (#862)', async () => {
    const served = await newHost('deb-signed-again.bin', testRoot!.authority.signs());
    expect(served.host.url).toMatch(/^https:/);

    await expectDownloads(scia!, profile!, served);
  });

  it('quits the .deb when its window is closed with nothing to download', async () => {
    await expectQuitsWhenClosed(scia!, profile!);
    scia = undefined;
  });

  it('removes the .deb, and keeps the profile', async () => {
    await run('sudo', ['apt-get', 'remove', '-y', 'scia'], { timeout: APT_LIMIT_MS });

    await until(async () => !(await exists(DEB_DIR)), REMOVE_LIMIT_MS);
    expect(await exists(join(profile!.path, 'engine', 'state.json'))).toBe(true);
  });
});
