import { randomBytes } from 'node:crypto';
import { open, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { ENGINE_THREADPOOL_SIZE } from '@scia/contracts';
import { DEFAULT_THEME, Theme, WINDOW_COLOURS } from '@scia/contracts/theme';
import { DownloadStatus } from '@scia/core';
import { startRangeServer } from '@scia/server/testing/range-server.ts';
import type { ElectronApplication } from 'playwright-core';
import { describe, expect, it } from 'vitest';
import { STARTING_LINE } from '../src/engine/starting-page.ts';
import { HIDDEN_TO_TRAY_NOTICE } from '../src/engine/tray-presentation.ts';
import {
  allCompleted,
  answerClose,
  choose,
  chooseKind,
  downloadsOf,
  kill,
  paste,
  type Profile,
  until,
  useRun,
} from './scia.ts';
import { EndSession, endSessionOf, sessionMayEnd } from './session-end.ts';

const STARTING_PAGE = 'data:text/html;charset=utf-8,';

// The first page the window loaded, as its history keeps it: what it showed before the engine's.
async function firstPageOf(app: ElectronApplication): Promise<string> {
  const address = await app.evaluate(
    ({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0]?.webContents.navigationHistory.getEntryAtIndex(0).url ?? '',
  );
  return address.startsWith(STARTING_PAGE)
    ? decodeURIComponent(address.slice(STARTING_PAGE.length))
    : address;
}

// The start of every range a host was asked for, but the probe of the first byte that begins
// every run of a download.
const startsOf = (ranges: readonly (string | undefined)[]) =>
  ranges.flatMap((range) => {
    const start = /^bytes=(\d+)-/.exec(range ?? '')?.[1];
    return start === undefined || range === 'bytes=0-0' ? [] : [Number(start)];
  });

// Holds a file of the profile open from the spec's own process, as an antivirus or the indexer
// reading it does — on Windows a rename onto it is refused meanwhile (#307) — until main has begun
// to write it, and a while after: its `.tmp` beside it is read from the folder, never by opening
// either file, which would hold it too. The while is the case itself, well inside the two seconds
// main waits for the file.
async function heldWhileWritten(
  folder: string,
  name: string,
  write: () => Promise<void>,
): Promise<void> {
  const reader = await open(join(folder, name), 'r');
  try {
    await write();
    await until(async () => (await readdir(folder)).includes(`${name}.tmp`));
    // eslint-disable-next-line scia/no-fixed-sleep -- the case itself: the file held a while
    await sleep(300);
  } finally {
    await reader.close();
  }
}

interface Segment {
  readonly start: number;
  readonly end: number;
  readonly downloaded: number;
}

interface KeptDownload {
  readonly status: string;
  readonly segments: Segment[];
}

// What the engine keeps of its downloads: their status, each connection's range and how much of it
// is on disk.
async function keptDownloads(profile: Profile): Promise<KeptDownload[]> {
  const state = await readFile(join(profile.path, 'engine', 'state.json'), 'utf8');
  return (JSON.parse(state) as { downloads: KeptDownload[] }).downloads;
}

const unfinishedOf = (download: KeptDownload | undefined) =>
  (download?.segments ?? []).filter(({ start, downloaded, end }) => start + downloaded < end);

// The X pressed while the window still says that Scia is starting.
const CLOSE_AS_IT_STARTS = join(import.meta.dirname, 'close-as-it-starts.cjs');

describe('the real app, from start to quit', () => {
  const run = useRun();

  it.runIf(process.platform === 'win32')(
    "gives Windows an id of its own, not the installed app's, since it is not packaged (#199)",
    async () => {
      const profile = await run.profile();
      const scia = await run.launch(profile);

      await scia.page.getByRole('banner').waitFor();
      await until(async () => (await profile.log()).includes('app_id'));

      expect(await profile.log()).toContain("app_id { id: 'app.scia.desktop.dev' }");
    },
  );

  it('says an error of main nobody caught with no folder of the person’s, and goes on (#829)', async () => {
    const profile = await run.profile();
    const scia = await run.launch(profile);

    await scia.app.evaluate(() => {
      setTimeout(() => {
        throw new Error("cannot read '/home/ada-made-up/theme.json'");
      }, 0);
    });
    await until(async () => (await profile.log()).includes('cannot read'));

    const log = await profile.log();
    expect(log).toMatch(/\[error\]\s+uncaught {[^}]*error: 'Error: cannot read <path>/);
    expect(log).not.toContain('ada-made-up');
    await scia.quit();
  });

  it('quits when its window is closed, and quitting is the answer', async () => {
    const profile = await run.profile();
    const scia = await run.launch(profile);

    await scia.closeWindow();
    await answerClose(scia.page, 'Quit Scia');

    await scia.exited;
    // The engine's `stopped`, relayed from its output, is read before Quit's own last line (#273).
    expect(await profile.log()).toMatch(/"event":"stopped"[\s\S]*\squit\s*$/);
  });

  it('minimizes its window when that is remembered, until Settings has it ask again (#740)', async () => {
    const profile = await run.profile();
    const scia = await run.launch(profile);
    const { page } = scia;
    const minimized = () =>
      scia.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.isMinimized());
    const restore = () =>
      scia.app.evaluate(({ BrowserWindow }) => {
        BrowserWindow.getAllWindows()[0]?.restore();
      });
    const closing = page.getByRole('combobox', { name: 'Closing the window' });
    const question = page.getByRole('dialog', { name: 'Close Scia?' });

    await scia.closeWindow();
    await question.waitFor();
    await page.keyboard.press('Escape');
    await question.waitFor({ state: 'detached' });
    expect(await minimized()).toBe(false);

    await scia.closeWindow();
    await answerClose(page, 'Minimize', { remember: true });
    await until(async () => (await minimized()) === true);
    await restore();
    await page.getByRole('button', { name: 'Settings' }).click();
    await until(async () => (await closing.textContent())?.includes('Minimize') === true);

    await scia.closeWindow();
    await until(async () => (await minimized()) === true);
    expect(await question.count()).toBe(0);
    await restore();

    await choose(page, 'Closing the window', 'Ask me');
    await until(async () => (await closing.textContent())?.includes('Ask me') === true);
    // Main hears the change in the engine's events, a moment after the page.
    await until(async () => {
      if ((await question.count()) > 0) return true;
      if ((await minimized()) === true) await restore();
      await scia.closeWindow();
      return false;
    });
  });

  it('stays in the tray when its window is closed during a download, and finishes it', async () => {
    const profile = await run.profile();
    const body = randomBytes(2 * 1024 * 1024);
    const host = run.keep(await startRangeServer({ body, holdAfterBytes: 64 * 1024 }));
    const scia = await run.launch(profile);
    const { page } = scia;
    await paste(page, host.url);
    await until(async () =>
      (await downloadsOf(page)).some((download) => download.status === DownloadStatus.Downloading),
    );

    await scia.closeWindow();
    await answerClose(page, 'Keep in the tray');

    await until(async () => (await profile.log()).includes('window_hidden_to_tray'));
    expect(
      await scia.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.isVisible()),
    ).toBe(false);
    host.release();
    await until(() => allCompleted(page));
    const written = await readFile(join(profile.downloads, 'sample.bin'));
    expect(Buffer.compare(written, body)).toBe(0);
  });

  it('goes on with the last downloads from the tray when its window is closed while it starts (#13)', async () => {
    const profile = await run.profile();
    const body = randomBytes(2 * 1024 * 1024);
    const host = run.keep(await startRangeServer({ body, holdAfterBytes: 64 * 1024 }));
    const first = await run.launch(profile);
    await paste(first.page, host.url);
    await until(async () =>
      (await downloadsOf(first.page)).some(
        (download) => download.status === DownloadStatus.Downloading,
      ),
    );
    await first.quit();
    const ended = (await profile.log()).length;

    const again = await run.launch(profile, { required: CLOSE_AS_IT_STARTS });

    const log = async () => (await profile.log()).slice(ended);
    await until(async () => (await log()).includes('window_hidden_to_tray'));
    // The tray is asked for at the close, before the engine is there to ask.
    expect((await log()).indexOf('tray_host')).toBeLessThan((await log()).indexOf('engine_ready'));
    expect(
      await again.app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()[0]?.isVisible(),
      ),
    ).toBe(false);
    host.release();
    await until(() => allCompleted(again.page));
    const written = await readFile(join(profile.downloads, 'sample.bin'));
    expect(Buffer.compare(written, body)).toBe(0);
  });

  it('stays in the tray, with nothing to download, when that is remembered and its window is closed while it starts (#13)', async () => {
    const profile = await run.profile();
    const first = await run.launch(profile);
    await first.closeWindow();
    await answerClose(first.page, 'Keep in the tray', { remember: true });
    await until(async () => (await profile.log()).includes('window_hidden_to_tray'));
    await first.quit();
    const ended = (await profile.log()).length;

    const again = await run.launch(profile, { required: CLOSE_AS_IT_STARTS });

    const log = async () => (await profile.log()).slice(ended);
    await until(async () => (await log()).includes('window_hidden_to_tray'));
    expect((await log()).indexOf('tray_host')).toBeLessThan((await log()).indexOf('engine_ready'));
    expect(
      await again.app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()[0]?.isVisible(),
      ),
    ).toBe(false);
  });

  // The system draws the menu, and no driver presses it: the spec reads the one main gives the tray,
  // and presses its entry as Electron would.
  it('pauses every download from the tray, those a kind hides in the window too, stays there, and resumes them from it (#649, #924)', async () => {
    const profile = await run.profile();
    const hosts = await Promise.all(
      ['film.mp4', 'song.mp3'].map(async (fileName) =>
        run.keep(
          await startRangeServer({
            body: randomBytes(1024 * 1024),
            fileName,
            holdAfterBytes: 64 * 1024,
          }),
        ),
      ),
    );
    const scia = await run.launch(profile);
    const { page } = scia;
    await scia.app.evaluate(({ Menu }) => {
      const build = Menu.buildFromTemplate.bind(Menu);
      Menu.buildFromTemplate = (template) => {
        const menu = build(template);
        Object.assign(globalThis, { trayMenu: menu });
        return menu;
      };
    });
    const labels = () =>
      scia.app.evaluate(() =>
        (globalThis as unknown as { trayMenu?: Electron.Menu }).trayMenu?.items
          .filter((item) => item.type !== 'separator')
          .map((item) => item.label),
      );
    const offers = (label: string) => until(async () => (await labels())?.includes(label) === true);
    const press = (label: string) =>
      scia.app.evaluate((_, wanted) => {
        const { trayMenu } = globalThis as unknown as { trayMenu: Electron.Menu };
        trayMenu.items.find((item) => item.label === wanted)?.click();
      }, label);
    const inState = (status: DownloadStatus) =>
      until(async () => {
        const downloads = await downloadsOf(page);
        return downloads.length === 2 && downloads.every((download) => download.status === status);
      });

    await paste(page, ...hosts.map(({ url }) => url));
    await inState(DownloadStatus.Downloading);
    await chooseKind(page, 'Video');
    await page.getByRole('button', { name: 'Pause matching' }).waitFor();
    await offers('Pause all');
    await scia.closeWindow();
    await answerClose(page, 'Keep in the tray', { remember: true });
    await until(async () => (await profile.log()).includes('window_hidden_to_tray'));

    await press('Pause all');
    await inState(DownloadStatus.Paused);
    await offers('Resume all');
    expect(await labels()).toEqual(['Open Scia', 'Resume all', 'Quit']);

    // Opened and closed again with everything paused: Scia stays, for its tray to resume (#654).
    const visible = () =>
      scia.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.isVisible());
    await press('Open Scia');
    await until(async () => (await visible()) === true);
    await scia.closeWindow();
    await until(async () => (await profile.log()).split('window_hidden_to_tray').length === 3);
    expect(await visible()).toBe(false);

    for (const host of hosts) host.release();
    await press('Resume all');
    await until(() => allCompleted(page), 60_000);
    await until(async () => (await labels())?.length === 2);
    expect(await labels()).toEqual(['Open Scia', 'Quit']);
  }, 120_000);

  it('keeps the notice of the first hide while another program holds notices.json for a moment', async () => {
    const profile = await run.profile();
    // The notices of an earlier start, for another program to read.
    await writeFile(join(profile.path, 'notices.json'), '[]');
    const body = randomBytes(2 * 1024 * 1024);
    const host = run.keep(await startRangeServer({ body, holdAfterBytes: 64 * 1024 }));
    const scia = await run.launch(profile);
    await paste(scia.page, host.url);
    await until(async () =>
      (await downloadsOf(scia.page)).some(
        (download) => download.status === DownloadStatus.Downloading,
      ),
    );

    await heldWhileWritten(profile.path, 'notices.json', async () => {
      await scia.closeWindow();
      await answerClose(scia.page, 'Keep in the tray');
    });
    await until(async () => /notices_(not_)?kept/.test(await profile.log()));

    const log = await profile.log();
    expect(log).toContain(`notices_kept { notice: '${HIDDEN_TO_TRAY_NOTICE.id}' }`);
    expect(log).not.toContain('notices_not_kept');
    await scia.quit();
    expect(JSON.parse(await readFile(join(profile.path, 'notices.json'), 'utf8'))).toEqual([
      HIDDEN_TO_TRAY_NOTICE.id,
    ]);
  });

  // The window shows before the engine is ready, on a page of main's own: a cold start can take a
  // minute (#13).
  it('shows its window at once, saying that Scia is starting', async () => {
    const profile = await run.profile();
    const scia = await run.launch(profile);

    const log = await profile.log();
    const starting = /window_starting { theme: '([\w-]+)', visible: (\w+) }/.exec(log);
    expect(starting?.slice(1)).toEqual([DEFAULT_THEME, 'true']);
    expect(log.indexOf('window_starting')).toBeLessThan(log.indexOf('engine_ready'));
    const first = await firstPageOf(scia.app);
    expect(first).toContain(STARTING_LINE);
    expect(first).toContain(WINDOW_COLOURS[DEFAULT_THEME].dark.background);
  });

  // Node reads the number once, as the engine's process starts: only the engine can say that it had
  // it there (#267).
  it('starts the engine with its own number of disk threads', async () => {
    const profile = await run.profile();
    await run.launch(profile);

    const listening = async () =>
      (await profile.log()).split('\n').find((line) => line.includes('"event":"listening"'));
    await until(async () => (await listening()) !== undefined);
    expect(await listening()).toContain(`"diskThreads":${String(ENGINE_THREADPOOL_SIZE)}`);
  });

  it('starts the next time in the theme chosen in Settings', async () => {
    const profile = await run.profile();
    const first = await run.launch(profile);
    await first.page.getByRole('button', { name: 'Settings' }).click();
    await choose(first.page, 'Theme', 'Ice');
    // Main says when the write landed. Never by reading theme.json meanwhile: on Windows a file
    // another process has open cannot be renamed onto, and a spec that read it every 10 ms made
    // main's write fail (#280; .claude/gotchas.md, #137).
    await until(async () => (await profile.log()).includes(`theme_kept { theme: '${Theme.Ice}' }`));
    await first.quit();
    expect(JSON.parse(await readFile(join(profile.path, 'theme.json'), 'utf8'))).toEqual({
      theme: Theme.Ice,
    });

    const again = await run.launch(profile);

    expect(await profile.log()).toContain(`window_starting { theme: '${Theme.Ice}'`);
    const page = await firstPageOf(again.app);
    expect(page).toContain(WINDOW_COLOURS[Theme.Ice].light.background);
    expect(page).toContain(WINDOW_COLOURS[Theme.Ice].dark.background);
  });

  it('keeps the theme chosen while another program holds theme.json for a moment', async () => {
    const profile = await run.profile();
    const scia = await run.launch(profile);
    // The theme of the first start, kept once the engine said it: the file another program reads.
    await until(async () =>
      (await profile.log()).includes(`theme_kept { theme: '${DEFAULT_THEME}' }`),
    );

    await heldWhileWritten(profile.path, 'theme.json', async () => {
      await scia.page.getByRole('button', { name: 'Settings' }).click();
      await choose(scia.page, 'Theme', 'Ice');
    });
    // Either line ends the wait: a write given up says so at once, and the spec fails on it.
    await until(async () => {
      const log = await profile.log();
      return (
        log.includes(`theme_kept { theme: '${Theme.Ice}' }`) ||
        log.includes(`theme_not_kept { theme: '${Theme.Ice}'`)
      );
    });

    const log = await profile.log();
    expect(log).toContain(`theme_kept { theme: '${Theme.Ice}' }`);
    expect(log).not.toContain('theme_not_kept');
    await scia.quit();
    expect(JSON.parse(await readFile(join(profile.path, 'theme.json'), 'utf8'))).toEqual({
      theme: Theme.Ice,
    });
  });

  // Windows tells every top-level window, a hidden one too, that the session ends: at a shutdown
  // or a sign-out, and when an installer needs Scia's files (#13). Electron's `before-quit` never
  // comes, and the process may be ended as soon as the message is answered.
  it.each([
    { what: 'a shutdown, with Scia in the tray', how: EndSession.Shutdown, hidden: true },
    { what: 'a sign-out, with Scia in the tray', how: EndSession.Logoff, hidden: true },
    { what: 'an installer that needs its files', how: EndSession.CloseApp, hidden: false },
  ])(
    'writes its state and ends at $what during a download, which goes on at the next start',
    async ({ how, hidden }) => {
      const profile = await run.profile();
      const body = randomBytes(8 * 1024 * 1024);
      const host = run.keep(await startRangeServer({ body, holdAfterBytes: 256 * 1024 }));
      const scia = await run.launch(profile);
      await paste(scia.page, host.url);
      await until(async () =>
        (await downloadsOf(scia.page)).some((download) => download.downloadedBytes > 0),
      );
      if (hidden) {
        await scia.closeWindow();
        await answerClose(scia.page, 'Keep in the tray');
        await until(async () => (await profile.log()).includes('window_hidden_to_tray'));
      }
      const pid = await scia.app.evaluate(() => process.pid);

      // It does not ask Windows to wait.
      expect(sessionMayEnd(pid, how)).toBe(true);
      endSessionOf(pid, how);

      await scia.exited;
      // What the engine wrote as it stopped, read first: a download it was stopping is `queued`,
      // one it was killed in the middle of stays `downloading` at its last checkpoint.
      const [kept] = await keptDownloads(profile);
      expect(kept?.status).toBe(DownloadStatus.Queued);
      expect(kept?.segments.some((segment) => segment.downloaded > 0)).toBe(true);
      const log = await profile.log();
      expect(log).toMatch(/\bsession_ended\b/);
      // Quit's own last line, written once the engine's process has ended: Scia ended itself, not
      // Electron at once. Before it, the engine's own `stopped`, relayed from its output, which
      // the stop now reads to its end: two runs in three of #262's round 2 lost it (#273).
      expect(log).toMatch(/"event":"stopped"[\s\S]*\squit\s*$/);
      expect(log).not.toContain('update_installing');

      host.release();
      const again = await run.launch(profile);

      await until(() => allCompleted(again.page));
      const written = await readFile(join(profile.downloads, 'sample.bin'));
      expect(Buffer.compare(written, body)).toBe(0);
    },
  );

  it('takes a download up again after a restart, each connection from the bytes it had', async () => {
    const profile = await run.profile();
    const body = randomBytes(16 * 1024 * 1024);
    // Slowed, for a second connection to help (#870), then held: a quit that a busy computer
    // delays never finds the download ended (#722).
    const host = run.keep(
      await startRangeServer({
        body,
        chunkBytes: 128 * 1024,
        chunkDelayMs: 100,
        holdAfterBytes: 3 * 1024 * 1024,
      }),
    );
    const first = await run.launch(profile);
    await paste(first.page, host.url);
    await until(async () =>
      (await downloadsOf(first.page)).some(
        ({ segments }) => segments.filter(({ downloaded }) => downloaded > 0).length > 1,
      ),
    );

    await first.quit();
    const unfinished = unfinishedOf((await keptDownloads(profile))[0]);
    const askedBefore = host.ranges.length;
    host.release();
    const again = await run.launch(profile);

    await until(() => allCompleted(again.page));
    const written = await readFile(join(profile.downloads, 'sample.bin'));
    expect(Buffer.compare(written, body)).toBe(0);
    expect(unfinished.length).toBeGreaterThan(1);
    const askedAfter = new Set(startsOf(host.ranges.slice(askedBefore)));
    for (const segment of unfinished) {
      expect(askedAfter).toContain(segment.start + segment.downloaded);
    }
  });

  it('takes a download up again after Scia was killed in the middle of it (#108)', async () => {
    const profile = await run.profile();
    const body = randomBytes(8 * 1024 * 1024);
    const host = run.keep(await startRangeServer({ body, holdAfterBytes: 512 * 1024 }));
    const first = await run.launch(profile);
    await paste(first.page, host.url);
    await until(async () =>
      (await downloadsOf(first.page)).some((download) => download.downloadedBytes > 0),
    );
    // Never by reading state.json meanwhile: on Windows its writer cannot rename onto a file being
    // read (.claude/gotchas/specs.md).
    // eslint-disable-next-line scia/no-fixed-sleep -- the case itself: killed after a checkpoint, 5 s apart
    await sleep(8000);

    await kill(first);
    const [kept] = await keptDownloads(profile);
    const askedBefore = host.ranges.length;
    host.release();
    const again = await run.launch(profile);

    await until(() => allCompleted(again.page));
    const written = await readFile(join(profile.downloads, 'sample.bin'));
    expect(Buffer.compare(written, body)).toBe(0);
    // Killed, not stopped: a stop would have written it `queued`.
    expect(kept?.status).toBe(DownloadStatus.Downloading);
    expect(kept?.segments.some(({ downloaded }) => downloaded > 0)).toBe(true);
    const askedAfter = new Set(startsOf(host.ranges.slice(askedBefore)));
    for (const segment of unfinishedOf(kept)) {
      expect(askedAfter).toContain(segment.start + segment.downloaded);
    }
  });

  it('keeps a download added within the second before Scia was killed (#108)', async () => {
    const profile = await run.profile();
    const body = randomBytes(1024 * 1024);
    const host = run.keep(await startRangeServer({ body, holdAfterBytes: 64 * 1024 }));
    const first = await run.launch(profile);
    await paste(first.page, host.url);
    await until(async () => (await downloadsOf(first.page)).length === 1);
    // eslint-disable-next-line scia/no-fixed-sleep -- the case itself: killed long before a checkpoint
    await sleep(500);

    await kill(first);
    host.release();
    const again = await run.launch(profile);

    await until(() => allCompleted(again.page));
    const written = await readFile(join(profile.downloads, 'sample.bin'));
    expect(Buffer.compare(written, body)).toBe(0);
  });
});
