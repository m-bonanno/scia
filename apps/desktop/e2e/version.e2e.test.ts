import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { BridgeChannel } from '@scia/contracts/bridge';
import { describe, expect, it } from 'vitest';
import { enlarged, until, useRun, windowOf } from './scia.ts';
import { noticesIn } from './under-notices.ts';

describe('the real app names its version', () => {
  const run = useRun();

  it('beside the name, and offers no update in a build that does not update itself', async () => {
    const profile = await run.profile();
    const scia = await run.launch(profile);
    const { page } = scia;
    const version = await scia.app.evaluate(({ app }) => app.getVersion());

    const bar = page.getByRole('banner');
    await bar.getByText(version, { exact: true }).waitFor();
    // Smaller than the name, and on its line of writing (#771).
    const lineOf = (text: string) =>
      bar.getByText(text, { exact: true }).evaluate((element) => {
        const mark = document.createElement('span');
        mark.style.display = 'inline-block';
        element.append(mark);
        const { bottom } = mark.getBoundingClientRect();
        mark.remove();
        return bottom;
      });
    expect(Math.abs((await lineOf(version)) - (await lineOf('Scia')))).toBeLessThan(1);
    // Main is asked as the page asks it: what a quit would install, and a restart for it.
    const answers = await page.evaluate(async () => {
      const shell = (
        window as unknown as {
          scia: {
            updateOffered(): Promise<unknown>;
            restartToUpdate(): Promise<unknown>;
            showUpdateFile(): Promise<unknown>;
          };
        }
      ).scia;
      return {
        offered: await shell.updateOffered(),
        restart: await shell.restartToUpdate(),
        shown: await shell.showUpdateFile(),
      };
    });

    expect(answers).toEqual({
      offered: { selfUpdating: false, offered: null, notInstalled: null, coming: null },
      restart: 'nothing',
      shown: false,
    });
    expect(await page.getByRole('button', { name: /^Update to/ }).count()).toBe(0);
  });

  // ViraUI's button gives a row to each thing it holds (#896). No build of this suite updates itself:
  // main is made to answer that an update is downloaded.
  it('offers an update on one line, and with the page enlarged without its version', async () => {
    const scia = await run.launch(await run.profile());
    const { app, page } = scia;
    await page.getByRole('banner').waitFor();
    await app.evaluate(
      ({ BrowserWindow, ipcMain }, { offered, changed }) => {
        ipcMain.removeHandler(offered);
        ipcMain.handle(offered, () => ({
          selfUpdating: true,
          offered: '1.0.0-beta.70',
          notInstalled: null,
          coming: null,
        }));
        BrowserWindow.getAllWindows()[0]?.webContents.send(changed);
      },
      { offered: BridgeChannel.UpdateOffered, changed: BridgeChannel.UpdateChanged },
    );

    const button = page.getByRole('button', { name: 'Update to 1.0.0-beta.70' });
    await button.waitFor();
    const version = button.getByText('to 1.0.0-beta.70', { exact: true });
    const tops = await button.evaluate((element) => {
      const words = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
      const found: number[] = [];
      while (words.nextNode() !== null) {
        const range = document.createRange();
        range.selectNodeContents(words.currentNode);
        found.push(range.getBoundingClientRect().top);
      }
      return found;
    });
    expect(tops).toHaveLength(2);
    expect(Math.abs((tops[0] ?? 0) - (tops[1] ?? 0))).toBeLessThan(1);

    // The smallest window at 200 %: the word alone, the version left to the button's name.
    await windowOf(scia, 640, 420);
    await enlarged(scia, 2);
    await until(async () => ((await version.boundingBox())?.width ?? 2) <= 1);
    expect(await button.evaluate((element) => element.scrollHeight <= element.clientHeight)).toBe(
      true,
    );
  });

  it('has no check for updates in Settings, in a build that does not update itself (#916)', async () => {
    const { page } = await run.launch(await run.profile());
    await page.getByRole('button', { name: 'Settings' }).click();
    const settings = page.getByRole('dialog', { name: 'Settings' });
    await settings.getByRole('switch', { name: 'Beta versions' }).waitFor();

    expect(await settings.getByRole('button', { name: 'Check for updates' }).count()).toBe(0);
  });

  // Main is made to answer as an installed release does: no build of this suite updates itself.
  it('says in Settings what a check came to, whole in the smallest window enlarged (#916)', async () => {
    const scia = await run.launch(await run.profile());
    const { app, page } = scia;
    await page.getByRole('banner').waitFor();
    const mainSays = (offered: string | null) =>
      app.evaluate(
        ({ BrowserWindow, ipcMain }, { channel, version }) => {
          ipcMain.removeHandler(channel.UpdateOffered);
          ipcMain.handle(channel.UpdateOffered, () => ({
            selfUpdating: true,
            offered: version,
            notInstalled: null,
            coming: null,
          }));
          ipcMain.removeHandler(channel.CheckForUpdates);
          ipcMain.handle(channel.CheckForUpdates, () => 'up-to-date');
          BrowserWindow.getAllWindows()[0]?.webContents.send(channel.UpdateChanged);
        },
        { channel: BridgeChannel, version: offered },
      );
    await mainSays(null);
    await page.getByRole('button', { name: 'Settings' }).click();
    const settings = page.getByRole('dialog', { name: 'Settings' });
    const check = settings.getByRole('button', { name: 'Check for updates' });

    await check.click();
    await settings.getByText('Scia is up to date.', { exact: true }).waitFor();

    // The longest of its sentences, with a long version: a word joiner follows its hyphen.
    await mainSays('1.10.0-beta.123');
    const sentence = settings.getByText(/^1\.10\.0-.?beta\.123 is ready\. .* in the title bar\.$/);
    await sentence.waitFor();
    await windowOf(scia, 640, 420);
    await enlarged(scia, 2);
    await sentence.scrollIntoViewIfNeeded();
    // ViraUI trims a text's box to its letters, so whole words stand a few pixels out of it, above
    // and below: a line that is cut stands out by its whole height.
    const laid = await sentence.evaluate((element) => ({
      cutAcross: element.scrollWidth - element.clientWidth,
      cutDown: element.scrollHeight - element.clientHeight,
      line: Number.parseFloat(getComputedStyle(element).lineHeight),
      window: window.innerWidth,
      page: document.documentElement.scrollWidth,
    }));
    expect(laid.cutAcross).toBeLessThanOrEqual(0);
    expect(laid.cutDown).toBeLessThan(laid.line);
    expect(laid.page).toBeLessThanOrEqual(laid.window);
    for (const each of [sentence, check]) {
      const { left, right } = await each.evaluate((element) => element.getBoundingClientRect());
      expect(left).toBeGreaterThanOrEqual(0);
      expect(right).toBeLessThanOrEqual(laid.window);
    }
  });

  // A quit whose install failed keeps it (#455): the next start of the same version says so, once.
  it('says at the start that a quit before could not install an update, and only then', async () => {
    const profile = await run.profile();
    const record = join(profile.path, 'update-not-installed.json');
    // A build that does not update itself is 0.0.0 (apps/desktop/package.json).
    await writeFile(record, JSON.stringify({ version: '1.0.0-beta.70', from: '0.0.0' }));
    const scia = await run.launch(profile);

    const notice = noticesIn(scia.page).filter({
      hasText: /^Scia could not install 1\.0\.0-.?beta\.70\. Download it from/,
    });
    await notice.waitFor();
    const answer = await scia.page.evaluate(() =>
      (window as unknown as { scia: { updateOffered(): Promise<unknown> } }).scia.updateOffered(),
    );
    expect(answer).toEqual({
      selfUpdating: false,
      offered: null,
      notInstalled: '1.0.0-beta.70',
      coming: null,
    });
    // Cleared once read, without the start waiting for it: the start after says nothing of it.
    // Main's log says so; the file is not read meanwhile, which a rename onto it would meet (#346).
    await until(async () => (await profile.log()).includes('update_record_cleared'));
    await scia.quit();

    const again = await run.launch(profile);
    await again.page.getByRole('banner').waitFor();
    expect(
      await again.page.evaluate(() =>
        (window as unknown as { scia: { updateOffered(): Promise<unknown> } }).scia.updateOffered(),
      ),
    ).toEqual({ selfUpdating: false, offered: null, notInstalled: null, coming: null });
  });
});
