import { randomBytes } from 'node:crypto';
import { startAllDebridServer } from '@scia/server/testing/alldebrid-server.ts';
import { startRangeServer } from '@scia/server/testing/range-server.ts';
import { API_PREFIX } from '@scia/contracts';
import { DownloadStatus } from '@scia/core';
import type { Locator, Page } from 'playwright-core';
import { describe, expect, it } from 'vitest';
import { type KeptRow, keptRows } from './kept-rows.ts';
import {
  atRest,
  downloadsOf,
  offer,
  paste,
  rowOf,
  type Scia,
  until,
  useRun,
  windowOf,
} from './scia.ts';
import { captureTo, viewportOf } from './under-notices.ts';

const KIB = 1024;
// Made up, as every key and every hash of a spec.
const KEY = 'e2e-made-up-key-0123456789';
const PREMIUM_UNTIL = 4_102_444_800;
const HASH = '842783e3005495d5d1637f5364b59343c7844707';
const FOLDER = 'https://1fichier.com/dir/Holiday%20films';
const MEGA = 'https://mega.nz/file/AbCdEfGh';
// What fades at an edge of the row with more beyond it (scroll-in-sight.ts).
const FADE = 40;
const { Completed, Paused, Ready } = DownloadStatus;

// A host of each of the fifteen sites, of the service and of neither.
const HOSTS = [
  'www.reddit.com',
  'www.instagram.com',
  'www.linkedin.com',
  'www.tiktok.com',
  'www.facebook.com',
  'x.com',
  'youtu.be',
  'vimeo.com',
  'www.pornhub.com',
  'drive.google.com',
  'github.com',
  'mega.nz',
  'www.dropbox.com',
  'www.mediafire.com',
  'cdn.bunkr.cr',
  'alldebrid.com',
  'example.com',
] as const;

const rowsFrom = (host: string, count: number, status: NonNullable<KeptRow['status']>): KeptRow[] =>
  Array.from({ length: count }, (_, index) => {
    const fileName = `${host}-${status}-${String(index + 1)}.zip`;
    return { url: `https://${host}/${fileName}`, fileName, status };
  });

const siteRow = (page: Page) => page.getByRole('group', { name: 'Filter by site' });
const chipOf = (page: Page, name: string) =>
  siteRow(page).getByRole('button', { name: new RegExp(`^${name} ?\\d`) });
const chipsIn = (page: Page) =>
  siteRow(page)
    .getByRole('button')
    .evaluateAll((chips) => chips.map(({ textContent }) => textContent));
const pressedIn = (page: Page) =>
  siteRow(page)
    .getByRole('button')
    .evaluateAll((chips) =>
      chips
        .filter((chip) => chip.getAttribute('aria-pressed') === 'true')
        .map(({ textContent }) => textContent),
    );
const chipsAre = async (page: Page, wanted: string[]) => {
  await expect.poll(() => chipsIn(page)).toEqual(wanted);
};
const pressedAre = async (page: Page, wanted: string[]) => {
  await expect.poll(() => pressedIn(page)).toEqual(wanted);
};
const tab = (page: Page, name: string) =>
  page
    .getByRole('group', { name: 'Filter downloads' })
    .getByRole('button', { name: new RegExp(`^${name}`) });
const listOf = (page: Page) => page.getByRole('treegrid', { name: 'Downloads' });
const rowCount = async (page: Page, count: number) => {
  await expect.poll(() => listOf(page).getByRole('row').count()).toBe(count);
};
const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name });

// Rows taken off the list as another window of the engine would, the focus and the pointer left
// where they are.
async function takenOff(page: Page, ids: readonly string[]): Promise<void> {
  const taken = await page.evaluate(
    async ({ prefix, ids }) => {
      const { apiToken } = (window as unknown as { scia: { apiToken: string } }).scia;
      const response = await fetch(`${prefix}/downloads/remove`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${apiToken}` },
        body: JSON.stringify({ ids }),
      });
      return response.ok;
    },
    { prefix: API_PREFIX, ids },
  );
  if (!taken) throw new Error('The engine did not take them off.');
}

const idsOf = async (page: Page, host: string) =>
  (await downloadsOf(page)).filter(({ url }) => new URL(url).hostname === host).map(({ id }) => id);

// How the row lies in its area, and where a chip is in it, the first pixel of the area at 0.
const placeOf = (page: Page, name?: string) =>
  (name === undefined ? siteRow(page) : chipOf(page, name)).evaluate((thing) => {
    let area = thing.parentElement;
    while (area !== null && !['auto', 'scroll'].includes(getComputedStyle(area).overflowX)) {
      area = area.parentElement;
    }
    if (area === null) throw new Error('No area');
    const box = thing.getBoundingClientRect();
    const start = area.getBoundingClientRect().left;
    return {
      left: box.left - start,
      right: box.right - start,
      height: box.height,
      scroll: area.scrollLeft,
      width: area.clientWidth,
      most: area.scrollWidth - area.clientWidth,
    };
  });

// Clear of the fade at each edge that has more chips beyond it.
function clearOfTheFade(place: Awaited<ReturnType<typeof placeOf>>, name: string): void {
  const start = place.scroll > 0 ? FADE : 0;
  const end = place.scroll < place.most - 1 ? FADE : 0;
  expect(place.left, name).toBeGreaterThanOrEqual(start - 1);
  expect(place.right, name).toBeLessThanOrEqual(place.width - end + 1);
}

async function connect(page: Page): Promise<void> {
  await button(page, 'Settings').click();
  await button(page, 'Use an API key').click();
  await page.getByLabel('AllDebrid API key').fill(KEY);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await button(page, 'Disconnect').waitFor();
  await button(page, 'Close').click();
}

// The system draws no notification on a runner: the one Scia made is held and clicked in main.
async function holdNotices({ app }: Scia): Promise<void> {
  await app.evaluate(({ Notification }) => {
    Notification.isSupported = () => true;
    Notification.prototype.show = function (this: Electron.Notification) {
      Object.assign(globalThis, { shownNotice: this });
    };
  });
}

describe('the real app, its list narrowed to a site (#900)', () => {
  const run = useRun();

  it('has a chip for each site of the list, one on at a time, and none after a restart', async () => {
    const profile = await run.profile();
    await keptRows(profile, [
      ...rowsFrom('vimeo.com', 3, Paused),
      ...rowsFrom('example.com', 20, Completed),
      ...rowsFrom('www.reddit.com', 12, Completed),
      ...rowsFrom('www.reddit.com', 2, Paused),
    ]);
    const first = await run.launch(profile);
    const { page } = first;
    await viewportOf(page, 1040, 720);
    await rowCount(page, 37);
    await chipsAre(page, ['Reddit14', 'Vimeo3', 'Other20']);
    await pressedAre(page, []);

    // Left scrolled down, the list opens at its first row and comes back to where it was.
    const scrolled = () =>
      listOf(page).evaluate((list) => {
        let area = list.parentElement;
        while (area !== null && !['auto', 'scroll'].includes(getComputedStyle(area).overflowY)) {
          area = area.parentElement;
        }
        return area?.scrollTop ?? -1;
      });
    await listOf(page).hover();
    await page.mouse.wheel(0, 700);
    await expect.poll(scrolled).toBeGreaterThan(600);
    await atRest(page);
    const before = await scrolled();
    await chipOf(page, 'Reddit').click();
    await rowCount(page, 14);
    expect(await scrolled()).toBe(0);
    await chipOf(page, 'Reddit').click();
    await rowCount(page, 37);
    expect(Math.abs((await scrolled()) - before)).toBeLessThanOrEqual(1);

    await chipOf(page, 'Vimeo').click();
    await chipOf(page, 'Reddit').click();
    await pressedAre(page, ['Reddit14']);
    expect(await tab(page, 'In progress').textContent()).toBe('In progress2');
    expect(await tab(page, 'Completed').textContent()).toBe('Completed12');

    // The rows selected are those the chip leaves.
    await listOf(page).getByRole('row').first().focus();
    await page.keyboard.press('Control+a');
    await page.getByText('14 selected').waitFor();
    await chipOf(page, 'Reddit').click();
    await page.getByText('14 selected').waitFor();
    await listOf(page).getByRole('row').first().focus();
    await page.keyboard.press('Control+a');
    await page.getByText('37 selected').waitFor();
    await chipOf(page, 'Vimeo').click();
    await page.getByText('3 selected', { exact: true }).waitFor();

    await first.close();
    const again = await run.launch(profile);
    await chipsAre(again.page, ['Reddit14', 'Vimeo3', 'Other20']);
    await pressedAre(again.page, []);
  }, 120_000);

  it('leaves with one site left, and the list moves up into its place', async () => {
    const profile = await run.profile();
    await keptRows(profile, [
      ...rowsFrom('github.com', 1, Completed),
      ...rowsFrom('www.dropbox.com', 1, Completed),
    ]);
    const { page } = await run.launch(profile);
    await viewportOf(page, 1040, 720);
    await rowCount(page, 2);
    const top = async () => (await listOf(page).boundingBox())?.y ?? 0;
    const height = (await siteRow(page).boundingBox())?.height ?? 0;
    const before = await top();

    await chipOf(page, 'GitHub').click();
    await page.keyboard.press('Control+f');
    await page.keyboard.type('dropbox');
    // Nothing of GitHub matches: its chip turns itself off, and what matches is shown.
    await rowCount(page, 1);
    await siteRow(page).waitFor({ state: 'detached' });
    expect(before - (await top())).toBeGreaterThanOrEqual(height);
    await page.getByRole('searchbox', { name: 'Search downloads' }).fill('');
    await rowCount(page, 2);
    await pressedAre(page, []);
  });

  it('is pressed under a search that folds after it, by Enter once, and plays no row again', async () => {
    const profile = await run.profile();
    await keptRows(profile, [
      ...rowsFrom('vimeo.com', 3, Paused),
      ...rowsFrom('www.reddit.com', 3, Completed),
    ]);
    const { page } = await run.launch(profile);
    await viewportOf(page, 640, 480);
    await rowCount(page, 6);
    // The rows play their arrival as the page opens: from here on none is new.
    await atRest(page);
    await page.evaluate(() => {
      const played: string[] = [];
      (window as unknown as { played: string[] }).played = played;
      document.addEventListener('animationstart', ({ animationName }) => {
        if (animationName.includes('arrive')) played.push(animationName);
      });
    });
    await chipOf(page, 'Reddit').click();
    await rowCount(page, 3);
    await chipOf(page, 'Reddit').click();
    await rowCount(page, 6);
    await atRest(page);
    expect(await page.evaluate(() => (window as unknown as { played: string[] }).played)).toEqual(
      [],
    );

    await page.keyboard.press('Control+f');
    await page.getByRole('searchbox', { name: 'Search downloads' }).waitFor();
    // The line on two lines while the search is open, as larger counts have it in this window.
    await page.evaluate(() => {
      const wrapped = new CSSStyleSheet();
      wrapped.replaceSync('.filters-line:has(.search-room) > .at-end { min-width: 100%; }');
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, wrapped];
    });
    const line = page.locator('.filters-line');
    await expect.poll(async () => (await line.boundingBox())?.height ?? 0).toBeGreaterThan(40);
    const chip = await chipOf(page, 'Vimeo').boundingBox();
    if (chip === null) throw new Error('Not drawn');
    await page.mouse.move(chip.x + chip.width / 2, chip.y + chip.height / 2);
    await page.mouse.down();
    await atRest(page);
    await page.mouse.up();
    await pressedAre(page, ['Vimeo3']);
    await listOf(page).getByRole('row').first().focus();
    await page.getByRole('searchbox').waitFor({ state: 'detached' });

    await chipOf(page, 'Reddit').focus();
    // Down again with no up between: the repeats of a key held.
    for (let press = 0; press < 4; press += 1) await page.keyboard.down('Enter');
    await page.keyboard.up('Enter');
    await pressedAre(page, ['Reddit3']);
  });

  it('stays where it was scrolled as the last other site leaves, with the same rows', async () => {
    const profile = await run.profile();
    await keptRows(profile, [
      ...rowsFrom('vimeo.com', 1, Paused),
      ...rowsFrom('www.reddit.com', 20, Paused),
    ]);
    const { page } = await run.launch(profile);
    await viewportOf(page, 1040, 720);
    await chipOf(page, 'Reddit').click();
    await rowCount(page, 20);
    const scrolled = () =>
      listOf(page).evaluate((list) => {
        let area = list.parentElement;
        while (area !== null && !['auto', 'scroll'].includes(getComputedStyle(area).overflowY)) {
          area = area.parentElement;
        }
        return area?.scrollTop ?? -1;
      });
    await listOf(page).hover();
    await page.mouse.wheel(0, 400);
    await expect.poll(scrolled).toBeGreaterThan(300);
    await atRest(page);
    const before = await scrolled();
    await takenOff(page, await idsOf(page, 'vimeo.com'));
    await siteRow(page).waitFor({ state: 'detached' });
    await rowCount(page, 20);
    expect(Math.abs((await scrolled()) - before)).toBeLessThanOrEqual(1);
  });

  it('has magnets and folders not chosen from yet under AllDebrid, a link of MEGA under MEGA', async () => {
    const body = randomBytes(4 * KIB);
    const host = run.keep(await startRangeServer({ body }));
    const service = run.keep(
      await startAllDebridServer({
        accounts: { [KEY]: { username: 'ada', premiumUntil: PREMIUM_UNTIL } },
        hosts: { mega: ['mega.nz'], onefichier: ['1fichier.com'], alldebrid: ['alldebrid.com'] },
        redirects: { [FOLDER]: ['https://alldebrid.com/f/1', 'https://alldebrid.com/f/2'] },
        links: {
          [MEGA]: { direct: host.url, filename: 'Notes.zip', size: body.length },
          'https://alldebrid.com/f/1': { direct: host.url, filename: 'Day 1.mkv', size: KIB },
          'https://alldebrid.com/f/2': { direct: host.url, filename: 'Day 2.mkv', size: KIB },
        },
        magnets: {
          [HASH]: {
            name: 'Concert',
            size: KIB,
            fetchingPolls: 100_000,
            files: [{ n: 'film.mkv', s: KIB, l: 'https://alldebrid.com/f/film' }],
          },
        },
      }),
    );
    const { page } = await run.launch(await run.profile(), {
      args: [`--alldebrid-api=${service.api}`],
    });
    await connect(page);

    await paste(page, MEGA);
    await until(async () => (await downloadsOf(page))[0]?.status === Completed);
    await paste(page, `magnet:?xt=urn:btih:${HASH}&dn=Concert`);
    await page.getByRole('progressbar', { name: 'Fetched by AllDebrid' }).waitFor();
    await paste(page, FOLDER);
    await page.getByRole('group', { name: 'Files of Holiday films' }).waitFor();
    await chipsAre(page, ['AllDebrid2', 'MEGA1']);

    await chipOf(page, 'MEGA').click();
    await rowCount(page, 1);
    await rowOf(page, 'Notes.zip').waitFor();
    await chipOf(page, 'AllDebrid').click();
    await rowCount(page, 2);
    expect(await rowOf(page, 'Notes.zip').count()).toBe(0);
  }, 120_000);

  it('keeps every chip on one line that scrolls, the one on or in focus in sight', async () => {
    const profile = await run.profile();
    // From nineteen rows down to three.
    await keptRows(
      profile,
      HOSTS.flatMap((host, index) => [
        ...rowsFrom(host, 18 - index, Completed),
        ...rowsFrom(host, 1, Paused),
      ]),
    );
    const scia = await run.launch(profile);
    const { page } = scia;
    await windowOf(scia, 640, 480);
    await expect.poll(async () => (await chipsIn(page)).length).toBe(HOSTS.length);
    const line = await placeOf(page);
    const one = await placeOf(page, 'Reddit');
    expect(line.height).toBe(one.height);
    expect(line.most).toBeGreaterThan(500);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(640);

    // A mouse alone reaches the rest: the thin bar under the row, dragged.
    const area = await siteRow(page).evaluate((group) => {
      const root = group.closest('.site-chips');
      const box = root?.getBoundingClientRect();
      if (box === undefined) throw new Error('No row');
      return { left: box.left, bottom: box.bottom };
    });
    await page.mouse.move(area.left + 40, area.bottom - 3);
    await page.mouse.down();
    await page.mouse.move(area.left + 140, area.bottom - 3, { steps: 5 });
    await page.mouse.up();
    await expect.poll(async () => (await placeOf(page)).scroll).toBeGreaterThan(100);

    // By the arrows, one Tab stop: each chip clear of the fade.
    await chipOf(page, 'Reddit').focus();
    for (const chip of (await chipsIn(page)).slice(1)) {
      await page.keyboard.press('ArrowRight');
      const name = chip.replace(/\d+$/, '');
      await expect
        .poll(() => chipOf(page, name).evaluate((it) => it === document.activeElement))
        .toBe(true);
      clearOfTheFade(await placeOf(page, name), name);
    }

    // The first chip, on, is among the last once most of its rows left, and still in sight, with the
    // focus it had.
    await chipOf(page, 'Reddit').focus();
    await page.keyboard.press('Space');
    await pressedAre(page, ['Reddit19']);
    const reddit = await idsOf(page, 'www.reddit.com');
    await takenOff(page, reddit.slice(1));
    await pressedAre(page, ['Reddit1']);
    expect((await chipsIn(page)).at(-2)).toBe('Reddit1');
    clearOfTheFade(await placeOf(page, 'Reddit'), 'Reddit');
    expect(await chipOf(page, 'Reddit').evaluate((it) => it === document.activeElement)).toBe(true);

    // Scrolled by hand, the row stays there while the order does.
    await siteRow(page).hover();
    await page.mouse.wheel(-5000, 0);
    await expect.poll(async () => (await placeOf(page)).scroll).toBe(0);
    await takenOff(page, (await idsOf(page, 'example.com')).slice(0, 1));
    await expect.poll(async () => (await chipsIn(page)).at(-1)).toBe('Other2');
    await atRest(page);
    expect((await placeOf(page)).scroll).toBe(0);
  }, 120_000);

  it('keeps the filters on one line with the longest name of a site', async () => {
    const profile = await run.profile();
    await keptRows(profile, [
      ...rowsFrom('vimeo.com', 1, Completed),
      ...rowsFrom('drive.google.com', 1, Completed),
      ...rowsFrom('drive.google.com', 1, Ready),
      ...rowsFrom('drive.google.com', 1, Paused),
    ]);
    const { page } = await run.launch(profile);
    // Counts of three digits, written in the page, as in ready-title.e2e.test.ts.
    const heightOf = () =>
      page.evaluate(() => {
        const line = document.querySelector('.filters-line');
        for (const words of line?.querySelectorAll('button span') ?? []) {
          if (words.childElementCount > 0) continue;
          if (words.closest('[aria-label="Filter downloads"]')) words.textContent = '888';
          if (words.textContent.startsWith('Clear 1 ')) {
            words.textContent = words.textContent.replace('1', '888');
          }
        }
        return line?.getBoundingClientRect().height;
      });
    for (const width of [1040, 640]) {
      await viewportOf(page, width, 720);
      await button(page, 'Start all').waitFor();
      expect(await heightOf(), `No site, ${String(width)}`).toBe(32);

      await chipOf(page, 'Google Drive').click();
      for (const word of ['Start', 'Clear', 'Resume']) {
        await button(page, `${word} Google Drive`).waitFor();
      }
      expect(await heightOf(), `Google Drive, ${String(width)}`).toBe(32);

      const clear = button(page, 'Clear Google Drive');
      const icon = await clear.boundingBox();
      if (icon === null) throw new Error('Not drawn');
      expect(icon.width, 'An icon at every width').toBeLessThan(48);
      const x = icon.x + icon.width / 2;
      await page.mouse.click(x, icon.y + icon.height / 2);
      const question = button(page, /^Clear \d+ completed from Google Drive$/);
      await question.waitFor();
      expect(await heightOf(), `Asking, ${String(width)}`).toBe(32);
      await atRest(page);
      const asked = await question.boundingBox();
      const room = await page.locator('.filters-line').boundingBox();
      if (asked === null || room === null) throw new Error('Not drawn');
      expect(asked.x).toBeGreaterThanOrEqual(room.x - 0.5);
      expect(asked.x + asked.width).toBeLessThanOrEqual(room.x + room.width + 0.5);
      expect(asked.x).toBeLessThan(x);
      expect(asked.x + asked.width).toBeGreaterThan(x);
      await page.keyboard.press('Escape');
      await clear.waitFor();
      await chipOf(page, 'Google Drive').click();
    }
  });

  it('says what "Clear" does beside its icon where there is room, and asks over the line', async () => {
    const profile = await run.profile();
    await keptRows(
      profile,
      ['drive.google.com', 'www.instagram.com'].flatMap((host) => [
        ...rowsFrom(host, 1, Completed),
        ...rowsFrom(host, 1, Paused),
      ]),
    );
    const { page } = await run.launch(profile);
    const boxOf = async (what: Locator) => {
      const box = await what.boundingBox();
      if (box === null) throw new Error('Not drawn');
      return box;
    };
    await viewportOf(page, 1040, 720);
    for (const [name, resumes] of [
      ['Instagram', 'its word'],
      ['Google Drive', 'its icon'],
    ] as const) {
      await chipOf(page, name).click();
      const clear = button(page, `Clear ${name}`);
      const resume = button(page, `Resume ${name}`);
      await clear.waitFor();
      expect((await boxOf(clear)).width, `Clear ${name}`).toBeGreaterThan(90);
      const atRestBox = await boxOf(resume);
      expect(atRestBox.width > 48 ? 'its word' : 'its icon', name).toBe(resumes);
      const line = await boxOf(page.locator('.filters-line'));
      expect(line.height, name).toBe(32);

      await clear.click();
      const question = button(page, `Clear 1 completed from ${name}`);
      await question.waitFor();
      await atRest(page);
      expect((await boxOf(page.locator('.filters-line'))).height, `Asking, ${name}`).toBe(32);
      expect(await boxOf(resume), 'Nothing beside it moves').toEqual(atRestBox);
      const asked = await boxOf(question);
      expect(asked.x + asked.width).toBeLessThanOrEqual(line.x + line.width + 0.5);
      await page.keyboard.press('Escape');
      await clear.waitFor();
      await chipOf(page, name).click();
    }

    await viewportOf(page, 640, 720);
    await chipOf(page, 'Instagram').click();
    await expect
      .poll(async () => (await boxOf(button(page, 'Clear Instagram'))).width)
      .toBeLessThan(48);
  });

  it('shows the whole list for a link pasted and a notification clicked, not for a link offered', async () => {
    const profile = await run.profile();
    await keptRows(profile, [
      ...rowsFrom('vimeo.com', 1, Completed),
      ...rowsFrom('github.com', 1, Completed),
    ]);
    const host = run.keep(
      await startRangeServer({
        body: randomBytes(256 * KIB),
        fileName: 'film.mkv',
        holdAfterBytes: 64 * KIB,
      }),
    );
    const scia = await run.launch(profile);
    const { app, page } = scia;
    await holdNotices(scia);
    await chipOf(page, 'Vimeo').click();

    await offer(page, [host.url.replace(/[^/]+$/, 'offered.zip')]);
    await chipsAre(page, ['Vimeo1', 'GitHub1', 'Other1']);
    await pressedAre(page, ['Vimeo1']);

    await paste(page, host.url);
    await rowOf(page, 'film.mkv').waitFor();
    await pressedAre(page, []);

    await chipOf(page, 'Vimeo').click();
    await rowOf(page, 'film.mkv').waitFor({ state: 'detached' });
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0]?.minimize();
    });
    host.release();
    await until(async () => (await profile.log()).includes('ended_notice_asked'), 60_000);
    await app.evaluate(() => {
      (globalThis as unknown as { shownNotice: Electron.Notification }).shownNotice.emit('click');
    });
    await rowOf(page, 'film.mkv').waitFor();
    await pressedAre(page, []);
  }, 120_000);

  it('pauses nothing for a press on its way as a chip turns itself off, and all a moment later', async () => {
    const held = (fileName: string) =>
      startRangeServer({ body: randomBytes(1024 * KIB), fileName, holdAfterBytes: 256 * KIB });
    const ofMega = run.keep(await held('Notes.zip'));
    const other = run.keep(await held('film.mkv'));
    const service = run.keep(
      await startAllDebridServer({
        accounts: { [KEY]: { username: 'ada', premiumUntil: PREMIUM_UNTIL } },
        hosts: { mega: ['mega.nz'] },
        links: { [MEGA]: { direct: ofMega.url, filename: 'Notes.zip', size: 1024 * KIB } },
      }),
    );
    const { page } = await run.launch(await run.profile(), {
      args: [`--alldebrid-api=${service.api}`],
    });
    await connect(page);
    await paste(page, MEGA, other.url);
    await until(async () => {
      const downloads = await downloadsOf(page);
      return (
        downloads.length === 2 && downloads.every(({ downloadedBytes }) => downloadedBytes > 0)
      );
    });
    await tab(page, 'In progress').click();
    await chipOf(page, 'MEGA').click();
    await button(page, 'Pause MEGA').waitFor();

    // Pressed in the page, as the button's new word is drawn: a runner is slower than the moment.
    await page.evaluate(() => {
      const presses = { count: 0 };
      (window as unknown as { presses: typeof presses }).presses = presses;
      const seen = new MutationObserver(() => {
        const all = document.querySelector<HTMLElement>('.filters-line [data-tip="Pause all"]');
        if (all === null) return;
        seen.disconnect();
        all.click();
        presses.count += 1;
      });
      seen.observe(document.body, { attributes: true, childList: true, subtree: true });
    });
    ofMega.release();
    await until(() =>
      page.evaluate(
        () => (window as unknown as { presses: { count: number } }).presses.count === 1,
      ),
    );
    await siteRow(page).waitFor({ state: 'detached' });
    const runs = async () =>
      (await downloadsOf(page)).find(({ url }) => url === other.url)?.status ?? null;
    expect(await runs()).toBe(DownloadStatus.Downloading);

    // The moment over, however slow the runner: the presses go on until one pauses.
    await expect
      .poll(async () => {
        const all = button(page, 'Pause all');
        if ((await all.count()) > 0) await all.click();
        return runs();
      })
      .toBe(Paused);
    other.release();
  }, 120_000);

  // docs/design/sites.png and its light variant, taken from the real app by CI: the chips under the
  // filters, one of them on.
  it('takes the captures of the chips, one on', async () => {
    const profile = await run.profile();
    await keptRows(profile, [
      ...rowsFrom('example.com', 1, Completed),
      ...rowsFrom('github.com', 2, Completed),
      ...rowsFrom('cdn.bunkr.cr', 2, Paused),
      ...rowsFrom('drive.google.com', 3, Completed),
      ...rowsFrom('vimeo.com', 3, Paused),
      ...rowsFrom('www.instagram.com', 4, Completed),
      { url: 'https://www.reddit.com/a', fileName: 'Lisbon at dawn.mp4', status: Paused },
      { url: 'https://www.reddit.com/b', fileName: 'Tram 28.jpg', status: Completed },
      { url: 'https://www.reddit.com/c', fileName: 'River walk.jpg', status: Completed },
      { url: 'https://www.reddit.com/d', fileName: 'Fado night.mp4', status: Completed },
      { url: 'https://www.reddit.com/e', fileName: 'Old town.jpg', status: Completed },
    ]);
    const { app, page } = await run.launch(profile);
    await viewportOf(page, 1040, 720);
    await chipOf(page, 'Reddit').click();
    await rowCount(page, 5);
    for (const [variant, name] of [
      ['dark', 'sites.png'],
      ['light', 'sites-light.png'],
    ] as const) {
      await app.evaluate(({ nativeTheme }, source) => {
        nativeTheme.themeSource = source;
      }, variant);
      await page.mouse.move(1, 1);
      await until(() =>
        page.evaluate((wanted) => matchMedia(`(prefers-color-scheme: ${wanted})`).matches, variant),
      );
      await atRest(page);
      await page.screenshot({ path: await captureTo(name) });
    }
  });
});
