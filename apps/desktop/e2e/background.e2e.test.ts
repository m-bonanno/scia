import { randomBytes } from 'node:crypto';
import { startAllDebridServer } from '@scia/server/testing/alldebrid-server.ts';
import { startRangeServer } from '@scia/server/testing/range-server.ts';
import { describe, expect, it } from 'vitest';
import { allCompleted, paste, rowOf, type Scia, until, useRun } from './scia.ts';

const KIB = 1024;
// Made up, as every key and every hash of a spec.
const KEY = 'e2e-made-up-key-0123456789';
const PREMIUM_UNTIL = 4_102_444_800;
const HASH = '842783e3005495d5d1637f5364b59343c7844707';

// What holds the focus, as the page holds it: its role and its name.
async function focused(scia: Scia): Promise<string> {
  return scia.page.evaluate(() => {
    const element = document.activeElement;
    if (element === null || element === document.body) return 'body';
    const name = element.getAttribute('aria-label') ?? element.textContent.trim();
    return `${element.getAttribute('role') ?? element.tagName.toLowerCase()} ${name}`;
  });
}

// playwright-core tells an Electron page that it always has the focus, and under that the page
// never hears its window lose the activation: the spec turns it off, and asks main to bring the
// window to the front, where the page sees it has the focus.
async function toFront(scia: Scia): Promise<void> {
  const cdp = await scia.page.context().newCDPSession(scia.page);
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false });
  await scia.app.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows()[0];
    window?.setPosition(320, 120);
    window?.focus();
  });
  await until(() => scia.page.evaluate(() => document.hasFocus())).catch(() => {
    throw new Error('The window never came to the front: the spec proves nothing.');
  });
}

// Another window takes the activation, as a person's other program does. Small and beside Scia's,
// so that Scia's is not covered: a covered window is hidden to its page, and it asks
// nothing while hidden.
async function toBackground(scia: Scia): Promise<void> {
  await scia.app.evaluate(({ BrowserWindow }) => {
    const other = new BrowserWindow({ width: 200, height: 200, x: 0, y: 0, show: true });
    other.focus();
  });
  await until(() => scia.page.evaluate(() => !document.hasFocus())).catch(() => {
    throw new Error('The window never left the front: the spec proves nothing.');
  });
}

describe('the real app, its window in the background (#335)', () => {
  const run = useRun();

  it('hands the focus of a row that leaves its filter to the filter in use', async () => {
    const profile = await run.profile();
    const host = run.keep(
      await startRangeServer({
        body: randomBytes(256 * KIB),
        fileName: 'film.mkv',
        holdAfterBytes: 64 * KIB,
      }),
    );
    const scia = await run.launch(profile);
    const { page } = scia;
    await paste(page, host.url);
    await page
      .getByRole('group', { name: 'Filter downloads' })
      .getByRole('button', { name: /^In progress/ })
      .click();
    const row = rowOf(page, 'film.mkv');
    await row.waitFor();
    await toFront(scia);
    await row.focus();
    expect(await focused(scia)).toMatch(/^row /);

    await toBackground(scia);
    host.release();
    await until(() => allCompleted(page), 60_000);
    await row.waitFor({ state: 'detached' });

    expect(await focused(scia)).toMatch(/^button In progress/);
  });

  // The system draws no notification on a runner: the one Scia made is held and clicked in main.
  it('leads to the row of a clicked notification, which the filter was hiding (#57)', async () => {
    const profile = await run.profile();
    const host = run.keep(
      await startRangeServer({
        body: randomBytes(256 * KIB),
        fileName: 'film.mkv',
        holdAfterBytes: 64 * KIB,
      }),
    );
    const scia = await run.launch(profile);
    const { page } = scia;
    await scia.app.evaluate(({ Notification }) => {
      Notification.isSupported = () => true;
      Notification.prototype.show = function (this: Electron.Notification) {
        Object.assign(globalThis, { shownNotice: this });
      };
    });
    await paste(page, host.url);
    const filters = page.getByRole('group', { name: 'Filter downloads' });
    await filters.getByRole('button', { name: /^In progress/ }).click();
    const row = rowOf(page, 'film.mkv');
    await row.waitFor();
    await toFront(scia);
    await toBackground(scia);
    host.release();
    await row.waitFor({ state: 'detached', timeout: 60_000 });
    await until(async () => (await profile.log()).includes('ended_notice_asked'));

    await scia.app.evaluate(() => {
      (globalThis as unknown as { shownNotice: Electron.Notification }).shownNotice.emit('click');
    });

    await row.waitFor();
    expect(await focused(scia)).toMatch(/^row /);
    expect(await profile.log()).toContain('ended_notice_clicked');
  });

  it('hands the focus of a magnet that leaves the account to the heading of the account’s page', async () => {
    const profile = await run.profile();
    const service = run.keep(
      await startAllDebridServer({
        accounts: { [KEY]: { username: 'ada', premiumUntil: PREMIUM_UNTIL } },
        magnets: {
          [HASH]: {
            name: 'Concert',
            size: KIB,
            files: [{ n: 'film.mkv', s: KIB, l: 'https://alldebrid.com/f/film' }],
          },
        },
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
    await page.getByRole('button', { name: 'AllDebrid', exact: true }).click();
    const account = page.getByRole('region', { name: 'AllDebrid' });
    const download = account.getByRole('button', { name: 'Download Concert' });
    await download.waitFor();
    await toFront(scia);
    await download.focus();

    await toBackground(scia);
    service.forgetMagnets();
    await download.waitFor({ state: 'detached', timeout: 15_000 });

    expect(await focused(scia)).toBe('h1 AllDebrid');
  });
});
