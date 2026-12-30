import { randomBytes, randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { API_PREFIX } from '@scia/contracts';
import { extensionTokenOf } from '@scia/contracts/pairing';
import { DownloadStatus } from '@scia/core';
import { startRangeServer } from '@scia/server/testing/range-server.ts';
import type { Page } from 'playwright-core';
import { describe, expect, it } from 'vitest';
import { allCompleted, downloadsOf, paste, rowOf, type Scia, until, useRun } from './scia.ts';
import { captureTo, viewportOf } from './under-notices.ts';
import { ALBUM, albumOf, FILES } from './album.ts';

const MIB = 1024 * 1024;

// The group's own row: the one that holds the disclosure and the group's name.
function groupOf(page: Page, name = ALBUM) {
  return page
    .getByRole('row')
    .filter({ has: page.getByRole('button', { name: 'Files', exact: true }) })
    .filter({ has: page.getByText(name, { exact: true }) });
}

// Waits for every download to complete, within a limit under the spec's own, and says otherwise
// what each had every few seconds of the wait: a run that timed out on Windows said nothing of
// where it stood (#462).
async function untilAllCompleted(page: Page, limitMs: number): Promise<void> {
  const seen: string[] = [];
  const started = performance.now();
  let last = -Infinity;
  await until(async () => {
    const downloads = await downloadsOf(page);
    const at = performance.now();
    if (at - last >= 5000) {
      last = at;
      const each = downloads.map((d) => `${d.fileName} ${d.status} ${String(d.downloadedBytes)}`);
      seen.push(`${String(Math.round((at - started) / 1000))} s: ${each.join(', ')}`);
    }
    return allCompleted(page);
  }, limitMs).catch((error: unknown) => {
    throw new Error(`Not every download completed in ${String(limitMs)} ms:\n${seen.join('\n')}`, {
      cause: error,
    });
  });
}

async function statuses(page: Page): Promise<string[]> {
  return (await downloadsOf(page)).map((download) => download.status).sort();
}

// Simultaneous downloads set to one in Settings, as a person sets it: one file runs, two wait.
async function oneAtATime(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Settings' }).click();
  const simultaneous = page.getByRole('textbox', { name: 'Simultaneous downloads' });
  // Its field shows what was asked before the engine answers: the answer is waited for.
  const kept = page.waitForResponse(
    (answer) => answer.request().method() === 'PATCH' && answer.ok(),
  );
  await simultaneous.fill('1');
  await simultaneous.press('Tab');
  await kept;
  expect(await simultaneous.inputValue()).toBe('1');
  await page.getByRole('button', { name: 'Close' }).click();
}

describe('the real app, with a link that opens into several files (#214)', () => {
  const run = useRun();

  it('says in words what failed where there is little room, and asks under the pointer (#564)', async () => {
    const { site, link } = await albumOf(run, { bytes: MIB, status: { '/f/day-3': 404 } });
    const { page } = await run.launch(await run.profile(), { args: [`--bunkr=${site.url}`] });
    await paste(page, link);
    const group = groupOf(page);
    const retry = group.getByRole('button', { name: 'Retry 1 failed', exact: true });
    await retry.waitFor();
    const trash = group.getByRole('button', { name: 'Move to trash', exact: true });
    const question = group.getByRole('button', { name: 'Trash 2, delete 1 unfinished' });
    // At rest: with the last file in, the row's line becomes the failure's whole sentence, and
    // moves the actions under it.
    await group.getByText('2 of 3 done', { exact: true }).waitFor({ state: 'attached' });

    // The smallest window at 200 %: beside four actions the words had 14 px, a letter a line. At
    // 560 px there is room for the actions beside the words, and none for the question.
    for (const width of [320, 560]) {
      await viewportOf(page, width, 420);
      const words = await group.locator('.row-words').boundingBox();
      const action = await retry.boundingBox();
      const pressed = await trash.boundingBox();
      if (words === null || action === null || pressed === null) throw new Error('Not drawn');
      expect(words.width).toBeGreaterThanOrEqual(80);
      expect(action.y).toBeGreaterThanOrEqual(words.y + words.height);
      const x = pressed.x + pressed.width / 2;
      const y = pressed.y + pressed.height / 2;
      await page.mouse.click(x, y);
      const asked = await question.boundingBox();
      if (asked === null) throw new Error('Not asked');
      expect(asked.x).toBeLessThan(x);
      expect(asked.x + asked.width).toBeGreaterThan(x);
      expect(asked.y).toBeLessThan(y);
      expect(asked.y + asked.height).toBeGreaterThan(y);
      await question.blur();
      await trash.waitFor();
    }
  }, 120_000);

  it('draws them as one row that opens into theirs, acts on them all at once, and opens their folder', async () => {
    const profile = await run.profile();
    const { site, link, release } = await albumOf(run, { bytes: 2 * MIB, held: true });
    const scia = await run.launch(profile, { args: [`--bunkr=${site.url}`] });
    const { page } = scia;
    await oneAtATime(page);

    await paste(page, link);

    // (1) One row, closed, saying how many of the three are done; no file's row.
    const group = groupOf(page);
    await group.waitFor();
    const disclosure = group.getByRole('button', { name: 'Files', exact: true });
    expect(await disclosure.getAttribute('aria-expanded')).toBe('false');
    await group.getByText(/^\d of 3 done$/).waitFor({ state: 'attached' });
    for (const name of FILES) expect(await rowOf(page, name).count()).toBe(0);

    // (2) Opened, its three files' rows under its own; closed again, they are gone.
    await disclosure.click();
    const filesOf = page.getByRole('rowgroup', { name: `Files of ${ALBUM}` });
    const files = filesOf.getByRole('row');
    await until(async () => (await files.count()) === FILES.length);
    expect(await disclosure.getAttribute('aria-expanded')).toBe('true');
    for (const name of FILES) {
      expect(await filesOf.getByText(name, { exact: true }).count()).toBe(1);
    }
    await disclosure.click();
    await until(async () => (await files.count()) === 0);
    expect(await disclosure.getAttribute('aria-expanded')).toBe('false');

    // (3) The group's Pause, with one file running and two waiting, pauses all three.
    await until(async () =>
      (await downloadsOf(page)).some(
        (download) =>
          download.status === DownloadStatus.Downloading && download.downloadedBytes > 0,
      ),
    );
    const before = await statuses(page);
    expect(before).toEqual([
      DownloadStatus.Downloading,
      DownloadStatus.Queued,
      DownloadStatus.Queued,
    ]);
    await group.getByRole('button', { name: 'Pause', exact: true }).click();
    const paused = () =>
      statuses(page).then((now) => now.every((status) => status === DownloadStatus.Paused));
    await until(paused).catch(async () => {
      throw new Error(
        `Before the Pause: ${before.join(', ')}; now: ${(await statuses(page)).join(', ')}`,
      );
    });
    await group.getByText('Paused', { exact: true }).waitFor();

    // In the smallest window at 200 % its actions are under its name, which is read, and their
    // question is whole in the window (#564).
    await viewportOf(page, 320, 420);
    await group.getByRole('button', { name: 'Remove', exact: true }).press('Enter');
    const question = group.getByRole('button', { name: 'Delete 3 unfinished', exact: true });
    await question.waitFor();
    const asked = await question.boundingBox();
    const name = await group.getByText(ALBUM, { exact: true }).boundingBox();
    if (asked === null || name === null) throw new Error('Not drawn');
    expect(asked.x + asked.width).toBeLessThanOrEqual(320);
    expect(name.width).toBeGreaterThanOrEqual(80);
    // Left unanswered.
    await page.getByRole('textbox', { name: 'Links to download' }).focus();
    await question.waitFor({ state: 'hidden' });
    await viewportOf(page, 1040, 720);
    release();
    await group.getByRole('button', { name: 'Resume', exact: true }).click();
    await untilAllCompleted(page, 75_000);

    // (4) Its folder, asked of main by the group's id: main's answer to the system written down.
    await scia.app.evaluate(({ shell }) => {
      const opened: string[] = [];
      Object.assign(globalThis, { opened });
      shell.openPath = (path) => {
        opened.push(path);
        return Promise.resolve('');
      };
    });
    await group.getByRole('button', { name: 'Open folder' }).click();
    const opened = () =>
      scia.app.evaluate(() => (globalThis as unknown as { opened: string[] }).opened);
    await until(async () => (await opened()).length > 0);
    expect(await opened()).toEqual([join(profile.downloads, ALBUM)]);
  });

  it('draws what the extension sends from a page as one row, before and after a restart (#940)', async () => {
    const title = 'A trip to the lake';
    const profile = await run.profile();
    const first = await run.launch(profile);
    const bodies = [randomBytes(1000), randomBytes(2000), randomBytes(3000)];
    const urls = await Promise.all(
      bodies.map(async (body, at) => {
        const host = await startRangeServer({ body, fileName: `${String(at)}.jpg` });
        return run.keep(host).url;
      }),
    );
    const code = await readFile(join(profile.path, 'engine', 'extension-token'), 'utf8');
    const added = await fetch(`${first.origin}${API_PREFIX}/downloads`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${await extensionTokenOf(code.trim())}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ urls, pageFolder: { name: title, press: randomUUID() } }),
    });
    expect(added.status).toBe(201);

    const opensIntoThree = async (page: Page) => {
      await groupOf(page, title).getByRole('button', { name: 'Files', exact: true }).click();
      const files = page.getByRole('rowgroup', { name: `Files of ${title}` }).getByRole('row');
      await until(async () => (await files.count()) === 3);
    };
    await groupOf(first.page, title).waitFor();
    await opensIntoThree(first.page);
    await untilAllCompleted(first.page, 30_000);
    expect(await readdir(profile.downloads)).toEqual([title]);
    for (const [at, body] of bodies.entries()) {
      expect(await readFile(join(profile.downloads, title, `${String(at)}.jpg`))).toEqual(body);
    }
    await first.quit();

    const again = await run.launch(profile);
    await opensIntoThree(again.page);
  });

  // The captures of docs/design/ of a group running, closed and open (#214).
  describe('takes the captures', () => {
    // Nothing under the pointer, and nothing moving but bars filling, in the variant asked.
    async function capture(scia: Scia, variant: 'dark' | 'light', name: string): Promise<void> {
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
      await page.screenshot({ path: await captureTo(name) });
    }

    it('of a group of files running, closed and open', async () => {
      const profile = await run.profile();
      const { site, link } = await albumOf(run, { bytes: 64 * MIB, chunkDelayMs: 200 });
      const scia = await run.launch(profile, { args: [`--bunkr=${site.url}`] });
      const { page } = scia;
      await viewportOf(page, 1040, 520);

      await paste(page, link);
      const group = groupOf(page);
      await group.waitFor();
      await until(async () => {
        const downloads = await downloadsOf(page);
        return (
          downloads.length === FILES.length &&
          downloads.every(
            (download) =>
              download.totalBytes !== null &&
              download.downloadedBytes >= download.totalBytes * 0.05,
          )
        );
      }, 60_000);
      await capture(scia, 'dark', 'a-group.png');
      await capture(scia, 'light', 'a-group-light.png');

      await viewportOf(page, 1040, 720);
      await group.getByRole('button', { name: 'Files', exact: true }).click();
      await until(
        async () =>
          (await page
            .getByRole('rowgroup', { name: `Files of ${ALBUM}` })
            .getByRole('row')
            .count()) === FILES.length,
      );
      await capture(scia, 'dark', 'a-group-open.png');
      await capture(scia, 'light', 'a-group-open-light.png');
    });
  });
});
