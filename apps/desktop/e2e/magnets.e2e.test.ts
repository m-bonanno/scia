import { randomBytes } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { startAllDebridServer } from '@scia/server/testing/alldebrid-server.ts';
import { startRangeServer } from '@scia/server/testing/range-server.ts';
import { hashOfTorrent, torrentOf } from '@scia/server/testing/torrent.ts';
import { API_PREFIX, ApiErrorCode } from '@scia/contracts';
import type { Locator, Page } from 'playwright-core';
import { describe, expect, it } from 'vitest';
import {
  allCompleted,
  downloadsOf,
  drawnCompleted,
  enlarged,
  paste,
  rowOf,
  type Scia,
  until,
  useRun,
  windowOf,
} from './scia.ts';
import {
  bottomOf,
  captureTo,
  noticesIn,
  placeUnderNotices,
  roomAround,
  scrollsAround,
  scrollToEnd,
  topOfNotices,
  viewportOf,
} from './under-notices.ts';

const KIB = 1024;
const MIB = 1024 * KIB;
// Made up, as every key and every hash of a spec.
const KEY = 'e2e-made-up-key-0123456789';
const PREMIUM_UNTIL = 4_102_444_800;
const HASH = '842783e3005495d5d1637f5364b59343c7844707';

// Files of the disk let go over a control, as the system's own drag gives them to the browser;
// with the address an image dragged from a page of the web has too.
async function dropOnto(target: Locator, files: string[], address?: string): Promise<void> {
  // The protocol drops on whatever is there, a sheet still closing over the target too (#636): a
  // press on trial waits, as any press does, until the target is what it would meet.
  await target.click({ trial: true });
  const box = await target.boundingBox();
  if (box === null) throw new Error('Nothing is drawn to drop onto.');
  const protocol = await target.page().context().newCDPSession(target.page());
  const data = {
    files,
    // An address is dragged as a link, and as the text a field takes.
    items:
      address === undefined
        ? []
        : ['text/uri-list', 'text/plain'].map((mimeType) => ({ mimeType, data: address })),
    dragOperationsMask: 1,
  };
  const at = { x: box.x + box.width / 2, y: box.y + box.height / 2, data };
  for (const type of ['dragEnter', 'dragOver', 'drop'] as const) {
    await protocol.send('Input.dispatchDragEvent', { type, ...at });
  }
  await protocol.detach();
}

describe('the real app, with a magnet', () => {
  const run = useRun();

  it('sends a pasted magnet to a connected AllDebrid, and downloads its files in its folder and theirs', async () => {
    const profile = await run.profile();
    const film = randomBytes(512 * KIB);
    const notes = randomBytes(3 * KIB);
    const filmHost = run.keep(await startRangeServer({ body: film }));
    const notesHost = run.keep(await startRangeServer({ body: notes }));
    const service = run.keep(
      await startAllDebridServer({
        accounts: { [KEY]: { username: 'ada', premiumUntil: PREMIUM_UNTIL } },
        hosts: { alldebrid: ['alldebrid.com'] },
        links: {
          'https://alldebrid.com/f/film': { direct: filmHost.url, filename: 'film.mkv' },
          'https://alldebrid.com/f/notes': { direct: notesHost.url, filename: 'notes.nfo' },
        },
        magnets: {
          [HASH]: {
            name: 'Holiday films',
            size: film.length + notes.length,
            fetchingPolls: 1,
            files: [
              { n: 'film.mkv', s: film.length, l: 'https://alldebrid.com/f/film' },
              {
                n: 'Extras',
                e: [{ n: 'notes.nfo', s: notes.length, l: 'https://alldebrid.com/f/notes' }],
              },
            ],
          },
        },
      }),
    );
    const scia = await run.launch(profile, { args: [`--alldebrid-api=${service.api}`] });
    const { page } = scia;
    const field = page.getByRole('textbox', { name: 'Links to download' });
    // The field names magnets only while a service is connected (#150).
    expect(await field.getAttribute('placeholder')).toBe('Paste one or more links');
    await page.getByRole('button', { name: 'Settings' }).click();
    await page.getByRole('button', { name: 'Use an API key' }).click();
    await page.getByLabel('AllDebrid API key').fill(KEY);
    await page.getByRole('button', { name: 'Connect', exact: true }).click();
    await page.getByRole('button', { name: 'Disconnect' }).waitFor();
    await page.getByRole('button', { name: 'Close' }).click();
    await until(async () => (await field.getAttribute('placeholder')) === 'Paste links or magnets');

    await paste(page, `magnet:?xt=urn:btih:${HASH}&dn=Holiday%20films`);

    // The magnet's row while AllDebrid fetches it; then its files, as one row named after it
    // (#214), and no magnet.
    const fetched = page.getByRole('progressbar', { name: 'Fetched by AllDebrid' });
    await fetched.waitFor();
    await until(() => allCompleted(page), 60_000);
    await fetched.waitFor({ state: 'detached' });
    const group = page
      .getByRole('row')
      .filter({ has: page.getByRole('button', { name: 'Files', exact: true }) })
      .filter({ has: page.getByText('Holiday films', { exact: true }) });
    await until(async () => (await group.count()) === 1);
    const root = join(profile.downloads, 'Holiday films');
    expect(Buffer.compare(await readFile(join(root, 'film.mkv')), film)).toBe(0);
    expect(Buffer.compare(await readFile(join(root, 'Extras', 'notes.nfo')), notes)).toBe(0);
    // The magnet reached the service, and nowhere a person reads.
    expect(service.requests.some((request) => request.url === '/v4/magnet/upload')).toBe(true);
    expect(await profile.log()).not.toContain(HASH);
  });

  it('takes .torrent files dropped on the window and chosen on the page, and leaves the page for no other file (#597)', async () => {
    const profile = await run.profile();
    const film = randomBytes(256 * KIB);
    const host = run.keep(await startRangeServer({ body: film }));
    const torrents = ['Holiday films', 'Concert'].map((name) => ({ name, bytes: torrentOf(name) }));
    const linkOf = (name: string) => `https://alldebrid.com/f/${encodeURIComponent(name)}`;
    const service = run.keep(
      await startAllDebridServer({
        accounts: { [KEY]: { username: 'ada', premiumUntil: PREMIUM_UNTIL } },
        hosts: { alldebrid: ['alldebrid.com'] },
        links: Object.fromEntries(
          torrents.map(({ name }) => [linkOf(name), { direct: host.url, filename: `${name}.mkv` }]),
        ),
        magnets: Object.fromEntries(
          torrents.map(({ name, bytes }) => [
            hashOfTorrent(bytes) ?? '',
            {
              name,
              size: film.length,
              fetchingPolls: 1,
              files: [{ n: `${name}.mkv`, s: film.length, l: linkOf(name) }],
            },
          ]),
        ),
      }),
    );
    const scia = await run.launch(profile, { args: [`--alldebrid-api=${service.api}`] });
    const { page } = scia;
    await page.getByRole('button', { name: 'Settings' }).click();
    await page.getByRole('button', { name: 'Use an API key' }).click();
    await page.getByLabel('AllDebrid API key').fill(KEY);
    await page.getByRole('button', { name: 'Connect', exact: true }).click();
    await page.getByRole('button', { name: 'Disconnect' }).waitFor();
    await page.getByRole('button', { name: 'Close' }).click();
    const address = page.url();
    const [first, second] = torrents;

    const field = page.getByRole('textbox', { name: 'Links to download' });
    const [image, web, torrent] = ['photo.png', 'page.html', 'first.torrent'].map((name) =>
      join(profile.path, name),
    ) as [string, string, string];
    await writeFile(image, 'not an image');
    await writeFile(web, '<h1>Elsewhere</h1>');
    await writeFile(torrent, first?.bytes ?? '');

    // An image of a page of the web: its address goes in the field, as it does with any link.
    await dropOnto(field, [image], 'https://example.com/photo.png');
    await until(async () => (await field.inputValue()).includes('https://example.com/photo.png'));
    await field.fill('');
    await dropOnto(page.getByRole('banner'), [web, torrent]);
    await noticesIn(page).filter({ hasText: '1 of the 2 files is not a .torrent file.' }).waitFor();
    await until(() => allCompleted(page), 60_000);

    await page.getByRole('button', { name: 'AllDebrid', exact: true }).click();
    const account = page.getByRole('region', { name: 'AllDebrid' });
    const chooser = page.waitForEvent('filechooser');
    await account.getByRole('button', { name: 'Add .torrent files' }).click();
    await (
      await chooser
    ).setFiles({
      name: 'concert.torrent',
      mimeType: 'application/x-bittorrent',
      buffer: second?.bytes ?? Buffer.alloc(0),
    });
    await account.waitFor({ state: 'detached' });
    await until(async () => (await drawnCompleted(page)) === 2, 60_000);

    expect((await readdir(profile.downloads)).sort()).toEqual(['Concert.mkv', 'Holiday films.mkv']);
    expect(page.url()).toBe(address);
    // The service was given each file once, named by its hash; what it is called is in no log.
    const sent = service.requests.flatMap(({ files }) => files ?? []);
    expect(sent.map(({ name }) => name)).toEqual(
      torrents.map(({ bytes }) => `${hashOfTorrent(bytes) ?? ''}.torrent`),
    );
    const log = await profile.log();
    for (const { name, bytes } of torrents) {
      expect(log).not.toContain(name);
      expect(log).not.toContain(hashOfTorrent(bytes));
    }
  });

  it("lists the account's magnets on a page of their own, asks for them only while it is shown, and downloads one added elsewhere (#138, #592)", async () => {
    const profile = await run.profile();
    const film = randomBytes(256 * KIB);
    const filmHost = run.keep(await startRangeServer({ body: film }));
    const service = run.keep(
      await startAllDebridServer({
        accounts: { [KEY]: { username: 'ada', premiumUntil: PREMIUM_UNTIL } },
        hosts: { alldebrid: ['alldebrid.com'] },
        links: { 'https://alldebrid.com/f/film': { direct: filmHost.url, filename: 'film.mkv' } },
        magnets: {
          [HASH]: {
            name: 'Concert',
            size: film.length,
            files: [{ n: 'film.mkv', s: film.length, l: 'https://alldebrid.com/f/film' }],
          },
        },
        onTheAccount: [HASH],
      }),
    );
    const statusAsked = () =>
      service.requests.filter((request) => request.url === '/v4.1/magnet/status').length;
    const scia = await run.launch(profile, { args: [`--alldebrid-api=${service.api}`] });
    const { page } = scia;
    await page.getByRole('button', { name: 'Settings' }).click();
    await page.getByRole('button', { name: 'Use an API key' }).click();
    await page.getByLabel('AllDebrid API key').fill(KEY);
    await page.getByRole('button', { name: 'Connect', exact: true }).click();
    await page.getByRole('button', { name: 'Disconnect' }).waitFor();
    await page.getByRole('button', { name: 'Close' }).click();
    const toggle = page.getByRole('button', { name: 'AllDebrid', exact: true });
    // Offered once connected, the list shown: nothing of the account is asked.
    await toggle.waitFor();
    expect(statusAsked()).toBe(0);

    await toggle.click();
    const account = page.getByRole('region', { name: 'AllDebrid' });
    await account.getByRole('treegrid', { name: 'Ready magnets 1' }).getByText('Concert').waitFor();
    // Its status region says nothing now, and stays in the accessibility tree for what it says next.
    const status = account.getByRole('status');
    expect(await status.textContent()).toBe('');
    expect(await status.evaluate((region) => getComputedStyle(region).display)).not.toBe('none');
    await account.getByRole('button', { name: 'Download Concert' }).click();

    // The page stays, to take others; the magnet is in the list, and its numbers are there alone.
    const show = account.getByRole('button', { name: 'Show Concert' });
    await show.waitFor();
    expect(await account.getByRole('row').textContent()).toBe('ConcertIn Scia’s listShow');
    await until(() => allCompleted(page), 60_000);
    // A magnet of one file: straight into the download folder, with no folder of its own (#150).
    expect(await readdir(profile.downloads)).toEqual(['film.mkv']);
    expect(Buffer.compare(await readFile(join(profile.downloads, 'film.mkv')), film)).toBe(0);
    expect(service.requests.some((request) => request.url === '/v4/magnet/upload')).toBe(false);
    await show.press('Enter');
    await account.waitFor({ state: 'detached' });
    expect(await rowOf(page, 'film.mkv').evaluate((row) => row === document.activeElement)).toBe(
      true,
    );
    // Shown no more, and no magnet of Scia's waiting: the account is asked no more — on its page, it
    // was asked every five seconds.
    const asked = statusAsked();
    await expect(until(() => statusAsked() > asked, 7000)).rejects.toThrow();
  });

  it('deletes a magnet of the account at the second press and never at one, and starts a failed one again (#594)', async () => {
    const profile = await run.profile();
    const lost = '0'.repeat(40);
    const files = [{ n: 'film.mkv', s: KIB, l: 'https://alldebrid.com/f/film' }];
    const service = run.keep(
      await startAllDebridServer({
        accounts: { [KEY]: { username: 'ada', premiumUntil: PREMIUM_UNTIL } },
        magnets: {
          [HASH]: { name: 'Concert', size: KIB, files },
          [lost]: { name: 'Lost', size: KIB, files, fails: true },
        },
        onTheAccount: [HASH, lost],
      }),
    );
    const changed = () =>
      service.requests
        .map((request) => request.url)
        .filter((url) => url === '/v4/magnet/delete' || url === '/v4/magnet/restart');
    const scia = await run.launch(profile, { args: [`--alldebrid-api=${service.api}`] });
    const { page } = scia;
    await page.getByRole('button', { name: 'Settings' }).click();
    await page.getByRole('button', { name: 'Use an API key' }).click();
    await page.getByLabel('AllDebrid API key').fill(KEY);
    await page.getByRole('button', { name: 'Connect', exact: true }).click();
    await page.getByRole('button', { name: 'Disconnect' }).waitFor();
    await page.getByRole('button', { name: 'Close' }).click();
    await page.getByRole('button', { name: 'AllDebrid', exact: true }).click();
    const account = page.getByRole('region', { name: 'AllDebrid' });

    // The answer held, the button spins, and takes the second click of a double click: let through,
    // it would select the row under it (#638).
    let answer: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      answer = resolve;
    });
    await page.route('**/restart', async (route) => {
      await held;
      await route.continue();
    });
    const again = account.getByRole('button', { name: 'Start again Lost' });
    await again.click();
    await until(async () => (await again.getAttribute('aria-busy')) === 'true');
    await again.click({ force: true });
    expect(await account.getByRole('row', { selected: true }).count()).toBe(0);
    answer();
    await account
      .getByRole('treegrid', { name: 'Magnets being fetched 1' })
      .getByText('Lost')
      .waitFor();
    expect(changed()).toEqual(['/v4/magnet/restart']);

    // A double click asks, and does not answer; the focus gone elsewhere takes the question back.
    await account.getByRole('button', { name: 'Delete Concert' }).dblclick();
    const question = account.getByRole('button', { name: 'Delete from AllDebrid Concert' });
    await question.waitFor();
    await account.getByRole('button', { name: 'Download Concert' }).focus();
    await question.waitFor({ state: 'detached' });
    expect(changed()).toEqual(['/v4/magnet/restart']);

    // The question neither moves away from the pointer that asked it nor changes the row's height,
    // or the press that answers it would land elsewhere: a magnet with two buttons, and one alone.
    await windowOf(scia, 640, 420);
    for (const factor of [1, 1.5, 2]) {
      if (factor !== 1) await enlarged(scia, factor);
      for (const name of ['Concert', 'Lost']) {
        const row = account.getByRole('row').filter({ hasText: name });
        const heightOf = () => row.evaluate((each) => each.getBoundingClientRect().height);
        const asking = row.getByRole('button', { name: `Delete ${name}`, exact: true });
        await asking.scrollIntoViewIfNeeded();
        const before = await heightOf();
        await asking.evaluate((button: HTMLElement) => {
          const { left, top, width, height } = button.getBoundingClientRect();
          Object.assign(window, { pressedAt: [left + width / 2, top + height / 2] });
          button.focus();
        });
        await page.keyboard.press('Enter');
        const asked = row.getByRole('button', { name: `Delete from AllDebrid ${name}` });
        await asked.waitFor();
        const underPointer = await asked.evaluate((button) => {
          const [x = 0, y = 0] = (window as unknown as { pressedAt: number[] }).pressedAt;
          return button.contains(document.elementFromPoint(x, y));
        });

        expect(underPointer, `${name}, enlarged ${String(factor)} times`).toBe(true);
        expect(await heightOf(), `${name}, enlarged ${String(factor)} times`).toBe(before);
      }
    }

    await account.getByRole('button', { name: 'Delete Concert' }).focus();
    await page.keyboard.press('Enter');
    await question.waitFor();
    await page.keyboard.press('Enter');
    await account.getByText('Concert').waitFor({ state: 'detached' });

    expect(changed()).toEqual(['/v4/magnet/restart', '/v4/magnet/delete']);
    expect(await account.getByRole('row').count()).toBe(1);
  });

  it('downloads a link saved on the account, saves others without downloading them, and deletes one (#595)', async () => {
    const profile = await run.profile();
    const host = run.keep(await startRangeServer({ body: randomBytes(KIB) }));
    const [saved = '', other = '', refused = ''] = ['saved.zip', 'other.zip', 'refused.zip'].map(
      (name) => host.url.replace(/sample\.bin$/, name),
    );
    const service = run.keep(
      await startAllDebridServer({
        accounts: { [KEY]: { username: 'ada', premiumUntil: PREMIUM_UNTIL } },
        saved: [{ link: saved, filename: 'saved.zip', size: KIB, date: 1_700_000_000 }],
        unsavable: [refused],
      }),
    );
    const { page } = await run.launch(profile, { args: [`--alldebrid-api=${service.api}`] });
    await page.getByRole('button', { name: 'Settings' }).click();
    await page.getByRole('button', { name: 'Use an API key' }).click();
    await page.getByLabel('AllDebrid API key').fill(KEY);
    await page.getByRole('button', { name: 'Connect', exact: true }).click();
    await page.getByRole('button', { name: 'Disconnect' }).waitFor();
    await page.getByRole('button', { name: 'Close' }).click();
    await page.getByRole('button', { name: 'AllDebrid', exact: true }).click();
    const account = page.getByRole('region', { name: 'AllDebrid' });

    // Escape in the field closes it alone: the page is still there.
    await account.getByRole('button', { name: 'Save links' }).click();
    const field = page.getByRole('textbox', { name: 'Links to save on AllDebrid' });
    await field.press('Escape');
    await field.waitFor({ state: 'detached' });
    await page.keyboard.press('Enter');
    await field.fill(`${refused} ${other}`);
    await field.press('Enter');
    await page.getByText('AllDebrid did not save the link.').waitFor();
    expect(await field.inputValue()).toBe(refused);
    await field.press('Escape');
    await account.getByRole('treegrid', { name: 'Saved links 2' }).waitFor();

    await account.getByRole('button', { name: 'Download saved.zip' }).click();
    await account.getByRole('button', { name: 'Show saved.zip' }).click();
    await rowOf(page, 'saved.zip').getByRole('button', { name: 'Show in folder' }).waitFor();
    // Saved, and not downloaded: the list has the one asked for.
    expect(await drawnCompleted(page)).toBe(1);
    expect(host.asked.some(({ link }) => link === '/other.zip')).toBe(false);

    await page.getByRole('button', { name: 'AllDebrid', exact: true }).click();
    const row = account.getByRole('row').filter({ hasText: 'saved.zip' });
    await row.getByText('In Scia’s list').waitFor();
    await row.getByRole('button', { name: 'Delete saved.zip' }).click();
    await row.getByRole('button', { name: 'Delete from AllDebrid saved.zip' }).click();
    await account.getByRole('treegrid', { name: 'Saved links 1' }).waitFor();
    await row.waitFor({ state: 'detached' });
  });

  it('deletes several rows of the account at once, but for one in the list, and downloads the rest (#596)', async () => {
    const profile = await run.profile();
    // Made up, as every hash of a spec: more than the first the page draws, and one that failed.
    const hashes = Array.from({ length: 25 }, (_, n) => String(n).padStart(40, '0'));
    const host = run.keep(await startRangeServer({ body: randomBytes(KIB) }));
    const saved = host.url.replace(/sample\.bin$/, 'saved.zip');
    const service = run.keep(
      await startAllDebridServer({
        accounts: { [KEY]: { username: 'ada', premiumUntil: PREMIUM_UNTIL } },
        hosts: { alldebrid: ['alldebrid.com'] },
        magnets: Object.fromEntries(
          hashes.map((hash, n) => [
            hash,
            {
              name: `Album ${String(n + 1)}`,
              size: KIB,
              files: [
                { n: `track-${String(n + 1)}.flac`, s: KIB, l: `https://alldebrid.com/f/${hash}` },
              ],
              uploadDate: 1_700_000_000 - n,
              ...(n === 24 && { fails: true }),
            },
          ]),
        ),
        onTheAccount: hashes,
        links: Object.fromEntries(
          hashes.map((hash) => [
            `https://alldebrid.com/f/${hash}`,
            { direct: host.url, filename: 'track.flac' },
          ]),
        ),
        saved: [{ link: saved, filename: 'saved.zip', size: KIB, date: 1_700_000_000 }],
      }),
    );
    const scia = await run.launch(profile, { args: [`--alldebrid-api=${service.api}`] });
    const { page } = scia;
    await page.getByRole('button', { name: 'Settings' }).click();
    await page.getByRole('button', { name: 'Use an API key' }).click();
    await page.getByLabel('AllDebrid API key').fill(KEY);
    await page.getByRole('button', { name: 'Connect', exact: true }).click();
    await page.getByRole('button', { name: 'Disconnect' }).waitFor();
    await page.getByRole('button', { name: 'Close' }).click();
    await page.getByRole('button', { name: 'AllDebrid', exact: true }).click();
    const account = page.getByRole('region', { name: 'AllDebrid' });
    const bar = account.getByRole('toolbar', { name: 'Selected on AllDebrid' });
    const rowNamed = (name: string) =>
      account.getByRole('row').filter({ has: page.getByText(name, { exact: true }) });
    const topOf = (part: Locator) => part.evaluate((each) => each.getBoundingClientRect().top);

    // By the pointer, a row then another with Shift.
    await rowNamed('Album 1').getByText('Album 1', { exact: true }).click();
    await rowNamed('Album 3')
      .getByText('Album 3')
      .click({ modifiers: ['Shift'] });
    await bar.getByText('3 selected').waitFor();
    await bar.getByRole('button', { name: 'Download' }).click();
    await account.getByRole('button', { name: 'Show Album 2' }).waitFor();
    await page.keyboard.press('Escape');
    await bar.waitFor({ state: 'detached' });

    // By the keyboard, all of them, those the page draws at its button too. The bar takes a line
    // more than the heading did, and the rows stay where they were.
    await windowOf(scia, 640, 420);
    await enlarged(scia, 1.25);
    await account.getByRole('button', { name: 'Show all 24' }).click();
    const before = await topOf(rowNamed('Album 21'));
    await page.keyboard.press('Control+A');
    const count = bar.getByText('26 selected');
    await count.waitFor();
    expect(await topOf(bar.getByRole('button', { name: 'Select none' }))).toBeGreaterThan(
      (await topOf(count)) + 20,
    );
    expect(Math.abs((await topOf(rowNamed('Album 21'))) - before)).toBeLessThan(1);
    await page.keyboard.press('Delete');
    await bar.getByRole('button', { name: 'Delete 23, not the 3 in Scia’s list' }).waitFor();
    await page.keyboard.press('Enter');

    // One a request to AllDebrid, a tenth of a second apart, and nothing pressed meanwhile.
    await until(async () => (await account.getByRole('row').count()) === 3, 60_000);
    const deleted = service.requests.filter(({ url }) => url === '/v4/magnet/delete');
    expect(deleted).toHaveLength(22);
    expect(service.requests.filter(({ url }) => url === '/v4/user/links/delete')).toHaveLength(1);
    for (const name of ['Album 1', 'Album 2', 'Album 3']) await rowNamed(name).waitFor();
    await page.getByRole('button', { name: 'Back to downloads' }).click();
    await until(() => allCompleted(page), 60_000);
    expect(await drawnCompleted(page)).toBe(3);
  });

  it('takes the place of the list, also enlarged twice, and gives it back as it was', async () => {
    const profile = await run.profile();
    const host = run.keep(await startRangeServer({ body: randomBytes(KIB) }));
    const service = run.keep(
      await startAllDebridServer({
        accounts: { [KEY]: { username: 'ada', premiumUntil: PREMIUM_UNTIL } },
        magnets: { [HASH]: { name: 'Concert', size: KIB, files: [] } },
        onTheAccount: [HASH],
      }),
    );
    const scia = await run.launch(profile, { args: [`--alldebrid-api=${service.api}`] });
    const { page } = scia;
    await page.getByRole('button', { name: 'Settings' }).click();
    await page.getByRole('button', { name: 'Use an API key' }).click();
    await page.getByLabel('AllDebrid API key').fill(KEY);
    await page.getByRole('button', { name: 'Connect', exact: true }).click();
    await page.getByRole('button', { name: 'Disconnect' }).waitFor();
    await page.getByRole('button', { name: 'Close' }).click();
    const files = Array.from({ length: 12 }, (_, n) => `file-${String(n)}.zip`);
    await paste(page, ...files.map((name) => host.url.replace(/sample\.bin$/, name)));
    await until(async () => (await drawnCompleted(page)) === files.length, 60_000);
    const list = page.getByRole('treegrid', { name: 'Downloads' });
    const account = page.getByRole('region', { name: 'AllDebrid' });
    const row = rowOf(page, 'file-4.zip');
    const topOf = (part: Locator) => part.evaluate((each) => each.getBoundingClientRect().top);

    for (const factor of [1, 2]) {
      await (factor === 1 ? windowOf(scia, 640, 420) : enlarged(scia, factor));
      await row.focus();
      if ((await row.getAttribute('aria-selected')) !== 'true') await page.keyboard.press('Space');
      const before = await topOf(row);
      await page.getByRole('button', { name: 'AllDebrid', exact: true }).press('Enter');
      const download = account.getByRole('button', { name: 'Download Concert' });
      await download.waitFor();

      expect(await list.count(), 'Out of a screen reader’s reach').toBe(0);
      expect(await page.evaluate(() => document.activeElement?.tagName)).toBe('H1');
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(640 / factor);
      // The list under it, taller where the page is enlarged, leaves no room below: scrolled to its
      // end, the room of its rows ends with the window.
      const end = await account.evaluate((section) => {
        let area: Element = section;
        while (area.parentElement && getComputedStyle(area).overflowY !== 'scroll') {
          area = area.parentElement;
        }
        area.scrollTop = area.scrollHeight;
        const bottom = section.lastElementChild?.getBoundingClientRect().bottom ?? 0;
        area.scrollTop = 0;
        return Math.round(window.innerHeight - bottom);
      });
      expect(Math.abs(end)).toBeLessThan(2);
      // Tab goes through what is seen, never into the list under it.
      for (let press = 0; press < 8; press += 1) {
        await page.keyboard.press('Tab');
        expect(
          await page.evaluate(
            () => document.activeElement?.closest('.views > :first-child')?.tagName ?? null,
          ),
        ).toBeNull();
      }
      await download.focus();
      await page.keyboard.press('Escape');

      await list.waitFor();
      // Close to, not toBe, which tells the -0 of a page enlarged from 0.
      expect(await topOf(row)).toBeCloseTo(before);
      expect(await row.getAttribute('aria-selected')).toBe('true');
      expect(await page.evaluate(() => document.activeElement?.getAttribute('aria-label'))).toBe(
        'AllDebrid',
      );
    }
  });

  // WCAG 2.2, 2.4.11 (#143): the page scrolls beneath the notices as the list does.
  it('leaves room under the last magnet of the account, and keeps a focus clear of the notices', async () => {
    const profile = await run.profile();
    // Made up, as every hash of a spec: magnets enough for the page to scroll.
    const hashes = Array.from({ length: 16 }, (_, n) => String(n).padStart(40, '0'));
    const service = run.keep(
      await startAllDebridServer({
        accounts: { [KEY]: { username: 'ada', premiumUntil: PREMIUM_UNTIL } },
        magnets: Object.fromEntries(
          hashes.map((hash, n) => [
            hash,
            {
              name: `Album ${String(n + 1)}`,
              size: KIB,
              files: [{ n: 'track.flac', s: KIB, l: `https://alldebrid.com/f/${hash}` }],
            },
          ]),
        ),
        onTheAccount: hashes,
      }),
    );
    const scia = await run.launch(profile, { args: [`--alldebrid-api=${service.api}`] });
    const { page } = scia;
    await scia.app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0]?.setContentSize(800, 560);
    });
    await until(() => page.evaluate(() => window.innerHeight === 560));
    await page.getByRole('button', { name: 'Settings' }).click();
    await page.getByRole('button', { name: 'Use an API key' }).click();
    await page.getByLabel('AllDebrid API key').fill(KEY);
    await page.getByRole('button', { name: 'Connect', exact: true }).click();
    await page.getByRole('button', { name: 'Disconnect' }).waitFor();
    await page.getByRole('button', { name: 'Close' }).click();
    await page.getByRole('button', { name: 'AllDebrid', exact: true }).click();
    const account = page.getByRole('region', { name: 'AllDebrid' });
    const rows = account.getByRole('row');
    await until(async () => (await rows.count()) === hashes.length);
    const lastRow = rows.last();
    expect(await scrollsAround(lastRow)).toBe(true);
    // A notice: an add the engine refuses.
    await page.route(`**${API_PREFIX}/downloads`, async (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      return route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ error: { code: ApiErrorCode.InternalError, message: 'refused' } }),
      });
    });

    // The field's own button: the page's "Download <name>" buttons share its first word.
    await page
      .getByRole('textbox', { name: 'Links to download' })
      .fill('https://example.com/a.zip');
    await page.getByRole('main').getByRole('button', { name: 'Download', exact: true }).click();
    await noticesIn(page).first().waitFor();
    await until(async () => (await roomAround(lastRow)) > 0);
    const download = lastRow.getByRole('button', { name: /^Download / });

    expect(await placeUnderNotices(download)).toBeGreaterThan(await topOfNotices(page));
    await download.focus();
    expect(await bottomOf(download)).toBeLessThanOrEqual(await topOfNotices(page));
    await scrollToEnd(lastRow);
    expect(await bottomOf(lastRow)).toBeLessThanOrEqual(await topOfNotices(page));
  });

  // The captures of docs/design/ that show the field while AllDebrid is connected, taken again
  // from the real app by CI once the field named magnets (#150; the owner, on #143).
  describe('takes the captures', () => {
    async function connect(page: Page): Promise<void> {
      await page.getByRole('button', { name: 'Settings' }).click();
      await page.getByRole('button', { name: 'Use an API key' }).click();
      await page.getByLabel('AllDebrid API key').fill(KEY);
      await page.getByRole('button', { name: 'Connect', exact: true }).click();
      await page.getByRole('button', { name: 'Disconnect' }).waitFor();
      await page.getByRole('button', { name: 'Close' }).click();
      await until(
        async () =>
          (await page
            .getByRole('textbox', { name: 'Links to download' })
            .getAttribute('placeholder')) === 'Paste links or magnets',
      );
    }

    // Nothing under the pointer, and nothing moving but `moving` bars filling, in the variant asked.
    async function capture(
      scia: Scia,
      variant: 'dark' | 'light',
      name: string,
      moving = false,
    ): Promise<void> {
      const { app, page } = scia;
      await app.evaluate(({ nativeTheme }, source) => {
        nativeTheme.themeSource = source;
      }, variant);
      await page.mouse.move(1, 1);
      await until(() =>
        page.evaluate(
          ([wanted, bars]) =>
            matchMedia(`(prefers-color-scheme: ${wanted})`).matches &&
            document
              .getAnimations()
              .every(
                (animation) =>
                  bars &&
                  animation instanceof CSSTransition &&
                  animation.transitionProperty === 'width',
              ),
          [variant, moving] as const,
        ),
      );
      await page.screenshot({ path: await captureTo(name) });
    }

    it('of a magnet AllDebrid fetches, and of links that went through it', async () => {
      const profile = await run.profile();
      const bunny = run.keep(
        await startRangeServer({
          body: randomBytes(96 * MIB),
          fileName: 'Big Buck Bunny.mkv',
          chunkBytes: 32 * KIB,
          chunkDelayMs: 200,
        }),
      );
      const notes = run.keep(
        await startRangeServer({ body: randomBytes(3 * MIB), fileName: 'notes.pdf' }),
      );
      const direct = run.keep(
        await startRangeServer({ body: randomBytes(2 * MIB), fileName: 'direct.zip' }),
      );
      const service = run.keep(
        await startAllDebridServer({
          accounts: { [KEY]: { username: 'ada', premiumUntil: PREMIUM_UNTIL } },
          hosts: { alldebrid: ['alldebrid.com'] },
          links: {
            'https://alldebrid.com/f/bunny': { direct: bunny.url, filename: 'Big Buck Bunny.mkv' },
            'https://alldebrid.com/f/notes': { direct: notes.url, filename: 'notes.pdf' },
            'https://alldebrid.com/f/limit': { error: 'LINK_HOST_LIMIT_REACHED' },
            'https://alldebrid.com/f/gone': { error: 'LINK_DOWN' },
          },
          magnets: {
            [HASH]: { name: 'Holiday films', size: 24 * MIB, fetchingPolls: 1e6, files: [] },
          },
        }),
      );
      const scia = await run.launch(profile, { args: [`--alldebrid-api=${service.api}`] });
      const { page } = scia;
      await connect(page);

      await viewportOf(page, 1040, 520);
      await paste(page, `magnet:?xt=urn:btih:${HASH}&dn=Holiday%20films`);
      const magnet = page.getByRole('main').getByRole('row').filter({ hasText: 'Holiday films' });
      await magnet.getByText(/1\.0\sMB\/s/).waitFor();
      await capture(scia, 'dark', 'a-magnet.png');
      await capture(scia, 'light', 'a-magnet-light.png');
      await magnet.getByRole('button', { name: /^Remove/ }).click();
      await magnet.waitFor({ state: 'detached' });

      // Newest first: pasted from the bottom of the capture up.
      await viewportOf(page, 1040, 720);
      await paste(page, 'https://alldebrid.com/f/notes');
      await rowOf(page, 'notes.pdf').getByRole('button', { name: 'Show in folder' }).waitFor();
      await paste(page, 'https://alldebrid.com/f/gone');
      await rowOf(page, 'gone').getByText('says the file is no longer on its host').waitFor();
      await paste(page, 'https://alldebrid.com/f/limit');
      await rowOf(page, 'limit').getByText('has reached its limit for this host').waitFor();
      await paste(page, direct.url);
      await rowOf(page, 'direct.zip').getByRole('button', { name: 'Show in folder' }).waitFor();
      await paste(page, 'https://alldebrid.com/f/bunny');
      await until(async () =>
        (await downloadsOf(page)).some(
          (download) =>
            download.fileName === 'Big Buck Bunny.mkv' &&
            download.totalBytes !== null &&
            download.downloadedBytes >= download.totalBytes * 0.15,
        ),
      );
      await capture(scia, 'dark', 'via-a-service.png', true);
    });

    // settings.png and its light twin are settings.e2e's ("takes the captures of Settings"), taken
    // once AllDebrid is connected and Settings closed: they show the field as it is now too.

    it("of the account's page, its magnets in their three groups, one of them in the list", async () => {
      const profile = await run.profile();
      const [lecture, holiday, concert, course] = ['c', 'd', 'e', 'f'].map((digit) =>
        digit.repeat(40),
      );
      const film = run.keep(
        await startRangeServer({
          body: randomBytes(64 * MIB),
          fileName: 'course.mp4',
          chunkBytes: 32 * KIB,
          chunkDelayMs: 200,
        }),
      );
      const service = run.keep(
        await startAllDebridServer({
          accounts: { [KEY]: { username: 'ada', premiumUntil: PREMIUM_UNTIL } },
          hosts: {
            alldebrid: ['alldebrid.com'],
            onefile: ['onefile.example'],
            bighost: ['bighost.example'],
            megafile: ['megafile.example'],
          },
          quotas: {
            onefile: { quota: 3, quotaMax: 10, quotaType: 'nb_download' },
            bighost: { quota: 12_288, quotaMax: 20_480, quotaType: 'traffic' },
            megafile: { quota: 0, quotaMax: 5120, quotaType: 'traffic' },
          },
          links: { 'https://alldebrid.com/f/course': { direct: film.url, filename: 'course.mp4' } },
          magnets: {
            [lecture ?? '']: {
              name: 'Lecture notes',
              size: MIB,
              fails: true,
              files: [],
              uploadDate: 1_700_000_300,
            },
            [holiday ?? '']: {
              name: 'Holiday films',
              size: 24 * MIB,
              fetchingPolls: 1e6,
              files: [],
              uploadDate: 1_700_000_200,
            },
            [concert ?? '']: {
              name: 'Concert in the park',
              size: 8 * MIB,
              files: [{ n: 'concert.flac', s: 8 * MIB, l: 'https://alldebrid.com/f/concert' }],
              uploadDate: 1_700_000_100,
            },
            [course ?? '']: {
              name: 'Drawing course',
              size: 64 * MIB,
              files: [{ n: 'course.mp4', s: 64 * MIB, l: 'https://alldebrid.com/f/course' }],
              uploadDate: 1_700_000_000,
            },
          },
          onTheAccount: [lecture ?? '', holiday ?? '', concert ?? '', course ?? ''],
          saved: [
            {
              link: 'https://onefile.example/atlas',
              filename: 'atlas-of-the-coast.zip',
              size: 48 * MIB,
              date: 1_700_000_000,
            },
            {
              link: 'https://videos.example/watch?v=1',
              filename: '',
              size: 0,
              date: 1_699_000_000,
            },
          ],
        }),
      );
      const scia = await run.launch(profile, { args: [`--alldebrid-api=${service.api}`] });
      const { page } = scia;
      await connect(page);
      const account = page.getByRole('region', { name: 'AllDebrid' });
      // Nothing scrolls sideways: the page is as wide as the window.
      const widths = () =>
        page.evaluate(() => ({
          page: document.documentElement.scrollWidth,
          window: window.innerWidth,
          scrolled: document.scrollingElement?.scrollLeft ?? 0,
        }));

      await windowOf(scia, 1040, 720);
      await page.getByRole('button', { name: 'AllDebrid', exact: true }).press('Enter');
      await account.getByRole('button', { name: 'Download Drawing course' }).click();
      await account.getByRole('button', { name: 'Show Drawing course' }).waitFor();
      await account.getByRole('button', { name: 'Download Concert in the park' }).waitFor();
      await account.getByText(/1\.0\sMB\/s/).waitFor();
      await account.getByText('gave no files for it').waitFor();
      await account.getByText(/^Premium until /).waitFor();
      const limits = account.getByRole('list', { name: 'Left today' }).getByRole('listitem');
      expect(
        (await limits.allTextContents()).map((said) => said.replaceAll('\u00a0', ' ')),
      ).toEqual(['megafile used up', 'onefile 3 of 10 downloads', 'bighost 12.0 GB of 20.0 GB']);
      expect(await widths()).toEqual({ page: 1040, window: 1040, scrolled: 0 });
      // The presses above scrolled to the rows.
      const heading = account.getByRole('heading', { level: 1 });
      await heading.focus();
      await account.getByRole('list', { name: 'Left today' }).scrollIntoViewIfNeeded();
      await capture(scia, 'dark', 'the-alldebrid-page.png', true);
      await capture(scia, 'light', 'the-alldebrid-page-light.png', true);
      await account.getByRole('treegrid', { name: 'Saved links 2' }).scrollIntoViewIfNeeded();
      await capture(scia, 'dark', 'the-alldebrid-page-saved-links.png', true);
      await capture(scia, 'light', 'the-alldebrid-page-saved-links-light.png', true);
      await account.getByRole('row').first().focus();
      await page.keyboard.press('Control+A');
      await page.keyboard.press('Delete');
      const bar = account.getByRole('toolbar', { name: 'Selected on AllDebrid' });
      await bar.getByRole('button', { name: 'Delete 5, not the 1 in Scia’s list' }).waitFor();
      await account.getByRole('list', { name: 'Left today' }).scrollIntoViewIfNeeded();
      await capture(scia, 'dark', 'the-alldebrid-page-selected.png', true);
      await capture(scia, 'light', 'the-alldebrid-page-selected-light.png', true);
      await bar.getByRole('button', { name: 'Select none' }).click();
      await windowOf(scia, 640, 420);
      await account.getByRole('button', { name: 'Save links' }).click();
      await page.getByRole('textbox', { name: 'Links to save on AllDebrid' }).waitFor();
      await heading.scrollIntoViewIfNeeded();
      expect(await widths()).toEqual({ page: 640, window: 640, scrolled: 0 });
      await capture(scia, 'dark', 'the-alldebrid-page-narrow.png', true);
      await capture(scia, 'light', 'the-alldebrid-page-narrow-light.png', true);
    });

    it('of a failure that says more than a line holds', async () => {
      const profile = await run.profile();
      const after = run.keep(
        await startRangeServer({ body: randomBytes(3 * MIB), fileName: 'after.bin' }),
      );
      const service = run.keep(
        await startAllDebridServer({
          accounts: { [KEY]: { username: 'ada', premiumUntil: PREMIUM_UNTIL } },
          hosts: { alldebrid: ['alldebrid.com'] },
          links: {
            'https://alldebrid.com/f/after': { direct: after.url, filename: 'after.bin' },
            'https://alldebrid.com/f/dead': { error: 'AUTH_BLOCKED' },
          },
        }),
      );
      const scia = await run.launch(profile, { args: [`--alldebrid-api=${service.api}`] });
      const { page } = scia;
      await connect(page);
      await viewportOf(page, 1040, 720);

      await paste(page, 'https://alldebrid.com/f/after');
      await rowOf(page, 'after.bin').getByRole('button', { name: 'Show in folder' }).waitFor();
      await paste(page, 'https://alldebrid.com/f/dead');
      await rowOf(page, 'dead').getByText('is blocking the key from here').waitFor();
      await capture(scia, 'dark', 'a-failure-in-full.png');
    });
  });
});
