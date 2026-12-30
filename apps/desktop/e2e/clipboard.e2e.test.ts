import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DownloadStatus } from '@scia/core';
import { startAllDebridServer } from '@scia/server/testing/alldebrid-server.ts';
import { startRangeServer } from '@scia/server/testing/range-server.ts';
import type { ElectronApplication, Page } from 'playwright-core';
import { describe, expect, it } from 'vitest';
import { downloadsOf, type Profile, rowOf, until, useRun } from './scia.ts';

// Made up, as every key and every hash of a spec.
const KEY = 'e2e-made-up-key-0123456789';

interface Copied {
  // The text on the clipboard; '' for one that holds none — empty, a picture.
  sciaCopied?: string;
  // The system keeps the clipboard closed: Electron reads '' while its formats still say text.
  sciaClosed?: boolean;
  sciaReads?: number;
}

// The system's clipboard is the one thing answered for the person, in main, as the folder dialog
// is in settings.e2e: a process started under a job that limits the desktop — as a sandboxed shell
// is — cannot open it, and a spec must not take a person's clipboard either.
// Everything after Electron's read of the text and of the formats is the app's own.
const answerClipboard = (app: ElectronApplication) =>
  app.evaluate(({ clipboard }) => {
    const copied = globalThis as Copied;
    // Something was copied before Scia read the clipboard, as it nearly always is.
    copied.sciaCopied = 'copied before the switch was turned on';
    copied.sciaReads = 0;
    clipboard.readText = () => {
      copied.sciaReads = (copied.sciaReads ?? 0) + 1;
      return Promise.resolve(copied.sciaClosed === true ? '' : (copied.sciaCopied ?? ''));
    };
    clipboard.has = (format) =>
      Promise.resolve(format === 'text/plain' && (copied.sciaCopied ?? '') !== '');
  });

const copy = (app: ElectronApplication, text: string) =>
  app.evaluate((_electron, copied) => {
    (globalThis as Copied).sciaCopied = copied;
  }, text);

const closeClipboard = (app: ElectronApplication, closed: boolean) =>
  app.evaluate((_electron, yes) => {
    (globalThis as Copied).sciaClosed = yes;
  }, closed);

const readsOf = (app: ElectronApplication) =>
  app.evaluate(() => (globalThis as Copied).sciaReads ?? 0);

// Main says in its log when it starts and stops reading the clipboard: what is copied before it
// reads is what was there already, which it does not take.
// Said that many times or more: at least once, or it waits for nothing.
const logged = (profile: Profile, event: string, times: number) =>
  until(async () => (await profile.log()).split(event).length > times);

// The switch shows what the engine kept: it moves once the engine has answered.
async function turn(page: Page, on: boolean): Promise<void> {
  const watch = page.getByRole('switch', { name: 'Take links from the clipboard' });
  await watch.click();
  await until(async () => (await watch.isChecked()) === on);
}

describe('the real app, with links copied to the clipboard', () => {
  const run = useRun();

  it('takes the files copied while the switch is on, ready, and downloads them at "Start all"', async () => {
    const profile = await run.profile();
    const body = randomBytes(256 * 1024);
    const host = run.keep(await startRangeServer({ body }));
    const at = (name: string) => host.url.replace('sample.bin', name);
    const { app, page } = await run.launch(profile);
    await answerClipboard(app);

    await page.getByRole('button', { name: 'Settings' }).click();
    await turn(page, true);
    await page.getByRole('button', { name: 'Close' }).click();
    await logged(profile, 'clipboard_watch_on', 1);

    await copy(
      app,
      `Here: ${at('archive.zip')}, a page https://example.com/blog/post and ${at('photo.jpg')}`,
    );
    await rowOf(page, 'archive.zip').getByText('Ready', { exact: true }).waitFor();
    expect((await downloadsOf(page)).map((download) => download.fileName)).toEqual(['archive.zip']);

    // A link already in the list is not added again; the new one is.
    await copy(app, `${at('archive.zip')}\n${at('setup.exe')}`);
    await rowOf(page, 'setup.exe').getByText('Ready', { exact: true }).waitFor();
    const ready = await downloadsOf(page);
    expect(ready.map((download) => [download.fileName, download.status])).toEqual([
      ['archive.zip', DownloadStatus.Ready],
      ['setup.exe', DownloadStatus.Ready],
    ]);
    // Nothing was fetched before a Start, and nothing was notified to a person looking at the list
    // — read once both copies were decided: main asks Windows first, which takes a moment (#62).
    await logged(profile, 'clipboard_links_added', 2);
    // Windows itself said which window was in use, inside the built app (ADR 0020).
    expect(await profile.log()).toMatch(/clipboard_links_added {[^}]*asked: 'answered'/);
    expect(host.ranges).toEqual([]);
    expect(await profile.log()).not.toContain('offered_notice_asked');

    await page.getByRole('button', { name: 'Start all' }).click();
    await until(async () =>
      (await downloadsOf(page)).every((download) => download.status === DownloadStatus.Completed),
    );
    for (const name of ['archive.zip', 'setup.exe']) {
      expect(Buffer.compare(await readFile(join(profile.downloads, name)), body)).toBe(0);
    }
    await page.getByRole('button', { name: 'Start all' }).waitFor({ state: 'detached' });

    // Off, nothing is read: a link copied then is not taken, also once it is on again — what is
    // on the clipboard when it is turned on was copied before.
    await page.getByRole('button', { name: 'Settings' }).click();
    await turn(page, false);
    await logged(profile, 'clipboard_watch_off', 1);
    await copy(app, at('while-off.zip'));
    await turn(page, true);
    await page.getByRole('button', { name: 'Close' }).click();
    await logged(profile, 'clipboard_watch_on', 2);
    await copy(app, at('after.zip'));
    await rowOf(page, 'after.zip').getByText('Ready', { exact: true }).waitFor();
    expect((await downloadsOf(page)).map((download) => download.fileName)).toEqual([
      'archive.zip',
      'setup.exe',
      'after.zip',
    ]);

    // Minimised, the window is not in front: the system is asked to say what was added. A runner
    // draws no notification: the one Scia made is held, and clicked in main.
    await page
      .getByRole('group', { name: 'Filter downloads' })
      .getByRole('button', { name: /^In progress/ })
      .click();
    await app.evaluate(({ BrowserWindow, Notification }) => {
      Notification.isSupported = () => true;
      Notification.prototype.show = function (this: Electron.Notification) {
        Object.assign(globalThis, { shownNotice: this });
      };
      BrowserWindow.getAllWindows()[0]?.minimize();
    });
    await copy(app, `${at('one.zip')} ${at('two.mkv')}`);
    await logged(profile, "offered_notice_asked { title: 'Added 2 links, ready to start' }", 1);
    // Its click leads to them, which the filter was hiding (#788).
    await app.evaluate(() => {
      (globalThis as unknown as { shownNotice: Electron.Notification }).shownNotice.emit('click');
    });
    await rowOf(page, 'two.mkv').getByText('Ready', { exact: true }).waitFor();

    // How many links, never which: what was copied is in no log, main's or the engine's.
    const log = await profile.log();
    expect(log).toContain('clipboard_links_added');
    expect(log).toContain('links_offered');
    expect(log).not.toContain('archive.zip');
    expect(log).not.toContain('blog/post');
  });

  it('takes the first link copied after a start with no text on the clipboard, and nothing that was there behind a clipboard kept closed (#134)', async () => {
    const profile = await run.profile();
    const host = run.keep(await startRangeServer({ body: randomBytes(1024) }));
    const at = (name: string) => host.url.replace('sample.bin', name);
    const { app, page } = await run.launch(profile);
    await answerClipboard(app);

    // A picture on the clipboard: no text. A link copied as soon as Scia has looked is a copy.
    await copy(app, '');
    await page.getByRole('button', { name: 'Settings' }).click();
    await turn(page, true);
    await page.getByRole('button', { name: 'Close' }).click();
    await until(async () => /clipboard_start_known {\s*text: false\s*}/.test(await profile.log()));
    await copy(app, at('first.zip'));
    await rowOf(page, 'first.zip').getByText('Ready', { exact: true }).waitFor();

    // A link on the clipboard, which the system keeps closed for longer than the reading once
    // waited: it is what was there, and is not taken when the clipboard opens.
    await page.getByRole('button', { name: 'Settings' }).click();
    await turn(page, false);
    await logged(profile, 'clipboard_watch_off', 1);
    await copy(app, at('before.zip'));
    await closeClipboard(app, true);
    await turn(page, true);
    await page.getByRole('button', { name: 'Close' }).click();
    await logged(profile, 'clipboard_watch_on', 2);
    const reads = await readsOf(app);
    await until(async () => (await readsOf(app)) >= reads + 5);
    await closeClipboard(app, false);
    await until(async () => /clipboard_start_known {\s*text: true\s*}/.test(await profile.log()));
    await copy(app, at('after.zip'));
    await rowOf(page, 'after.zip').getByText('Ready', { exact: true }).waitFor();
    expect((await downloadsOf(page)).map((download) => download.fileName)).toEqual([
      'first.zip',
      'after.zip',
    ]);
  });

  it('sends a copied magnet to a connected AllDebrid at once, and leaves one out with none (#139), and names a copied link after its file (#805)', async () => {
    const profile = await run.profile();
    const hash = 'c'.repeat(40);
    const magnet = `magnet:?xt=urn:btih:${hash}&dn=Concert&tr=http://tracker.example/announce`;
    const service = run.keep(
      await startAllDebridServer({
        accounts: { [KEY]: { username: 'ada', premiumUntil: 4_102_444_800 } },
        hosts: { alldebrid: ['alldebrid.com'], onefichier: ['1fichier.com'] },
        links: {
          'https://1fichier.com/?abcdefghij': {
            direct: 'http://127.0.0.1:9/film',
            filename: 'The film.mkv',
            size: 1000,
          },
        },
        magnets: { [hash]: { name: 'Concert', size: 1, fetchingPolls: 1_000_000, files: [] } },
      }),
    );
    const uploads = () =>
      service.requests.filter((request) => request.url === '/v4/magnet/upload').length;
    const { app, page } = await run.launch(profile, {
      args: [`--alldebrid-api=${service.api}`],
    });
    await answerClipboard(app);
    await page.getByRole('button', { name: 'Settings' }).click();
    await turn(page, true);
    await page.getByRole('button', { name: 'Close' }).click();
    await logged(profile, 'clipboard_watch_on', 1);

    // No service connected: the copy is left out, nothing is sent, and no row is made.
    await copy(app, magnet);
    await logged(profile, 'clipboard_magnets_left_out', 1);
    expect(uploads()).toBe(0);
    expect(await page.getByRole('row').count()).toBe(0);

    await page.getByRole('button', { name: 'Settings' }).click();
    await page.getByRole('button', { name: 'Use an API key' }).click();
    await page.getByLabel('AllDebrid API key').fill(KEY);
    await page.getByRole('button', { name: 'Connect', exact: true }).click();
    await page.getByRole('button', { name: 'Disconnect' }).waitFor();
    await page.getByRole('button', { name: 'Close' }).click();

    // Connected: copied again — another text, the same magnet — it is sent at once, not left
    // ready, and its tracker is no link of its own.
    await copy(app, `${magnet} `);
    await page.getByRole('row').filter({ hasText: 'Concert' }).waitFor();
    await until(() => uploads() === 1);
    expect((await downloadsOf(page)).map((download) => download.url)).toEqual([]);

    // A file host's link waits under its file's name, with its site beside.
    await copy(app, 'https://1fichier.com/?abcdefghij');
    const row = page.getByRole('row').filter({ hasText: 'The film.mkv' });
    await row.waitFor();
    expect(await row.textContent()).toContain('1fichier.com');

    const log = await profile.log();
    expect(log).not.toContain('film');
    expect(log).toContain('clipboard_magnets_sent');
    expect(log).not.toContain(hash);
  });
});
