import { randomBytes } from 'node:crypto';
import { access, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { startAllDebridServer } from '@scia/server/testing/alldebrid-server.ts';
import { type RangeServer, startRangeServer } from '@scia/server/testing/range-server.ts';
import { DownloadStatus } from '@scia/core';
import type { Page } from 'playwright-core';
import { describe, expect, it } from 'vitest';
import { ALBUM, FILES, slowAlbum } from './album.ts';
import {
  allCompleted,
  chooseKind,
  downloadsOf,
  drawnCompleted,
  paste,
  rowOf,
  type Run,
  type Scia,
  tokenOf,
  until,
  useRun,
  windowOf,
} from './scia.ts';
import { captureTo, scrollToEnd, viewportOf } from './under-notices.ts';

const KIB = 1024;
const MIB = 1024 * KIB;
// Made up, as every key of a spec.
const KEY = 'e2e-made-up-key-0123456789';
const PART_SUFFIX = '.scia';

const rowsOf = (page: Page) => page.getByRole('treegrid', { name: 'Downloads' }).getByRole('row');

const keysOf = (page: Page) =>
  rowsOf(page).evaluateAll((rows) => rows.map((row) => (row as HTMLElement).dataset.row ?? ''));

// The rows the page says are selected, by key, in the list's order.
const selectedOf = (page: Page) =>
  rowsOf(page).evaluateAll((rows) =>
    rows
      .filter((row) => row.getAttribute('aria-selected') === 'true')
      .map((row) => (row as HTMLElement).dataset.row ?? ''),
  );

const barOf = (page: Page) => page.getByRole('toolbar', { name: 'Selected downloads' });
const filtersOf = (page: Page) => page.getByRole('group', { name: 'Filter downloads' });

// What each of the bar's buttons says: a question's word not said is drawn invisible, and is no
// part of what the button shows.
const labelsOf = (page: Page) =>
  barOf(page)
    .getByRole('button')
    .evaluateAll((buttons) => buttons.map((button) => (button as HTMLElement).innerText.trim()));

// The region that says what is selected and what an action did, read by a screen reader only.
const statusOf = (page: Page) => page.locator('main p[role="status"]');

// The name each row shows, in the list's order: its name is the first element it is labelled by.
const namesShown = (page: Page) =>
  rowsOf(page).evaluateAll((rows) =>
    rows.map((row) => {
      const id = row.getAttribute('aria-labelledby')?.split(' ')[0] ?? '';
      return document.getElementById(id)?.textContent ?? '';
    }),
  );

// A press on the row's name: the row's body, not one of its controls.
const pressName = (page: Page, fileName: string, modifiers: ('Control' | 'Shift')[] = []) =>
  rowOf(page, fileName).getByText(fileName, { exact: true }).click({ modifiers });

// A host slow enough for its downloads to be running all through a spec.
async function slowHost(run: Run, fileName: string) {
  return run.keep(
    await startRangeServer({
      body: randomBytes(64 * MIB),
      fileName,
      chunkBytes: 32 * KIB,
      chunkDelayMs: 300,
    }),
  );
}

async function arrived(page: Page, fileName: string): Promise<void> {
  await until(async () =>
    (await downloadsOf(page)).some(
      (download) =>
        download.fileName === fileName &&
        download.totalBytes !== null &&
        download.downloadedBytes >= download.totalBytes * 0.02,
    ),
  );
}

async function completed(page: Page, url: string, fileName: string): Promise<void> {
  await paste(page, url);
  await rowOf(page, fileName).getByRole('button', { name: 'Show in folder' }).waitFor();
}

async function failed(page: Page, url: string, fileName: string): Promise<void> {
  await paste(page, url);
  await rowOf(page, fileName).getByText('The file is no longer at this address.').waitFor();
}

async function paused(page: Page, fileName: string): Promise<void> {
  await rowOf(page, fileName).getByRole('button', { name: 'Pause', exact: true }).click();
  await until(async () =>
    (await downloadsOf(page)).some(
      (download) => download.fileName === fileName && download.status === DownloadStatus.Paused,
    ),
  );
  await rowOf(page, fileName).getByRole('button', { name: 'Resume', exact: true }).waitFor();
}

// Two running downloads above a failed one and a completed one, newest first: `second.bin`,
// `first.bin`, `photos.zip`, `notes.txt`; and the host that answers `photos.zip` with a 404.
async function fourRows(run: Run): Promise<{ page: Page; gone: RangeServer }> {
  const profile = await run.profile();
  const done = run.keep(await startRangeServer({ body: randomBytes(256 * KIB) }));
  const gone = run.keep(await startRangeServer({ body: Buffer.alloc(0), status: 404 }));
  const first = await slowHost(run, 'first.bin');
  const second = await slowHost(run, 'second.bin');
  const { page } = await run.launch(profile);
  await completed(page, done.url.replace(/sample\.bin$/, 'notes.txt'), 'notes.txt');
  await failed(page, gone.url.replace(/sample\.bin$/, 'photos.zip'), 'photos.zip');
  await paste(page, first.url);
  await arrived(page, 'first.bin');
  await paste(page, second.url);
  await arrived(page, 'second.bin');
  return { page, gone };
}

// Completed downloads named `file-01.bin` on, every one drawn completed: rows that still change
// would move under the pointer.
async function completedRows(run: Run, count: number): Promise<{ scia: Scia; names: string[] }> {
  const profile = await run.profile();
  const host = run.keep(await startRangeServer({ body: randomBytes(64 * KIB) }));
  const names = Array.from(
    { length: count },
    (_, n) => `file-${String(n + 1).padStart(2, '0')}.bin`,
  );
  const scia = await run.launch(profile);
  await paste(scia.page, ...names.map((name) => host.url.replace(/sample\.bin$/, name)));
  await until(() => allCompleted(scia.page));
  await until(async () => (await drawnCompleted(scia.page)) === count);
  return { scia, names };
}

// The page enlarged in the smallest window, where a kind chosen leaves the open search no room on
// the filters' line.
async function enlarged(scia: Scia, factor: number): Promise<void> {
  const { app, page } = scia;
  const width = await page.evaluate(() => window.innerWidth);
  await app.evaluate(({ BrowserWindow }, zoom) => {
    BrowserWindow.getAllWindows()[0]?.webContents.setZoomFactor(zoom);
  }, factor);
  await until(() => page.evaluate((before) => window.innerWidth !== before, width));
}

// How far the open search starts under the filters' end: below zero on their own line.
const searchUnderFilters = (page: Page) =>
  page
    .getByRole('searchbox', { name: 'Search downloads' })
    .evaluate(
      (search) =>
        search.getBoundingClientRect().top -
        (document.querySelector('[aria-label="Filter downloads"]')?.getBoundingClientRect()
          .bottom ?? Infinity),
    );

// The area the list scrolls in, as the page lays it out.
const scrollerOf = (page: Page) =>
  page.getByRole('treegrid', { name: 'Downloads' }).evaluate((grid) => {
    let area = grid.parentElement;
    while (area !== null && !['auto', 'scroll'].includes(getComputedStyle(area).overflowY)) {
      area = area.parentElement;
    }
    const box = area?.getBoundingClientRect();
    return { scrollTop: area?.scrollTop ?? 0, bottom: box?.bottom ?? 0 };
  });

// Resolved once a frame is drawn: the list scrolls by what the line above it takes just before.
const drawn = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            resolve();
          });
        });
      }),
  );

// What the first row's tile shows of its two: its kind's icon, its box.
const tileShows = (page: Page) =>
  rowsOf(page)
    .first()
    .locator('[data-tile] > *')
    .evaluateAll((parts) =>
      parts
        .filter((part) => getComputedStyle(part).display !== 'none')
        .map((part) => (part.hasAttribute('data-box') ? 'box' : 'kind')),
    );

const centreOf = async (page: Page, index: number) => {
  const box = await rowsOf(page).nth(index).boundingBox();
  if (box === null) throw new Error(`Row ${String(index)} is not drawn.`);
  // Past the tile, on the row's name: its body.
  return { x: box.x + 80, y: box.y + box.height / 2, top: box.y };
};

const exists = (path: string) =>
  access(path).then(
    () => true,
    () => false,
  );

describe('the real app, its rows selected and acted on at once (#411)', () => {
  const run = useRun();

  it('selects by a click, Ctrl, Shift and the tile, and puts the bar in the filters’ place without moving a row', async () => {
    const { page, gone } = await fourRows(run);
    const [second = '', first = '', photos = '', notes = ''] = await keysOf(page);
    expect(await filtersOf(page).count()).toBe(1);
    expect(await page.getByRole('button', { name: 'Clear completed' }).count()).toBe(1);
    const topBefore = (await centreOf(page, 0)).top;

    await page.mouse.move(1, 1);
    expect(await tileShows(page)).toEqual(['kind']);
    await rowsOf(page).first().locator('[data-tile]').hover();
    expect(await tileShows(page)).toEqual(['box']);

    await pressName(page, 'second.bin');
    await barOf(page).waitFor();
    const topAfter = (await centreOf(page, 0)).top;

    expect(await selectedOf(page)).toEqual([second]);
    expect(await filtersOf(page).count()).toBe(0);
    expect(await page.getByRole('button', { name: 'Clear completed' }).count()).toBe(0);
    expect(topAfter, `The first row's top: ${String(topBefore)} before the bar`).toBe(topBefore);

    await pressName(page, 'first.bin', ['Control']);
    await until(async () => (await selectedOf(page)).length !== 1).catch(() => undefined);
    expect(await selectedOf(page), 'Ctrl+click on a second row').toEqual([second, first]);
    await barOf(page).getByText('2 selected', { exact: true }).waitFor();

    await pressName(page, 'notes.txt', ['Shift']);
    await until(async () => (await selectedOf(page)).length !== 2).catch(() => undefined);
    expect(await selectedOf(page), 'Shift+click from the second row to the last').toEqual([
      first,
      photos,
      notes,
    ]);

    await rowsOf(page).first().locator('[data-tile]').click();
    await until(async () => (await selectedOf(page)).length !== 3).catch(() => undefined);
    expect(await selectedOf(page), "A click on the first row's tile").toEqual([
      second,
      first,
      photos,
      notes,
    ]);
    expect(await labelsOf(page)).toEqual([
      'Pause 2 of 4',
      'Retry 1 of 4',
      'Move to trash 1 of 4',
      'Remove',
      'Select none',
    ]);

    // Its host still answers 404: the row fails again at once, and its host was asked again.
    const askedBefore = gone.asked.length;
    await barOf(page).getByRole('button', { name: 'Retry 1 of 4', exact: true }).click();
    await until(async () => (await statusOf(page).textContent()) === 'Retrying 1 download.').catch(
      async () => {
        throw new Error(
          `After the bar's Retry, the region says: ${String(await statusOf(page).textContent())}`,
        );
      },
    );
    // The engine answers before it asks the host.
    await until(() => gone.asked.length > askedBefore).catch(() => {
      throw new Error(
        `After the bar's Retry, its host was asked ${String(askedBefore)} times still`,
      );
    });
    expect(await selectedOf(page), 'The selection kept after Retry').toEqual([
      second,
      first,
      photos,
      notes,
    ]);
  });

  it('selects with Space, Shift+↓ and Ctrl+A, and selects none with Escape', async () => {
    const { scia } = await completedRows(run, 4);
    const { page } = scia;
    const keys = await keysOf(page);
    await rowsOf(page).first().focus();

    await page.keyboard.press('Space');
    await barOf(page).waitFor();
    expect(await selectedOf(page), 'Space on the first row').toEqual(keys.slice(0, 1));
    await page.keyboard.press('Space');
    await barOf(page).waitFor({ state: 'detached' });
    expect(await selectedOf(page), 'Space again on the first row').toEqual([]);

    await page.keyboard.press('Space');
    await barOf(page).waitFor();
    await page.keyboard.press('Escape');
    await barOf(page)
      .waitFor({ state: 'detached' })
      .catch(() => undefined);
    expect(await selectedOf(page), 'Escape').toEqual([]);
    await filtersOf(page).waitFor();

    await page.keyboard.press('Space');
    await page.keyboard.press('Shift+ArrowDown');
    await page.keyboard.press('Shift+ArrowDown');
    await until(async () => (await selectedOf(page)).length === 3).catch(() => undefined);
    expect(await selectedOf(page), 'Space, then Shift+↓ twice').toEqual(keys.slice(0, 3));

    await page.keyboard.press('Control+A');
    await until(async () => (await selectedOf(page)).length === 4).catch(() => undefined);
    expect(await selectedOf(page), 'Ctrl+A').toEqual(keys);

    await page.keyboard.press('Escape');
    await barOf(page)
      .waitFor({ state: 'detached' })
      .catch(() => undefined);
    expect(await selectedOf(page), 'Escape after Ctrl+A').toEqual([]);
    await filtersOf(page).waitFor();
  });

  it('walks the bar with the arrows as one Tab stop, and only asks while Space is held on its Remove', async () => {
    const { scia } = await completedRows(run, 2);
    const { page } = scia;
    const focused = (name: string) =>
      barOf(page)
        .getByRole('button', { name, exact: true })
        .evaluate((button) => button === document.activeElement);
    await rowsOf(page).first().focus();
    await page.keyboard.press('Control+A');
    await barOf(page).waitFor();

    // Back over the search and the menu of kinds, to the bar's first button.
    for (let step = 0; step < 3; step += 1) await page.keyboard.press('Shift+Tab');
    expect(await focused('Move to trash')).toBe(true);
    await page.keyboard.press('End');
    expect(await focused('Select none')).toBe(true);
    await page.keyboard.press('ArrowLeft');
    expect(await focused('Remove')).toBe(true);
    // Each press of a key not let go is a repeat of it.
    for (let repeat = 0; repeat < 5; repeat += 1) await page.keyboard.down('Space');
    await page.keyboard.up('Space');

    await barOf(page).getByRole('button', { name: 'Remove 2', exact: true }).waitFor();
    expect(await rowsOf(page).count()).toBe(2);
    await page.keyboard.press('Tab');
    expect(await barOf(page).evaluate((bar) => bar.contains(document.activeElement))).toBe(false);
  });

  it('pauses, resumes and removes a selection, asking first, keeping the completed file and deleting the unfinished ones', async () => {
    const profile = await run.profile();
    const reportBody = randomBytes(256 * KIB);
    const report = run.keep(
      await startRangeServer({ body: reportBody, fileName: 'Annual report.pdf' }),
    );
    const concert = await slowHost(run, 'concert.flac');
    const film = await slowHost(run, 'film.mkv');
    const { page } = await run.launch(profile);
    await completed(page, report.url, 'Annual report.pdf');
    await paste(page, concert.url);
    await arrived(page, 'concert.flac');
    await paused(page, 'concert.flac');
    await paste(page, film.url);
    await arrived(page, 'film.mkv');
    const parts = ['concert.flac', 'film.mkv'].map((name) =>
      join(profile.downloads, `${name}${PART_SUFFIX}`),
    );
    for (const part of parts) expect(await exists(part), part).toBe(true);
    const statuses = async () =>
      (await downloadsOf(page)).map((download) => `${download.fileName}: ${download.status}`);

    await rowOf(page, 'film.mkv').getByRole('button', { name: 'Pause', exact: true }).waitFor();
    await pressName(page, 'film.mkv');
    await page.keyboard.press('Control+A');
    await barOf(page).getByText('3 selected', { exact: true }).waitFor();
    await barOf(page)
      .getByRole('button', { name: /^Pause/ })
      .click();
    await until(async () =>
      (await downloadsOf(page)).every(
        (download) =>
          download.status !== DownloadStatus.Downloading &&
          download.status !== DownloadStatus.Queued,
      ),
    ).catch(async () => {
      throw new Error(`After the bar's Pause: ${(await statuses()).join(', ')}`);
    });

    // The bar acts on what the page draws, up to a list after the engine (#268): both drawn paused.
    for (const name of ['concert.flac', 'film.mkv']) {
      await rowOf(page, name).getByRole('button', { name: 'Resume', exact: true }).waitFor();
    }
    await barOf(page)
      .getByRole('button', { name: /^Resume/ })
      .click();
    await until(async () =>
      (await downloadsOf(page))
        .filter((download) => download.fileName !== 'Annual report.pdf')
        .every(
          (download) =>
            download.status === DownloadStatus.Downloading ||
            download.status === DownloadStatus.Queued,
        ),
    ).catch(async () => {
      throw new Error(`After the bar's Resume: ${(await statuses()).join(', ')}`);
    });

    await barOf(page).getByRole('button', { name: 'Remove', exact: true }).click();
    const asking = barOf(page).getByRole('button', { name: 'Delete 2 unfinished', exact: true });
    await asking.waitFor();
    // Its colours change by a transition: read once it has ended.
    await until(() => asking.evaluate((button) => button.getAnimations().length === 0));
    const fill = await asking.evaluate((button) => getComputedStyle(button).backgroundColor);
    const destructive = await tokenOf(page, '--destructive');
    await asking.click();
    await until(async () => ((await statusOf(page).textContent()) ?? '').startsWith('Removed'));

    expect(await statuses(), 'The list after the bar removed every row').toEqual([]);
    for (const part of parts) {
      await until(async () => !(await exists(part))).catch(() => {
        throw new Error(`${part} is still on the disk after the removal`);
      });
    }
    expect(
      Buffer.compare(await readFile(join(profile.downloads, 'Annual report.pdf')), reportBody),
    ).toBe(0);
    expect(await statusOf(page).textContent()).toBe(
      'Removed 3 from the list, 2 unfinished deleted.',
    );
    // Only this form is compared (.claude/gotchas/specs.md, #246).
    expect(destructive).toMatch(/^rgb\(\d+, \d+, \d+\)$/);
    expect(fill, 'The question wears the destructive token').toBe(destructive);
  });

  it('selects the rows a drag passes over, scrolling at the edge, and selects no text', async () => {
    const { scia } = await completedRows(run, 14);
    const { page } = scia;
    await viewportOf(page, 1040, 520);
    const keys = await keysOf(page);
    const last = keys.at(-1) ?? '';
    const from = await centreOf(page, 0);
    const to = await centreOf(page, 2);

    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 8 });
    await page.mouse.up();
    await until(async () => (await selectedOf(page)).length === 3).catch(() => undefined);

    expect(await selectedOf(page), 'A drag from the first row to the third').toEqual(
      keys.slice(0, 3),
    );
    expect(await page.evaluate(() => window.getSelection()?.toString() ?? '')).toBe('');

    const before = await scrollerOf(page);
    const lastTop = (await centreOf(page, keys.length - 1)).top;
    expect(
      lastTop,
      `The last row below the area's bottom, ${String(before.bottom)}`,
    ).toBeGreaterThan(before.bottom);
    expect(before.scrollTop).toBe(0);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x, before.bottom - 4, { steps: 8 });
    await until(async () => (await selectedOf(page)).includes(last)).catch(() => undefined);
    const after = await scrollerOf(page);
    await page.mouse.up();

    expect(
      after.scrollTop,
      'The list scrolled under a drag held at its bottom edge',
    ).toBeGreaterThan(0);
    expect(await selectedOf(page), 'A drag held at the bottom edge').toEqual(keys);
    expect(await page.evaluate(() => window.getSelection()?.toString() ?? '')).toBe('');
  });

  // The E2E suite runs on CI runners only (#218): the runner's clipboard, never a person's.
  it('puts the names of the selected rows on the clipboard at Ctrl+C, one a line', async () => {
    const { scia, names } = await completedRows(run, 3);
    const { app, page } = scia;
    const [, second = '', third = ''] = names;
    await app.evaluate(({ clipboard }) => clipboard.writeText('nothing copied yet'));
    const clipboardText = () => app.evaluate(({ clipboard }) => clipboard.readText());

    await pressName(page, third);
    await pressName(page, second, ['Control']);
    await barOf(page).getByText('2 selected', { exact: true }).waitFor();
    await page.keyboard.press('Control+C');
    await until(async () => (await clipboardText()) !== 'nothing copied yet').catch(
      () => undefined,
    );

    // One a line, in the list's order.
    const shown = await namesShown(page);
    expect(await clipboardText()).toBe(
      shown.filter((name) => name === second || name === third).join('\n'),
    );
    await until(async () => (await statusOf(page).textContent()) !== '').catch(() => undefined);
    expect(await statusOf(page).textContent()).toBe('Copied 2 names.');
  });

  it('draws its status region before anything is said, for a screen reader to hear it', async () => {
    const profile = await run.profile();
    const { page } = await run.launch(profile);

    const region = await statusOf(page).evaluate((element) => ({
      display: getComputedStyle(element).display,
      width: element.clientWidth,
      text: element.textContent,
    }));

    // For the ear alone: one pixel wide.
    expect(region).toEqual({ display: 'block', width: 1, text: '' });
  });

  it.each([
    // A list shorter than its area, one longer than it, and the smallest window.
    [1040, 720],
    [1040, 420],
    [640, 420],
  ])(
    'moves no row as the bar takes one line or two, comes and goes, at %i × %i (#525)',
    async (width, height) => {
      const profile = await run.profile();
      const done = run.keep(await startRangeServer({ body: randomBytes(256 * KIB) }));
      const gone = run.keep(await startRangeServer({ body: Buffer.alloc(0), status: 404 }));
      const running = await slowHost(run, 'running.bin');
      const resting = await slowHost(run, 'resting.bin');
      const scia = await run.launch(profile);
      const { page } = scia;
      await failed(page, gone.url.replace(/sample\.bin$/, 'gone.zip'), 'gone.zip');
      await completed(page, done.url.replace(/sample\.bin$/, 'notes.txt'), 'notes.txt');
      await paste(page, resting.url);
      await arrived(page, 'resting.bin');
      await paused(page, 'resting.bin');
      await paste(page, running.url);
      await arrived(page, 'running.bin');
      await windowOf(scia, width, height);
      // From the end of the list, where the browser cuts the scroll short as the area grows.
      const toTheEnd = () => scrollToEnd(page.getByRole('treegrid', { name: 'Downloads' }));
      await toTheEnd();
      const topOf = async () => {
        await drawn(page);
        return (await centreOf(page, 3)).top;
      };
      const barHeight = () =>
        barOf(page).evaluate((bar) => Math.round(bar.getBoundingClientRect().height));
      const atRest = await topOf();

      await rowOf(page, 'gone.zip').locator('[data-tile]').click();
      await barOf(page).getByText('1 selected', { exact: true }).waitFor();
      const oneLine = await barHeight();
      expect(await topOf(), 'One row selected').toBe(atRest);

      await page.keyboard.press('Control+A');
      await barOf(page).getByText('4 selected', { exact: true }).waitFor();
      expect(await barHeight(), 'The bar takes a second line').toBeGreaterThan(oneLine);
      expect(await topOf(), 'Every row selected').toBe(atRest);
      await toTheEnd();
      expect(await topOf(), 'Every row selected, from the end of the list').toBe(atRest);

      await barOf(page).getByRole('button', { name: 'Select none', exact: true }).click();
      await filtersOf(page).waitFor();
      expect(await topOf(), 'None selected again').toBe(atRest);

      await page.keyboard.press('Control+F');
      const search = page.getByRole('searchbox', { name: 'Search downloads' });
      await search.waitFor();
      expect(await topOf(), 'The search open').toBe(atRest);

      await search.fill('gone');
      await until(async () => (await rowsOf(page).count()) === 1);
      await drawn(page);
      const { scrollTop } = await scrollerOf(page);
      expect(scrollTop, 'The one match, shown whole').toBe(0);
    },
  );

  it('shows the first match whole when the search is typed in as it opens (#542)', async () => {
    const { scia } = await completedRows(run, 12);
    const { page } = scia;
    await windowOf(scia, 640, 720);
    await enlarged(scia, 1.2);
    await chooseKind(page, 'Other');
    await drawn(page);

    // In one task of the page, which no key pressed from here is sure to be: the text is there
    // before a frame tells the list how tall the line has become.
    await page.evaluate(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', ctrlKey: true }));
      // React draws the field in a microtask.
      await Promise.resolve();
      const field = document.activeElement;
      if (!(field instanceof HTMLInputElement)) throw new Error('The search is not open.');
      const value = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
      value?.set?.call(field, 'file');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await drawn(page);

    const search = page.getByRole('searchbox', { name: 'Search downloads' });
    expect(await search.inputValue()).toBe('file');
    expect(await searchUnderFilters(page), 'A second line').toBeGreaterThan(0);
    const { scrollTop } = await scrollerOf(page);
    expect(scrollTop, 'The first match, shown whole').toBe(0);
  });

  it('moves no row as the search opens on a second line, and covers none when the line folds later (#545)', async () => {
    const { scia } = await completedRows(run, 12);
    const { page } = scia;
    await windowOf(scia, 640, 720);
    await enlarged(scia, 1.2);
    await chooseKind(page, 'Other');
    const topOf = async () => {
      await drawn(page);
      return (await centreOf(page, 3)).top;
    };
    const atRest = await topOf();

    await page.keyboard.press('Control+F');
    const search = page.getByRole('searchbox', { name: 'Search downloads' });
    await search.waitFor();
    // To a pixel: the page enlarged has places between two.
    expect(await topOf(), 'The search open').toBeCloseTo(atRest, 0);
    expect(await searchUnderFilters(page), 'A second line').toBeGreaterThan(0);

    // Folded by something else than the search, which was typed in on a line of one.
    await enlarged(scia, 1);
    await search.fill('file');
    await drawn(page);
    expect(await searchUnderFilters(page), 'One line').toBeLessThan(0);
    await enlarged(scia, 1.2);
    await drawn(page);
    expect(await searchUnderFilters(page), 'A second line again').toBeGreaterThan(0);
    const { scrollTop } = await scrollerOf(page);
    expect(scrollTop, 'The first match, shown whole').toBe(0);
  });

  it('wraps the bar holding every action at 640 × 720 with the account’s panel open, cutting and overlapping nothing', async () => {
    const profile = await run.profile();
    const host = run.keep(await startRangeServer({ body: randomBytes(256 * KIB) }));
    const gone = run.keep(await startRangeServer({ body: Buffer.alloc(0), status: 404 }));
    const running = await slowHost(run, 'running.bin');
    const resting = await slowHost(run, 'resting.bin');
    const service = run.keep(
      await startAllDebridServer({
        accounts: { [KEY]: { username: 'ada', premiumUntil: 4_102_444_800 } },
      }),
    );
    const scia = await run.launch(profile, { args: [`--alldebrid-api=${service.api}`] });
    const { app, page } = scia;
    // The system's clipboard answered in main, as clipboard.e2e does: a link to a file copied while
    // the switch is on is a ready row (a `.bin` is no file kind the engine knows, and is left out).
    await app.evaluate(({ clipboard }) => {
      const copied = globalThis as { sciaCopied?: string };
      clipboard.readText = () => Promise.resolve(copied.sciaCopied ?? '');
      clipboard.has = (format) =>
        Promise.resolve(format === 'text/plain' && (copied.sciaCopied ?? '') !== '');
    });
    await page.getByRole('button', { name: 'Settings' }).click();
    await page.getByRole('button', { name: 'Use an API key' }).click();
    await page.getByLabel('AllDebrid API key').fill(KEY);
    await page.getByRole('button', { name: 'Connect', exact: true }).click();
    await page.getByRole('button', { name: 'Disconnect' }).waitFor();
    await page.getByRole('button', { name: 'Close' }).click();
    await page.getByRole('button', { name: 'Settings' }).click();
    const watch = page.getByRole('switch', { name: 'Take links from the clipboard' });
    await watch.click();
    await until(() => watch.isChecked());
    await page.getByRole('button', { name: 'Close' }).click();
    await until(async () => (await profile.log()).includes('clipboard_watch_on'));
    await app.evaluate(
      (_electron, copied) => {
        (globalThis as { sciaCopied?: string }).sciaCopied = copied;
      },
      host.url.replace(/sample\.bin$/, 'ready.zip'),
    );
    await rowOf(page, 'ready.zip').getByText('Ready', { exact: true }).waitFor();
    await failed(page, gone.url.replace(/sample\.bin$/, 'gone.zip'), 'gone.zip');
    await paste(page, resting.url);
    await arrived(page, 'resting.bin');
    await paused(page, 'resting.bin');
    await paste(page, running.url);
    await arrived(page, 'running.bin');
    await windowOf(scia, 640, 720);
    await page.getByRole('button', { name: 'AllDebrid magnets' }).press('Enter');
    await page.getByRole('complementary', { name: 'AllDebrid magnets' }).waitFor();

    await pressName(page, 'running.bin');
    await page.keyboard.press('Control+A');
    await until(async () => (await labelsOf(page)).length === 6).catch(() => undefined);
    const labels = await labelsOf(page);
    const laid = await barOf(page).evaluate((bar) => {
      const boxesOf = (element: Element): Element[] =>
        [...element.children].flatMap((child) =>
          getComputedStyle(child).display === 'contents' ? boxesOf(child) : [child],
        );
      const round = (n: number) => Math.round(n * 10) / 10;
      const box = (element: Element) => {
        const { left, top, right, bottom } = element.getBoundingClientRect();
        return { left: round(left), top: round(top), right: round(right), bottom: round(bottom) };
      };
      return {
        bar: box(bar),
        children: boxesOf(bar).map(box),
        scrollWidth: bar.scrollWidth,
        clientWidth: bar.clientWidth,
        page: document.documentElement.scrollWidth,
      };
    });
    const printed = JSON.stringify(laid);
    const inside = laid.children.every(
      (child) =>
        child.left >= laid.bar.left - 0.5 &&
        child.right <= laid.bar.right + 0.5 &&
        child.top >= laid.bar.top - 0.5 &&
        child.bottom <= laid.bar.bottom + 0.5,
    );
    const overlapping = laid.children.flatMap((one, n) =>
      laid.children
        .slice(n + 1)
        .filter(
          (other) =>
            Math.min(one.right, other.right) - Math.max(one.left, other.left) > 0.5 &&
            Math.min(one.bottom, other.bottom) - Math.max(one.top, other.top) > 0.5,
        )
        .map((other) => [one, other]),
    );

    expect(labels).toEqual([
      'Start 1 of 4',
      'Pause 1 of 4',
      'Resume 1 of 4',
      'Retry 1 of 4',
      'Remove',
      'Select none',
    ]);
    expect(laid.children, printed).toHaveLength(7);
    expect(inside, `Every child inside the bar: ${printed}`).toBe(true);
    expect(overlapping, `No two children overlap: ${printed}`).toEqual([]);
    expect(laid.scrollWidth, `Nothing cut: ${printed}`).toBeLessThanOrEqual(laid.clientWidth);
    expect(laid.page, `The page as wide as the window: ${printed}`).toBe(640);

    // Pressed once the bar is measured, whose labels it changes: the ready row leaves "Ready".
    const readyNow = async () =>
      (await downloadsOf(page)).find((download) => download.fileName === 'ready.zip')?.status;
    await barOf(page).getByRole('button', { name: 'Start 1 of 4', exact: true }).click();
    await until(async () => (await statusOf(page).textContent()) === 'Started 1 download.').catch(
      async () => {
        throw new Error(
          `After the bar's Start, the region says: ${String(await statusOf(page).textContent())}`,
        );
      },
    );
    await until(async () => (await readyNow()) !== DownloadStatus.Ready).catch(async () => {
      throw new Error(`After the bar's Start, ready.zip is ${String(await readyNow())}`);
    });
  });

  // The captures of docs/design/ of the bar over a selection, and of its question (#411).
  describe('takes the captures', () => {
    // Nothing under the pointer, and nothing moving but bars filling, in the variant asked.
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

    it('of the bar over rows of several states and a file of an open group, and of its question', async () => {
      const profile = await run.profile();
      const { site, link } = await slowAlbum(run, 64 * MIB, 200);
      const report = run.keep(
        await startRangeServer({ body: randomBytes(6 * MIB), fileName: 'Annual report 2026.pdf' }),
      );
      const concert = await slowHost(run, 'Live concert.flac');
      const film = await slowHost(run, 'Big Buck Bunny 1080p.mkv');
      const scia = await run.launch(profile, { args: [`--bunkr=${site.url}`] });
      const { page } = scia;
      await viewportOf(page, 1040, 720);
      await completed(page, report.url, 'Annual report 2026.pdf');
      await paste(page, concert.url);
      await arrived(page, 'Live concert.flac');
      await paused(page, 'Live concert.flac');
      await paste(page, film.url);
      await arrived(page, 'Big Buck Bunny 1080p.mkv');
      await paste(page, link);
      const group = rowsOf(page)
        .filter({ has: page.getByRole('button', { name: 'Files', exact: true }) })
        .filter({ has: page.getByText(ALBUM, { exact: true }) });
      await group.getByRole('button', { name: 'Files', exact: true }).click();
      const files = page.getByRole('rowgroup', { name: `Files of ${ALBUM}` }).getByRole('row');
      await until(async () => (await files.count()) === FILES.length);

      await pressName(page, 'Big Buck Bunny 1080p.mkv');
      await pressName(page, 'Live concert.flac', ['Control']);
      await pressName(page, 'Annual report 2026.pdf', ['Control']);
      await pressName(page, FILES[0], ['Control']);
      await barOf(page).getByText('4 selected', { exact: true }).waitFor();
      expect(await labelsOf(page)).toEqual([
        'Pause 2 of 4',
        'Resume 1 of 4',
        'Move to trash 1 of 4',
        'Remove',
        'Select none',
      ]);
      expect(await group.getAttribute('aria-selected')).toBe('false');

      await settled(scia, 'dark');
      await page.screenshot({ path: await captureTo('selected-rows.png') });
      await settled(scia, 'light');
      await page.screenshot({ path: await captureTo('selected-rows-light.png') });

      await barOf(page).getByRole('button', { name: 'Remove', exact: true }).click();
      await barOf(page).getByRole('button', { name: 'Delete 3 unfinished', exact: true }).waitFor();
      for (const [variant, name] of [
        ['dark', 'selected-rows-remove.png'],
        ['light', 'selected-rows-remove-light.png'],
      ] as const) {
        await settled(scia, variant);
        await page.screenshot({ path: await captureTo(name) });
      }
    });
  });
});
