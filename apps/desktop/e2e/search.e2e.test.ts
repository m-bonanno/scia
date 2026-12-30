import { randomBytes } from 'node:crypto';
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { DownloadStatus } from '@scia/core';
import { startRangeServer } from '@scia/server/testing/range-server.ts';
import type { Page } from 'playwright-core';
import { describe, expect, it } from 'vitest';
import { ALBUM, albumOf } from './album.ts';
import {
  allCompleted,
  chooseKind,
  downloadsOf,
  drawnCompleted,
  kindMenuOf,
  paste,
  type Run,
  type Scia,
  until,
  useRun,
  windowOf,
} from './scia.ts';
import { captureTo, viewportOf } from './under-notices.ts';

const KIB = 1024;

const numbered = (stem: string, from: number, to: number, extension: string): string[] =>
  Array.from(
    { length: to - from + 1 },
    (_, n) => `${stem}-${String(from + n).padStart(3, '0')}.${extension}`,
  );

// 152 rows: 60 videos, 50 documents and 40 songs, one name with an accent and one plain text.
const NAMES = [
  ...numbered('holiday', 1, 60, 'mp4'),
  ...numbered('report', 1, 50, 'pdf'),
  ...numbered('song', 101, 140, 'mp3'),
  'Café-menu.pdf',
  'notes.txt',
];

const rowsOf = (page: Page) => page.getByRole('treegrid', { name: 'Downloads' }).getByRole('row');
const searchboxOf = (page: Page) => page.getByRole('searchbox', { name: 'Search downloads' });
const foldedOf = (page: Page) => page.getByRole('button', { name: 'Search downloads' });
// A tab, by its name and its count.
const tabOf = (page: Page, name: string, count: number) =>
  page
    .getByRole('group', { name: 'Filter downloads' })
    .getByRole('button', { name: new RegExp(`^${name} ?${String(count)}$`) });

const titlesOf = (page: Page) =>
  rowsOf(page).evaluateAll((rows) =>
    rows.map((row) => {
      const id = row.getAttribute('aria-labelledby')?.split(' ')[0] ?? '';
      return document.getElementById(id)?.textContent ?? '';
    }),
  );

async function rowsShown(page: Page, count: number): Promise<void> {
  await until(async () => (await rowsOf(page).count()) === count).catch(async () => {
    throw new Error(`Rows shown: ${String(await rowsOf(page).count())}, not ${String(count)}`);
  });
}

// Every row completed and drawn so: rows that still change would move.
async function aLongList(run: Run, names: readonly string[] = NAMES): Promise<Scia> {
  const profile = await run.profile();
  const host = run.keep(await startRangeServer({ body: randomBytes(2 * KIB) }));
  const scia = await run.launch(profile);
  await viewportOf(scia.page, 1040, 720);
  await paste(scia.page, ...names.map((name) => host.url.replace(/sample\.bin$/, name)));
  await until(() => allCompleted(scia.page), 150_000);
  await until(async () => (await drawnCompleted(scia.page)) === names.length, 30_000);
  return scia;
}

// Nothing under the pointer, and nothing moving, in the variant asked.
async function settled(scia: Scia, variant: 'dark' | 'light'): Promise<void> {
  const { app, page } = scia;
  await app.evaluate(({ nativeTheme }, source) => {
    nativeTheme.themeSource = source;
  }, variant);
  await page.mouse.move(1, 1);
  await until(() =>
    page.evaluate(
      (wanted) =>
        matchMedia(`(prefers-color-scheme: ${wanted})`).matches &&
        document.getAnimations().length === 0,
      variant,
    ),
  );
}

describe('the real app, a download found by a search and a kind (#489)', () => {
  const run = useRun();

  it('narrows 152 rows as each key is typed, by name, accent, host and kind', async () => {
    const { page } = await aLongList(run);
    await rowsShown(page, NAMES.length);
    expect(await tabOf(page, 'All', NAMES.length).count()).toBe(1);

    // When the last key went down, and when the list first drew the rows it narrows to.
    await page.evaluate(() => {
      const times = { key: 0, drawn: 0 };
      (window as unknown as { searchTimes: typeof times }).searchTimes = times;
      window.addEventListener(
        'keydown',
        () => {
          times.key = performance.now();
          times.drawn = 0;
        },
        { capture: true },
      );
      const grid = document.querySelector('[role="treegrid"]');
      if (grid === null) throw new Error('No list');
      new MutationObserver(() => {
        if (times.drawn === 0 && grid.querySelectorAll('[role="row"]').length === 10) {
          times.drawn = performance.now();
        }
      }).observe(grid, { childList: true, subtree: true });
    });
    await page.keyboard.press('Control+f');
    await expect
      .poll(() => searchboxOf(page).evaluate((box) => box === document.activeElement))
      .toBe(true);
    await page.keyboard.type('holiday-05');
    await rowsShown(page, 10);
    const { key, drawn } = await page.evaluate(
      () => (window as unknown as { searchTimes: { key: number; drawn: number } }).searchTimes,
    );
    expect(drawn - key, 'From the last key to the list narrowed, in ms').toBeLessThan(400);
    expect(drawn).toBeGreaterThan(0);
    expect((await titlesOf(page)).sort()).toEqual(numbered('holiday', 50, 59, 'mp4'));
    expect(await tabOf(page, 'All', 10).count()).toBe(1);

    await searchboxOf(page).fill('cafe');
    await rowsShown(page, 1);
    expect(await titlesOf(page)).toEqual(['Café-menu.pdf']);

    // A word of the host and a word of the name, found in two texts of each row.
    await searchboxOf(page).fill('127.0.0.1 holiday');
    await rowsShown(page, 60);

    await searchboxOf(page).fill('');
    await chooseKind(page, 'Audio');
    await rowsShown(page, 40);
    expect(await tabOf(page, 'All', 40).count()).toBe(1);
    await searchboxOf(page).fill('song-12');
    await rowsShown(page, 10);
    await chooseKind(page, 'Document');
    await searchboxOf(page).fill('');
    await rowsShown(page, 52);
    await chooseKind(page, 'All kinds');
    expect(
      await kindMenuOf(page).evaluate((button) => button === document.activeElement),
      'The focus, back on the button that is an icon again',
    ).toBe(true);
    await rowsShown(page, NAMES.length);
  }, 240_000);

  it('selects at Ctrl+A only what it shows, and is emptied and folded by Escape', async () => {
    const { page } = await aLongList(run);
    await foldedOf(page).click();
    await searchboxOf(page).fill('report');
    await rowsShown(page, 50);

    await rowsOf(page).first().focus();
    await page.keyboard.press('Control+a');
    await page
      .getByRole('toolbar', { name: 'Selected downloads' })
      .getByText('50 selected', { exact: true })
      .waitFor();
    await page.keyboard.press('Escape');
    await page.getByRole('toolbar', { name: 'Selected downloads' }).waitFor({ state: 'detached' });
    expect(await searchboxOf(page).inputValue()).toBe('report');

    await searchboxOf(page).focus();
    await page.keyboard.press('Escape');
    await rowsShown(page, NAMES.length);
    expect(await searchboxOf(page).inputValue()).toBe('');
    await page.keyboard.press('Escape');
    await foldedOf(page).waitFor();
    expect(await foldedOf(page).evaluate((button) => button === document.activeElement)).toBe(true);
  }, 240_000);

  it('says when nothing matches, fits the narrowest window, and takes the captures', async () => {
    const scia = await aLongList(run);
    const { page } = scia;
    await page.keyboard.press('Control+f');
    await searchboxOf(page).fill('holiday-00');
    await rowsShown(page, 9);
    await settled(scia, 'dark');
    await page.screenshot({ path: await captureTo('find-a-download.png') });
    await settled(scia, 'light');
    await page.screenshot({ path: await captureTo('find-a-download-light.png') });

    await searchboxOf(page).fill('zzz');
    const empty = page.getByText('No downloads match “zzz”', { exact: true });
    await empty.waitFor();
    for (const [variant, name] of [
      ['dark', 'find-a-download-none.png'],
      ['light', 'find-a-download-none-light.png'],
    ] as const) {
      await settled(scia, variant);
      await page.screenshot({ path: await captureTo(name) });
    }
    // The words: the search's own is an icon.
    await page.getByRole('main').getByText('Clear search', { exact: true }).click();
    await rowsShown(page, NAMES.length);
    expect(await searchboxOf(page).evaluate((box) => box === document.activeElement)).toBe(true);

    await windowOf(scia, 640, 720);
    await searchboxOf(page).fill('holiday');
    await rowsShown(page, 60);
    const boxes = await Promise.all(
      [
        kindMenuOf(page),
        searchboxOf(page),
        page.getByRole('group', { name: 'Filter downloads' }),
      ].map(async (thing) => {
        const box = await thing.boundingBox();
        if (box === null) throw new Error('Not drawn');
        return box;
      }),
    );
    const width = await page.evaluate(() => document.documentElement.clientWidth);
    for (const box of boxes)
      expect(box.x + box.width, 'Within the window').toBeLessThanOrEqual(width);
    for (const [one, other] of [
      [boxes[0], boxes[1]],
      [boxes[0], boxes[2]],
      [boxes[1], boxes[2]],
    ] as const) {
      if (one === undefined || other === undefined) throw new Error('No box');
      const apart =
        one.x + one.width <= other.x ||
        other.x + other.width <= one.x ||
        one.y + one.height <= other.y ||
        other.y + other.height <= one.y;
      expect(apart, 'The menu, the field and the tabs do not overlap').toBe(true);
    }
    for (const [variant, name] of [
      ['dark', 'find-a-download-narrow.png'],
      ['light', 'find-a-download-narrow-light.png'],
    ] as const) {
      await settled(scia, variant);
      await page.screenshot({ path: await captureTo(name) });
    }

    await searchboxOf(page).fill('');
    await rowsShown(page, NAMES.length);
    await windowOf(scia, 1040, 720);
    await kindMenuOf(page).click();
    const menu = page.getByRole('menu');
    for (const [variant, name] of [
      ['dark', 'find-a-download-kinds.png'],
      ['light', 'find-a-download-kinds-light.png'],
    ] as const) {
      await settled(scia, variant);
      await page.screenshot({ path: await captureTo(name) });
    }
    expect(await searchboxOf(page).isVisible(), 'The open search stays beside it').toBe(true);
    await page.keyboard.press('Escape');
    await menu.waitFor({ state: 'detached' });

    const placed = async () => {
      const button = await kindMenuOf(page).boundingBox();
      await kindMenuOf(page).click();
      await menu.waitFor();
      const height = await page.evaluate(() => document.documentElement.clientHeight);
      const open = await menu.boundingBox();
      if (button === null || open === null) throw new Error('Not drawn');
      expect(open.y, 'Below the title bar').toBeGreaterThanOrEqual(48);
      expect(open.y + open.height, 'Within the window').toBeLessThanOrEqual(height);
      return open.y < button.y ? 'above' : 'below';
    };
    await windowOf(scia, 640, 420);
    expect(await placed()).toBe('below');
    await page.keyboard.press('Escape');
    await menu.waitFor({ state: 'detached' });
    // The page enlarged: it opens above its button, where the title bar is.
    await viewportOf(page, 320, 300);
    expect(await placed()).toBe('above');
    await page.getByRole('menuitemradio', { name: 'Other' }).click();
    await rowsShown(page, 0);
  }, 240_000);
});

describe('the real app, its list shown from its first row (#544)', () => {
  const run = useRun();

  it('opens a search, a kind and a filter at the top, and shows every row again where they were left', async () => {
    const { page } = await aLongList(run, [
      ...numbered('report', 1, 15, 'pdf'),
      ...numbered('holiday', 1, 15, 'mp4'),
    ]);
    const list = page.getByRole('treegrid', { name: 'Downloads' });
    const scrollTop = () =>
      list.evaluate((grid) => grid.closest('.list-room')?.firstElementChild?.scrollTop);
    const isAt = (top: number, when: string) =>
      until(async () => (await scrollTop()) === top).catch(async () => {
        throw new Error(`${when}: scrolled by ${String(await scrollTop())}, not ${String(top)}`);
      });
    // Resolved once the page was told of the scroll, a frame later.
    await list.evaluate(
      (grid) =>
        new Promise<void>((resolve) => {
          const area = grid.closest('.list-room')?.firstElementChild;
          if (!area) throw new Error('The list scrolls in no area.');
          area.addEventListener(
            'scroll',
            () => {
              resolve();
            },
            { once: true },
          );
          area.scrollTop = 1000;
        }),
    );

    await page.keyboard.press('Control+f');
    await searchboxOf(page).fill('report');
    await rowsShown(page, 15);
    await isAt(0, 'A search');
    await page.keyboard.press('Escape');
    await rowsShown(page, 30);
    await isAt(1000, 'The search emptied');

    await page.keyboard.press('Escape');
    await foldedOf(page).waitFor();
    await chooseKind(page, 'Document');
    await rowsShown(page, 15);
    await isAt(0, 'A kind');
    await chooseKind(page, 'All kinds');
    await rowsShown(page, 30);
    await isAt(1000, 'Every kind again');

    await tabOf(page, 'Completed', 30).click();
    await isAt(0, 'Another filter');
    await tabOf(page, 'All', 30).click();
    await isAt(1000, 'Every row again');

    const host = run.keep(await startRangeServer({ body: randomBytes(2 * KIB) }));
    await paste(page, host.url);
    await rowsShown(page, 31);
    await isAt(0, 'An add');
  }, 120_000);
});

describe('the real app, its buttons under a kind (#924)', () => {
  const run = useRun();
  const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name });
  const statusesOf = async (page: Page) =>
    Object.fromEntries(
      (await downloadsOf(page)).map((download) => [download.fileName, download.status]),
    );

  it('pauses and resumes the downloads of the kind alone, and leaves Scia itself running', async () => {
    const hosts = await Promise.all(
      ['film.mp4', 'photo.jpg'].map(async (fileName) =>
        run.keep(
          await startRangeServer({
            body: randomBytes(1024 * KIB),
            fileName,
            holdAfterBytes: 256 * KIB,
          }),
        ),
      ),
    );
    const { page } = await run.launch(await run.profile());
    await paste(page, ...hosts.map(({ url }) => url));
    const { Downloading, Paused, Completed } = DownloadStatus;
    await until(async () =>
      (await downloadsOf(page)).every(({ downloadedBytes }) => downloadedBytes > 0),
    );

    await chooseKind(page, 'Video');
    await button(page, 'Pause matching').click();
    await button(page, 'Resume matching').waitFor();
    expect(await statusesOf(page)).toEqual({ 'film.mp4': Paused, 'photo.jpg': Downloading });

    // A link added now starts, and shows the whole list again.
    const added = run.keep(
      await startRangeServer({ body: randomBytes(2 * KIB), fileName: 'notes.txt' }),
    );
    await paste(page, added.url);
    await until(async () => (await statusesOf(page))['notes.txt'] === Completed);
    await button(page, 'Pause all').waitFor();
    expect(await page.getByRole('banner').getByText('Paused').count()).toBe(0);

    for (const host of hosts) host.release();
    await chooseKind(page, 'Video');
    await button(page, 'Resume matching').click();
    await until(() => allCompleted(page), 60_000);
  }, 120_000);

  it('clears the videos of a folder of videos and images, and keeps every file on the disk', async () => {
    const names = ['Day 1.mp4', 'Day 2.mp4', 'Map.jpg', 'Tickets.jpg'];
    const { site, link } = await albumOf(run, { bytes: 64 * KIB, names });
    const { page } = await run.launch(await run.profile(), { args: [`--bunkr=${site.url}`] });
    await paste(page, link);
    await until(
      async () => (await downloadsOf(page)).length === names.length && (await allCompleted(page)),
      60_000,
    );
    const paths = (await downloadsOf(page)).map(({ directory, fileName }) =>
      join(directory, fileName),
    );
    const rows = page.getByRole('row').filter({ has: page.getByText(ALBUM, { exact: true }) });
    await rows.waitFor();

    await chooseKind(page, 'Video');
    await button(page, 'Clear matching').click();
    await button(page, 'Clear 2 completed').click();

    await until(async () => (await downloadsOf(page)).length === 2);
    expect(Object.keys(await statusesOf(page)).sort()).toEqual(['Map.jpg', 'Tickets.jpg']);
    for (const path of paths) expect((await stat(path)).size, path).toBe(64 * KIB);
    await chooseKind(page, 'All kinds');
    await rows.waitFor();
  }, 120_000);

  it('takes the question of "Clear" back as the kind changes: a press where it was asks again', async () => {
    const { page } = await aLongList(run, ['film.mp4', 'photo.jpg']);
    await chooseKind(page, 'Video');
    const clear = button(page, 'Clear matching');
    const box = await clear.boundingBox();
    if (box === null) throw new Error('Not drawn');
    const press = () => page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await press();
    await button(page, 'Clear 1 completed').waitFor();

    await chooseKind(page, 'Image');
    await clear.waitFor();
    expect(await clear.boundingBox()).toEqual(box);
    await press();
    await button(page, 'Clear 1 completed').waitFor();

    expect(await downloadsOf(page)).toHaveLength(2);
  }, 120_000);
});

describe('the real app, its list under the field above (#537)', () => {
  const run = useRun();

  it('keeps the rows as wide as the field, scrolling or not, and in reach with the page enlarged', async () => {
    const profile = await run.profile();
    const host = run.keep(await startRangeServer({ body: randomBytes(2 * KIB) }));
    const { page } = await run.launch(profile);
    const add = async (names: readonly string[], drawn: number) => {
      await paste(page, ...names.map((name) => host.url.replace(/sample\.bin$/, name)));
      await until(async () => (await drawnCompleted(page)) === drawn, 60_000);
    };
    const measured = () =>
      page.evaluate(() => {
        const row = document.querySelector('[role="treegrid"] [role="row"]');
        const field = document.querySelector('main form');
        const list = document.querySelector('[role="treegrid"]')?.closest('.list-room');
        const room = list?.firstElementChild;
        if (!row || !field || !list || !room) throw new Error('Not drawn');
        const [r, f] = [row.getBoundingClientRect(), field.getBoundingClientRect()];
        return {
          left: r.left - f.left,
          right: r.right - f.right,
          scrolls: room.scrollHeight > room.clientHeight,
          room: room.clientHeight,
          // 8 px (#154), and ViraUI draws no arrows.
          thumb: list.querySelector(':scope > [data-orientation="vertical"] > *')?.clientWidth,
        };
      });
    await viewportOf(page, 1040, 720);
    await add(numbered('one', 1, 1, 'zip'), 1);
    expect(await measured()).toMatchObject({ left: 0, right: 0, scrolls: false });
    await add(numbered('more', 1, 19, 'zip'), 20);
    expect(await measured()).toMatchObject({ left: 0, right: 0, scrolls: true, thumb: 8 });

    // The smallest window at a zoom of 200 %.
    await viewportOf(page, 320, 210);
    const { left, right, room } = await measured();
    expect([left, right]).toEqual([0, 0]);
    expect(room).toBeGreaterThanOrEqual(90);
    const over = () =>
      page.evaluate(() => {
        let area = document.querySelector('.page-room');
        while (area && getComputedStyle(area).overflowY !== 'scroll') area = area.parentElement;
        return area ? area.scrollWidth - area.clientWidth : null;
      });
    expect(await over(), 'Nothing wider than the window').toBe(0);
    await rowsOf(page).first().focus();
    await page.keyboard.press('Control+a');
    await page.getByRole('toolbar', { name: 'Selected downloads' }).waitFor();
    expect(await over(), 'Nor with rows selected').toBe(0);
    await page.keyboard.press('Escape');
    await page.getByRole('toolbar', { name: 'Selected downloads' }).waitFor({ state: 'detached' });
    await page.keyboard.press('End');
    const last = await rowsOf(page).last().boundingBox();
    if (last === null) throw new Error('Not drawn');
    expect(last.y).toBeGreaterThanOrEqual(0);
    expect(last.y + last.height).toBeLessThanOrEqual(210);
  }, 120_000);
});
