import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { DownloadStatus } from '@scia/core';
import { isSigned, startBunkrServer } from '@scia/server/testing/bunkr-server.ts';
import { startRangeServer } from '@scia/server/testing/range-server.ts';
import type { Page } from 'playwright-core';
import { describe, expect, it } from 'vitest';
import {
  allCompleted,
  downloadsOf,
  paste,
  rowOf,
  type Run,
  type Scia,
  until,
  useRun,
} from './scia.ts';
import { captureTo, viewportOf } from './under-notices.ts';

const KIB = 1024;
const MIB = 1024 * KIB;
const ALBUM = 'Holiday 2026';
const FILES = ['Day 1.mp4', 'Day 2.mp4', 'Day 3.mp4'] as const;

// An album of three files on Bunkr's stand-in (`--bunkr=`, docs/adr/0024), each served slowly by a
// file server that refuses a link not signed (#398): never Bunkr itself.
async function slowAlbum(run: Run, bytes: number, chunkDelayMs: number) {
  const hosts = await Promise.all(
    FILES.map(async () =>
      run.keep(
        await startRangeServer({
          body: randomBytes(bytes),
          accepts: isSigned,
          chunkBytes: 32 * KIB,
          chunkDelayMs,
        }),
      ),
    ),
  );
  const site = run.keep(
    await startBunkrServer({
      albums: {
        AbCd12: {
          title: ALBUM,
          files: FILES.map((original, n) => ({
            id: String(101 + n),
            slug: `day-${String(n + 1)}`,
            original,
            link: hosts[n]?.url ?? '',
          })),
        },
      },
    }),
  );
  return { site, link: `${site.url}/a/AbCd12` };
}

// The group's own row: the card that holds the disclosure and the album's name.
function groupOf(page: Page) {
  return page
    .getByRole('listitem')
    .filter({ has: page.getByRole('button', { name: 'Files', exact: true }) })
    .filter({ has: page.getByTitle(ALBUM, { exact: true }) });
}

async function statuses(page: Page): Promise<string[]> {
  return (await downloadsOf(page)).map((download) => download.status).sort();
}

// Simultaneous downloads set to one in Settings, as a person sets it: one file runs, two wait.
async function oneAtATime(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Settings' }).click();
  const simultaneous = page
    .getByRole('dialog', { name: 'Settings' })
    .getByRole('group', { name: 'Simultaneous downloads' });
  const fewer = simultaneous.getByRole('button', { name: 'Decrease' });
  await fewer.click();
  await simultaneous.getByText('2', { exact: true }).waitFor();
  await fewer.click();
  await simultaneous.getByText('1', { exact: true }).waitFor();
  await until(() => fewer.isDisabled());
  await page.getByRole('button', { name: 'Close' }).click();
}

describe('the real app, with a link that opens into several files (#214)', () => {
  const run = useRun();

  it('draws them as one row that opens into theirs, acts on them all at once, and opens their folder', async () => {
    const profile = await run.profile();
    const { site, link } = await slowAlbum(run, 12 * MIB, 300);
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

    // (2) Opened, its three files' rows inside its card; closed again, they are gone.
    await disclosure.click();
    const files = group.getByRole('list', { name: `Files of ${ALBUM}` }).getByRole('listitem');
    await until(async () => (await files.count()) === FILES.length);
    expect(await disclosure.getAttribute('aria-expanded')).toBe('true');
    for (const name of FILES) expect(await group.getByTitle(name, { exact: true }).count()).toBe(1);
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
    await group.getByRole('button', { name: 'Resume', exact: true }).click();
    await until(() => allCompleted(page), 120_000);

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
      const { site, link } = await slowAlbum(run, 64 * MIB, 200);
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
          (await group
            .getByRole('list', { name: `Files of ${ALBUM}` })
            .getByRole('listitem')
            .count()) === FILES.length,
      );
      await capture(scia, 'dark', 'a-group-open.png');
      await capture(scia, 'light', 'a-group-open-light.png');
    });
  });
});
