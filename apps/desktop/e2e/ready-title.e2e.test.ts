import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { DownloadStatus } from '@scia/core';
import { startRangeServer } from '@scia/server/testing/range-server.ts';
import type { Page } from 'playwright-core';
import { describe, expect, it } from 'vitest';
import {
  atRest,
  chooseKind,
  downloadsOf,
  paste,
  type Profile,
  rowOf,
  until,
  useRun,
} from './scia.ts';
import { captureTo, viewportOf } from './under-notices.ts';

const MIB = 1024 * 1024;
// What a site may call its video: markup and all, which is text to the row (#285).
const TITLE = 'Big Buck Bunny <b>4K</b> | Blender Open Movie';
const WATCH = 'https://www.youtube.com/watch?v=aqz-KE-bpKQ';

// Ready rows as the engine keeps them once a video's title was read (#285). The read itself asks a
// site: the built app reads no page of a real site in a spec, and its title is read by the engine's
// specs against a stand-in for yt-dlp. Nothing here is started, so no address here is asked.
async function readyRows(
  profile: Profile,
  rows: readonly { url: string; fileName: string; title: string | null }[],
): Promise<void> {
  await mkdir(join(profile.path, 'engine'), { recursive: true });
  await writeFile(
    join(profile.path, 'engine', 'state.json'),
    JSON.stringify({
      version: 1,
      settings: {
        maxConcurrentDownloads: 3,
        connectionsPerDownload: 8,
        downloadDirectory: profile.downloads,
      },
      downloads: rows.map((row, index) => ({
        id: `ready-${String(index)}`,
        url: row.url,
        referrer: null,
        directory: profile.downloads,
        fileName: row.fileName,
        title: row.title,
        named: false,
        status: DownloadStatus.Ready,
        totalBytes: null,
        resumable: false,
        validator: null,
        segments: [],
        downloadedBytes: 0,
        failure: null,
        failureStatus: null,
        via: null,
        unlockedUrl: null,
        video: null,
        fromPage: false,
        timeline: null,
        nameKept: false,
        group: null,
        createdAt: `2026-11-23T10:00:0${String(index)}.000Z`,
        completedAt: null,
      })),
    }),
  );
}

async function settled(page: Page, variant: 'dark' | 'light'): Promise<void> {
  await page.mouse.move(1, 1);
  await until(() =>
    page.evaluate(
      (wanted) =>
        matchMedia(`(prefers-color-scheme: ${wanted})`).matches &&
        document
          .getAnimations()
          .every(
            (animation) =>
              animation instanceof CSSTransition && animation.transitionProperty === 'width',
          ),
      variant,
    ),
  );
}

describe('the ready row of a video’s page, in the real app (#285)', () => {
  const run = useRun();

  it('names it by the title its site gives, as text, and by its address while it has none', async () => {
    const profile = await run.profile();
    await readyRows(profile, [
      { url: WATCH, fileName: 'watch', title: TITLE },
      { url: 'https://www.youtube.com/watch?v=YE7VzlLtp-4', fileName: 'watch', title: null },
    ]);
    const { page } = await run.launch(profile);

    const titled = rowOf(page, TITLE);
    await titled.waitFor();
    // Markup a site writes is text: the row holds no element it named.
    expect(await titled.getByText(TITLE, { exact: true }).innerHTML()).not.toContain('<');
    expect(await titled.locator('b').count()).toBe(0);
    expect(await titled.getByText('Ready · youtube.com', { exact: true }).isVisible()).toBe(true);
    expect(await titled.getByRole('button', { name: 'Start' }).isVisible()).toBe(true);
    // A row whose title has not come, or never will, keeps its address.
    await rowOf(page, 'youtube.com/watch?v=YE7VzlLtp-4').waitFor();
    expect((await downloadsOf(page)).map((download) => download.title)).toEqual([TITLE, null]);
  });

  it('says the whole of a name in a tooltip where it is cut, and nowhere else (#560)', async () => {
    const profile = await run.profile();
    const long = 'A talk whose title goes on and on, '.repeat(5).trim();
    await readyRows(profile, [
      { url: WATCH, fileName: 'watch', title: long },
      { url: WATCH, fileName: 'watch', title: 'A short one' },
    ]);
    const { page } = await run.launch(profile);
    const tip = page.getByRole('tooltip');

    await page.getByRole('treegrid').getByText(long, { exact: true }).hover();
    await tip.waitFor();
    expect(await tip.textContent()).toBe(long);
    // From an open tip, the next opens at once.
    await page.getByText('A short one', { exact: true }).hover();
    await tip.waitFor({ state: 'detached' });

    // The keyboard alone reads it too, once it rests on the row (#568).
    await rowOf(page, long).focus();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowLeft');
    await tip.getByText(long, { exact: true }).waitFor();
  });

  // A line that folds moves the list (#534, #545). Every action there, and counts of three digits,
  // written in the page: a list of as many would say no more of the line's room.
  it('keeps the filters on one line with "Start all", "Clear completed" and "Pause all" there', async () => {
    const profile = await run.profile();
    const file = run.keep(
      await startRangeServer({ body: randomBytes(64 * 1024), fileName: 'notes.pdf' }),
    );
    await readyRows(profile, [
      { url: file.url.replace(/[^/]+$/, 'later.pdf'), fileName: 'later.pdf', title: null },
    ]);
    const { page } = await run.launch(profile);
    const endless = run.keep(
      await startRangeServer({
        body: randomBytes(MIB),
        fileName: 'running.pdf',
        holdAfterBytes: 64 * 1024,
      }),
    );
    await paste(page, file.url, endless.url);
    await page.getByRole('button', { name: 'Clear completed' }).waitFor();
    await page.getByRole('button', { name: 'Start all' }).waitFor();
    await page.getByRole('button', { name: 'Pause all' }).waitFor();

    const lineOf = () =>
      page.evaluate(() => {
        const filters = document.querySelector('[role="group"][aria-label="Filter downloads"]');
        for (const count of filters?.querySelectorAll('button span') ?? []) {
          if (count.childElementCount === 0) count.textContent = '888';
        }
        const row = filters?.parentElement;
        // The question gives its button its width before it is asked.
        for (const words of row?.querySelectorAll('button span') ?? []) {
          if (words.childElementCount > 0) continue;
          if (words.textContent === 'Clear 1 completed') words.textContent = 'Clear 888 completed';
          if (words.textContent === 'Select 2 failed') words.textContent = 'Select 888 failed';
        }
        return { height: row?.getBoundingClientRect().height, text: filters?.textContent };
      });
    const one = { height: 32, text: 'All888In progress888Completed888' };
    // The field of ViraUI is taller than its buttons; two lines would be 64 at least.
    const searching = { ...one, height: 40 };
    const search = page.getByRole('searchbox', { name: 'Search downloads' });
    // Every button there under a kind or a search too, and the question of "Clear" inside the line,
    // over the point that was pressed (#924).
    const matching = async (when: string, line: typeof one, fits = true) => {
      for (const word of ['Start matching', 'Clear matching', 'Pause matching']) {
        await page.getByRole('button', { name: word }).waitFor();
      }
      expect(await lineOf(), when).toEqual(line);

      const clear = page.getByRole('button', { name: 'Clear matching' });
      const icon = await clear.boundingBox();
      if (icon === null) throw new Error('Not drawn');
      const x = icon.x + icon.width / 2;
      await page.mouse.click(x, icon.y + icon.height / 2);
      const question = page.getByRole('button', { name: /^Clear \d+ completed$/ });
      await question.waitFor();
      expect(await lineOf(), `${when}, asking`).toEqual(line);
      await atRest(page);
      const asked = await question.boundingBox();
      const room = await page.locator('.filters-line').boundingBox();
      if (asked === null || room === null) throw new Error('Not drawn');
      expect(asked.width, `${when}, the question's`).toBeGreaterThan(icon.width);
      expect(icon.x + asked.width <= room.x + room.width, `${when}, fits where it is`).toBe(fits);
      expect(asked.x + asked.width, when).toBeLessThanOrEqual(room.x + room.width + 0.5);
      expect(asked.x, when).toBeLessThan(x);
      expect(asked.x + asked.width, when).toBeGreaterThan(x);
      await page.keyboard.press('Escape');
      await clear.waitFor();
    };
    for (const width of [1040, 640]) {
      await viewportOf(page, width, 720);
      expect(await lineOf(), `At rest, ${String(width)}`).toEqual(one);

      await chooseKind(page, 'Document');
      await matching(`A kind, ${String(width)}`, one);
      await page.keyboard.press('Control+F');
      // The host of all three.
      await search.fill('127.0.0.1');
      // The smallest window has no room for a kind, a search and both actions.
      if (width === 1040) await matching('A kind and a search', searching);
      await chooseKind(page, 'All kinds');
      await matching(`A search, ${String(width)}`, searching);

      await search.fill('');
      await search.press('Escape');
      await search.waitFor({ state: 'detached' });
    }

    // The smallest window with the page enlarged by a third: the line folds, and the question would go
    // past its end.
    await viewportOf(page, 480, 720);
    await chooseKind(page, 'Document');
    await matching('A kind, enlarged', { ...one, height: 72 }, false);
    await chooseKind(page, 'All kinds');

    // The words come back as the empty search folds, which waits for the focus to leave the line:
    // the second click of a double click would land on "Start all".
    await viewportOf(page, 1040, 720);
    await page.keyboard.press('Control+F');
    await search.waitFor();
    await page.getByRole('button', { name: 'Clear completed' }).dblclick();
    await page.getByRole('button', { name: /^Clear \d+ completed$/ }).waitFor();
    expect((await downloadsOf(page)).map((download) => download.status).sort()).toEqual([
      'completed',
      'downloading',
      'ready',
    ]);
    await page.getByRole('textbox', { name: 'Links to download' }).click();
    await search.waitFor({ state: 'detached' });

    // What failed adds a button (#682), beside "Start all" and then without it.
    const nothing = createServer((_request, response) => response.writeHead(404).end());
    await once(nothing.listen(0, '127.0.0.1'), 'listening');
    run.keep({ close: async () => void nothing.close() });
    const gone = `http://127.0.0.1:${String((nothing.address() as AddressInfo).port)}`;
    await paste(page, `${gone}/one.bin`, `${gone}/two.bin`);
    const failed = page.getByRole('button', { name: /^Select \d+ failed$/ });
    await failed.waitFor();
    for (const width of [1040, 640]) {
      await viewportOf(page, width, 720);
      expect((await lineOf()).height, `What failed, ${String(width)}`).toBe(32);
    }
    await page.getByRole('button', { name: 'Start all' }).click();
    await page.getByRole('button', { name: 'Start all' }).waitFor({ state: 'detached' });
    for (const width of [1040, 640]) {
      await viewportOf(page, width, 720);
      expect((await lineOf()).height, `Nothing ready, ${String(width)}`).toBe(32);
    }

    await failed.press('Enter');
    const bar = page.getByRole('toolbar', { name: 'Selected downloads' });
    await bar.getByRole('button', { name: 'Remove' }).click();
    await bar.getByRole('button', { name: /^(Delete|Remove) \d+/ }).click();
    await until(async () =>
      (await downloadsOf(page)).every((download) => download.status !== 'failed'),
    );
  });

  // docs/design/ready-links.png and its light variant, taken from the real app by CI: a video's page
  // by its title, a program and a PDF "Ready", beside a running download, "Start all" beside the
  // filters.
  it('takes the captures of ready links beside a running download', async () => {
    const profile = await run.profile();
    const film = run.keep(
      await startRangeServer({
        body: randomBytes(64 * MIB),
        fileName: 'Holiday.mkv',
        chunkBytes: 32 * 1024,
        chunkDelayMs: 200,
      }),
    );
    // Local addresses: nothing is started, and a Start would ask this computer alone. The list
    // shows the newest first: the video's page, copied last, under the download pasted now.
    const at = (name: string) => film.url.replace(/[^/]+$/, name);
    await readyRows(profile, [
      { url: at('Report%202026.pdf'), fileName: 'Report 2026.pdf', title: null },
      { url: at('setup-2.4.1.exe'), fileName: 'setup-2.4.1.exe', title: null },
      {
        url: WATCH,
        fileName: 'watch',
        title: 'Big Buck Bunny 60fps 4K - Official Blender Foundation Short Film',
      },
    ]);
    const scia = await run.launch(profile);
    const { page } = scia;
    await viewportOf(page, 1040, 720);

    await paste(page, film.url);
    await until(async () =>
      (await downloadsOf(page)).some(
        (download) =>
          download.fileName === 'Holiday.mkv' &&
          download.totalBytes !== null &&
          download.downloadedBytes >= download.totalBytes * 0.2,
      ),
    );
    await page.getByRole('button', { name: 'Start all' }).waitFor();

    for (const [variant, name] of [
      ['dark', 'ready-links.png'],
      ['light', 'ready-links-light.png'],
    ] as const) {
      await scia.app.evaluate(({ nativeTheme }, source) => {
        nativeTheme.themeSource = source;
      }, variant);
      await settled(page, variant);
      await page.screenshot({ path: await captureTo(name) });
    }
  });
});
