import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { API_PREFIX, type Download } from '@scia/contracts';
import { DownloadStatus } from '@scia/core';
import { startAllDebridServer } from '@scia/server/testing/alldebrid-server.ts';
import { removeWhole, until as untilWithin } from '@scia/server/testing/scratch.ts';
import { startReleasesServer } from '@scia/server/testing/yt-dlp-releases-server.ts';
import { _electron, type ElectronApplication, type Page } from 'playwright-core';
import { afterEach } from 'vitest';
import { YT_DLP_VERSION } from '../src/engine/runtime-layout.ts';
import { processesUnder } from './linux-processes.ts';

// The built app: `npm run build` first. main.cjs, the engine's bundle and the page's files are
// what Electron loads from here, as it does under `npm start`.
export const APP_DIR = resolve(import.meta.dirname, '..');

// A first start on a CI runner is slow, and never tuned against a warm one (apps/desktop/CLAUDE.md).
export const START_LIMIT_MS = 60_000;
// A state of the app comes later than an adapter's: a window, an engine, a cold runner.
const STATE_LIMIT_MS = 30_000;
// Quitting never hangs (apps/desktop/CLAUDE.md): the engine is stopped within its own limit.
const QUIT_LIMIT_MS = 30_000;
// A process that has not ended by then is ended: a spec never leaves a Scia behind it.
const CLOSE_LIMIT_MS = 15_000;
// Main answers in tens of milliseconds while it is not blocked.
const PID_LIMIT_MS = 5_000;

// Waits for a state of the app (`until` of the other layers, with the app's limit).
export const until = (condition: () => boolean | Promise<boolean>, limitMs = STATE_LIMIT_MS) =>
  untilWithin(condition, limitMs);

export interface Profile {
  readonly path: string;
  // Where a run on its own profile downloads (engine/runtime-layout.ts).
  readonly downloads: string;
  log(): Promise<string>;
  remove(): Promise<void>;
}

// A profile of its own for each spec: its engine, its log, its downloads, its single-instance
// lock — never the person's, never another spec's.
export async function scratchProfile(): Promise<Profile> {
  const path = await mkdtemp(join(tmpdir(), 'scia-e2e-'));
  return {
    path,
    downloads: join(path, 'downloads'),
    log: () => readFile(join(path, 'logs', 'main.log'), 'utf8').catch(() => ''),
    remove: () => removeWhole(path, 20_000),
  };
}

export interface Scia {
  readonly app: ElectronApplication;
  readonly page: Page;
  // Where the engine listens: the page is served from it.
  readonly origin: string;
  // Closes the window as its X does: a close the window prevents and hands to main.
  closeWindow(): Promise<void>;
  // Quits as the tray's "Quit" does, and waits for the process to end.
  quit(): Promise<void>;
  // Resolves when the process has ended, however it ended.
  readonly exited: Promise<void>;
  // Ends the process, by force when it does not end by itself, and what was started with it.
  close(): Promise<void>;
}

export interface LaunchOptions {
  readonly args?: readonly string[];
  // A script Electron requires before main.
  readonly required?: string;
}

export const within = <T>(promise: Promise<T>, ms: number, what: string): Promise<T> =>
  Promise.race([
    promise,
    sleep(ms).then(() => {
      throw new Error(what);
    }),
  ]);

export const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

// Ends Scia's main and every process it started — the engine, the window's. On Windows
// playwright-core starts Electron through a shell, and `app.process()` is that shell: killing it
// leaves Electron running on the profile. Main is found by the pid it reports itself.
async function end(app: ElectronApplication, main: number): Promise<void> {
  try {
    await within(app.close(), CLOSE_LIMIT_MS, 'Scia did not close');
  } catch {
    // Closing failed: main can be blocked on a dialog nobody will answer.
  }
  await endProcess(main);
}

// A process read alive can end before the kill, during a wait or with its parent: it is ended
// already, and only another refusal is an error.
function killIfAlive(pid: number): void {
  try {
    process.kill(pid, 'SIGKILL');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
  }
}

// Ends a process by force, with every process it started, unless it has already ended.
export async function endProcess(main: number): Promise<void> {
  if (!alive(main)) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(main), '/T', '/F'], { timeout: CLOSE_LIMIT_MS });
  } else {
    // Read before the kill, while they are still its descendants: the AppImage's runtime is the
    // process a spec starts, and Scia runs under it (linux-processes.ts). None where there is no /proc.
    const under = await processesUnder(main);
    killIfAlive(main);
    for (const { pid } of under) killIfAlive(pid);
  }
  await until(() => !alive(main), CLOSE_LIMIT_MS);
}

// Killed as the run of #69 killed it: main and every process it started, by force, with no quit.
export async function kill(scia: Scia): Promise<void> {
  const main = await scia.app.evaluate(() => process.pid);
  await endProcess(main);
  await scia.exited;
}

// The process playwright-core started Electron with. Never 0: ended "by pid 0", a whole process
// group would be — the runner's own.
function shellOf(app: ElectronApplication): number {
  const { pid } = app.process();
  if (pid === undefined) throw new Error('Scia was started with no process to end.');
  return pid;
}

export interface LocalHosts {
  // The launch options that name them.
  readonly args: readonly string[];
  close(): Promise<void>;
}

// Unless the spec names them, a simulated AllDebrid that knows no account and a host of yt-dlp's
// releases whose latest is the release Scia ships, with no files: with no service connected Scia
// still asks AllDebrid which hosts are its own (ADR 0006), and an app whose yt-dlp was fetched asks
// for yt-dlp's latest release (ADR 0011). A spec reaches no host but this computer's.
export async function startLocalHosts(args: readonly string[] = []): Promise<LocalHosts> {
  const service = args.some((arg) => arg.startsWith('--alldebrid-api='))
    ? undefined
    : await startAllDebridServer({ accounts: {} });
  const releases = args.some((arg) => arg.startsWith('--yt-dlp-releases='))
    ? undefined
    : await startReleasesServer();
  // Nothing newer than the release Scia ships.
  if (releases !== undefined) releases.latest = YT_DLP_VERSION;
  return {
    args: [
      ...(service === undefined ? [] : [`--alldebrid-api=${service.api}`]),
      ...(releases === undefined ? [] : [`--yt-dlp-releases=${releases.address}`]),
    ],
    close: async () => {
      await service?.close();
      await releases?.close();
    },
  };
}

// Starts the built app as a person starts Scia, with its own profile, a free port for its engine
// and the hosts of startLocalHosts. The installed exe is started by installed.ts.
export async function launchScia(profile: Profile, options: LaunchOptions = {}): Promise<Scia> {
  const args = options.args ?? [];
  if (args.some((arg) => arg.startsWith('--port=') || arg.startsWith('--user-data-dir='))) {
    // Main takes the first of each, and these come first: a spec's own would be ignored.
    throw new Error('launchScia sets the port and the profile itself.');
  }
  const local = await startLocalHosts(args);
  const hosts = () => local.close();
  const app = await _electron
    .launch({
      args: [
        ...(options.required === undefined ? [] : ['-r', options.required]),
        APP_DIR,
        `--user-data-dir=${profile.path}`,
        '--port=0',
        ...local.args,
        ...args,
      ],
      timeout: START_LIMIT_MS,
      // playwright-core tells the page that the system asks for light unless told otherwise,
      // while main reads the system: a light page under the dark buttons main painted (#155).
      colorScheme: null,
    })
    .catch(async (error: unknown) => {
      await hosts();
      throw error;
    });
  const exited = new Promise<void>((done) => {
    app.process().once('exit', () => {
      done();
    });
  });
  // Asked at once and bounded: main stops answering once it shows the error box of an engine
  // that never started, moments after the launch. When main cannot say, the shell is ended with
  // its tree, Electron being its child.
  const main = await within(
    app.evaluate(() => process.pid),
    PID_LIMIT_MS,
    'no pid',
  ).catch(async () => {
    try {
      return shellOf(app);
    } catch (error) {
      await hosts();
      throw error;
    }
  });
  const close = async () => {
    await end(app, main);
    await hosts();
  };
  try {
    const page = await app.firstWindow({ timeout: START_LIMIT_MS });
    // The window exists before it has a page: it follows the engine once the engine is ready.
    await page.waitForURL(/^http:\/\/127\.0\.0\.1:\d+\//, { timeout: START_LIMIT_MS });
    // The window takes the spec's pointer only, not the system's: the real cursor crossing it —
    // a person's hand, another session's window — would end a hover the spec holds.
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0]?.setIgnoreMouseEvents(true);
    });
    await page.getByRole('textbox', { name: 'Links to download' }).waitFor();
    return {
      app,
      page,
      origin: new URL(page.url()).origin,
      exited,
      close,
      closeWindow: () =>
        app.evaluate(({ BrowserWindow }) => {
          BrowserWindow.getAllWindows()[0]?.close();
        }),
      quit: async () => {
        await app.evaluate(({ app: electron }) => {
          electron.quit();
        });
        await within(exited, QUIT_LIMIT_MS, 'Scia did not end after a quit');
        await hosts();
      },
    };
  } catch (error) {
    // A start that failed leaves no Scia running, holding the profile.
    await close();
    throw error;
  }
}

// What a spec started, ended after it whatever happened: its apps, its hosts, its profiles —
// after main's log of a spec that failed is printed, as on a CI runner nothing else is kept.
export interface Run {
  profile(): Promise<Profile>;
  launch(profile: Profile, options?: LaunchOptions): Promise<Scia>;
  // A host or a service, closed after the spec.
  keep<T extends { close(): Promise<void> }>(thing: T): T;
}

export function useRun(): Run {
  let profiles: Profile[] = [];
  let apps: Scia[] = [];
  let kept: { close(): Promise<void> }[] = [];

  afterEach(async ({ task }) => {
    const failed = task.result?.state === 'fail';
    for (const scia of apps) await scia.close();
    for (const thing of kept) await thing.close();
    for (const profile of profiles) {
      if (failed) console.error(`main.log of ${profile.path}:\n${await profile.log()}`);
      await profile.remove();
    }
    profiles = [];
    apps = [];
    kept = [];
  });

  return {
    profile: async () => {
      const profile = await scratchProfile();
      profiles.push(profile);
      return profile;
    },
    launch: async (profile, options) => {
      const scia = await launchScia(profile, options);
      apps.push(scia);
      return scia;
    },
    keep: (thing) => {
      kept.push(thing);
      return thing;
    },
  };
}

// Pastes links into the bar and presses its button, as a person does.
export async function paste(page: Page, ...urls: string[]): Promise<void> {
  await page.getByRole('textbox', { name: 'Links to download' }).fill(urls.join('\n'));
  await page.getByRole('button', { name: /^Download/ }).click();
}

// What opens is on the page a frame before it starts to move: at rest is once two are drawn, and
// nothing moves.
export async function atRest(page: Page): Promise<void> {
  await until(() =>
    page.evaluate(async () => {
      for (let frame = 0; frame < 2; frame += 1) await new Promise(requestAnimationFrame);
      return document.getAnimations().length === 0;
    }),
  );
}

// Chooses in one of ViraUI's menus, whose options are on the page while it is open.
export async function choose(page: Page, menu: string, option: string): Promise<void> {
  await page.getByRole('combobox', { name: menu }).click();
  await page.getByRole('option', { name: option, exact: true }).click();
}

// Answers the question the X asks (#740). The press is not waited for beyond the page: a quit ends it.
export async function answerClose(
  page: Page,
  choice: 'Minimize' | 'Keep in the tray' | 'Quit Scia',
  { remember = false } = {},
): Promise<void> {
  const question = page.getByRole('dialog', { name: 'Close Scia?' });
  await question.waitFor();
  if (remember) await question.getByRole('checkbox').click();
  // eslint-disable-next-line @typescript-eslint/no-deprecated -- goes once Playwright never waits
  await question.getByRole('button', { name: choice }).click({ noWaitAfter: true });
}

// A colour token as the page resolves it, read through an element that wears it: the built
// stylesheet writes it in its shortest form.
export const tokenOf = (page: Page, token: string) =>
  page.evaluate((name) => {
    const probe = document.createElement('div');
    probe.style.backgroundColor = `var(${name})`;
    document.body.append(probe);
    const colour = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return colour;
  }, token);

// The menu of kinds, whose button says the kind in force.
export const kindMenuOf = (page: Page) => page.getByRole('button', { name: /^Kind: / });

export async function chooseKind(page: Page, kind: string): Promise<void> {
  await kindMenuOf(page).click();
  await page.getByRole('menuitemradio', { name: kind }).click();
  await page.getByRole('menu').waitFor({ state: 'detached' });
}

// The engine's list, read as the page reads it: for what a row does not say, such as how many
// bytes have arrived.
export async function downloadsOf(page: Page): Promise<Download[]> {
  return page.evaluate(async (prefix) => {
    const { apiToken } = (window as unknown as { scia: { apiToken: string } }).scia;
    const response = await fetch(`${prefix}/downloads`, {
      headers: { authorization: `Bearer ${apiToken}` },
    });
    return ((await response.json()) as { data: Download[] }).data;
  }, API_PREFIX);
}

// Links in the list as main adds those it reads on the clipboard: ready, waiting for a Start.
export async function offer(page: Page, urls: string[]): Promise<void> {
  const taken = await page.evaluate(
    async ({ prefix, urls }) => {
      const { apiToken } = (window as unknown as { scia: { apiToken: string } }).scia;
      const response = await fetch(`${prefix}/downloads/offered`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${apiToken}` },
        body: JSON.stringify({ urls }),
      });
      return response.ok;
    },
    { prefix: API_PREFIX, urls },
  );
  if (!taken) throw new Error('The engine did not take the links.');
}

// The row of a download, by the file name it shows. A group's files are rows beside its own, not
// inside it.
export function rowOf(page: Page, fileName: string) {
  return page
    .getByRole('treegrid', { name: 'Downloads' })
    .getByRole('row')
    .filter({ has: page.getByText(fileName, { exact: true }) });
}

// Every download of the list has completed — and there is one: an empty list is not a finished one.
export async function allCompleted(page: Page): Promise<boolean> {
  const downloads = await downloadsOf(page);
  return (
    downloads.length > 0 &&
    downloads.every((download) => download.status === DownloadStatus.Completed)
  );
}

// The rows the page draws completed, each with its "Show in folder". The page hears the engine's
// list at most four times a second, so it draws a download completed up to a list after the
// engine says so — and a row that completes loses its bar and grows shorter, moving the rows under
// it (#268). A spec that measures rows waits for this, not for `allCompleted`.
export async function drawnCompleted(page: Page): Promise<number> {
  return page.getByRole('main').getByRole('button', { name: 'Show in folder' }).count();
}

// The window itself sized, not the page's viewport: the title bar is laid out by the window's own
// width (its buttons' room), and a viewport narrower than the window left the page wider than
// itself, scrolled sideways under the panel's focus (CI's E2E on 826b48e), and Settings and the
// speed outside the README's loop.
export async function windowOf(scia: Scia, width: number, height: number): Promise<void> {
  await scia.app.evaluate(
    ({ BrowserWindow }, [w, h]) => {
      BrowserWindow.getAllWindows()[0]?.setContentSize(w, h);
    },
    [width, height] as const,
  );
  await until(() =>
    scia.page.evaluate(([w, h]) => window.innerWidth === w && window.innerHeight === h, [
      width,
      height,
    ] as const),
  );
}

// The page enlarged in its window, as Ctrl and + do.
export async function enlarged(scia: Scia, factor: number): Promise<void> {
  const { app, page } = scia;
  const width = await page.evaluate(() => window.innerWidth);
  await app.evaluate(({ BrowserWindow }, zoom) => {
    BrowserWindow.getAllWindows()[0]?.webContents.setZoomFactor(zoom);
  }, factor);
  await until(() => page.evaluate((before) => window.innerWidth !== before, width));
}
