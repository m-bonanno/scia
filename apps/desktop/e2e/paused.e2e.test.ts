import { randomBytes } from 'node:crypto';
import { startRangeServer } from '@scia/server/testing/range-server.ts';
import type { Page } from 'playwright-core';
import { DownloadStatus } from '@scia/core';
import { describe, expect, it } from 'vitest';
import { downloadsOf, paste, rowOf, until, useRun, type Run } from './scia.ts';
import { captureTo, viewportOf } from './under-notices.ts';

const MIB = 1024 * 1024;

// A host slow enough for a download to be seen running, and paused before it ends: each
// connection gets `chunkKiB` every 200 ms.
async function slowHost(
  run: Run,
  fileName: string,
  { sizeMiB = 32, chunkKiB = 16, ranges = true } = {},
) {
  return run.keep(
    await startRangeServer({
      body: randomBytes(sizeMiB * MIB),
      fileName,
      chunkBytes: chunkKiB * 1024,
      chunkDelayMs: 200,
      ranges,
    }),
  );
}

// Waits until this much of a download has arrived, so that its bar has stretches to draw.
async function arrived(page: Page, fileName: string, fraction: number): Promise<void> {
  await until(async () =>
    (await downloadsOf(page)).some(
      (download) =>
        download.fileName === fileName &&
        download.totalBytes !== null &&
        download.downloadedBytes >= download.totalBytes * fraction,
    ),
  );
}

async function pause(page: Page, fileName: string): Promise<void> {
  await rowOf(page, fileName).getByRole('button', { name: 'Pause' }).click();
  await rowOf(page, fileName).getByRole('button', { name: 'Resume' }).waitFor();
  await until(async () =>
    (await downloadsOf(page)).some(
      (download) => download.fileName === fileName && download.status === DownloadStatus.Paused,
    ),
  );
}

// How much of a bar without a measure the part that moves takes, as the app draws it; null for an
// empty track.
const movingPart = (page: Page, fileName: string) =>
  rowOf(page, fileName)
    .getByRole('progressbar')
    .evaluate((bar) => {
      for (const part of bar.querySelectorAll('*')) {
        const drawn = getComputedStyle(part, '::before');
        if (drawn.content === 'none') continue;
        return parseFloat(drawn.width) / bar.getBoundingClientRect().width;
      }
      return null;
    });

describe('the bar of a download of unknown size', () => {
  const run = useRun();

  // Standing still, a part of the line would read as that share done (#537).
  it('moves while it runs, and is an empty track with less motion asked and once paused', async () => {
    const endless = run.keep(
      await startRangeServer({
        body: randomBytes(32 * MIB),
        fileName: 'endless.bin',
        chunkBytes: 16 * 1024,
        chunkDelayMs: 200,
        ranges: false,
        announcesLength: false,
      }),
    );
    const { page } = await run.launch(await run.profile());
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await paste(page, endless.url);
    await until(async () =>
      (await downloadsOf(page)).some((download) => download.downloadedBytes > 0),
    );

    expect(await movingPart(page, 'endless.bin')).toBeGreaterThan(0);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await until(async () => (await movingPart(page, 'endless.bin')) === null);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await until(async () => (await movingPart(page, 'endless.bin')) !== null);

    await pause(page, 'endless.bin');
    expect(await movingPart(page, 'endless.bin')).toBeNull();
  });
});

describe('everything paused at once (#648)', () => {
  const run = useRun();

  it('stops every download and keeps a link added meanwhile, also after a restart, until it is all resumed', async () => {
    const profile = await run.profile();
    // Held once the engine has counted some bytes, which it does every 256 KiB: unfinished until the
    // spec lets them go.
    const hosts = await Promise.all(
      ['first.bin', 'second.bin', 'third.bin'].map(async (fileName) =>
        run.keep(
          await startRangeServer({ body: randomBytes(4 * MIB), fileName, holdAfterBytes: MIB / 4 }),
        ),
      ),
    );
    const before = await run.launch(profile);
    const { page } = before;
    await paste(page, hosts[0]!.url, hosts[1]!.url);
    await arrived(page, 'first.bin', 0.05);
    await arrived(page, 'second.bin', 0.05);
    const filters = page.getByRole('button', { name: /^All/ });
    const kinds = page.getByRole('button', { name: /^Kind: / });
    const places = async () => [await filters.boundingBox(), await kinds.boundingBox()];
    const placed = await places();

    // A double click is one press, though the word changes under its second click.
    const pauseAll = page.getByRole('button', { name: 'Pause all' });
    const box = await pauseAll.boundingBox();
    await pauseAll.dblclick();

    const resumeAll = page.getByRole('button', { name: 'Resume all' });
    await resumeAll.waitFor();
    expect(await resumeAll.boundingBox()).toEqual(box);
    expect(await places()).toEqual(placed);
    await page.getByRole('banner').getByText('Paused').waitFor();
    await paste(page, hosts[2]!.url);
    await until(async () => (await downloadsOf(page)).length === 3);
    const statuses = async (on: Page) => (await downloadsOf(on)).map(({ status }) => status);
    const allPaused = [DownloadStatus.Paused, DownloadStatus.Paused, DownloadStatus.Paused];
    expect(await statuses(page)).toEqual(allPaused);
    await before.close();

    const after = await run.launch(profile);
    await after.page.getByRole('banner').getByText('Paused').waitFor();
    expect(await statuses(after.page)).toEqual(allPaused);
    expect(hosts[2]!.asked).toEqual([]);

    for (const host of hosts) host.release();
    await after.page.getByRole('button', { name: 'Resume all' }).click();

    await until(
      async () =>
        (await statuses(after.page)).every((status) => status === DownloadStatus.Completed),
      60_000,
    );
    await after.page.getByRole('banner').getByText('Paused').waitFor({ state: 'detached' });
  }, 180_000);
});

describe('a paused bar', () => {
  const run = useRun();

  // The bar's colour as the app draws it, against the token of the theme it wears (#58, #260).
  it.each(['dark', 'light'] as const)(
    'wears the theme’s paused tone in the %s variant',
    async (variant) => {
      const profile = await run.profile();
      const host = await slowHost(run, 'paused.bin');
      const scia = await run.launch(profile);
      const { page } = scia;
      await scia.app.evaluate(({ nativeTheme }, source) => {
        nativeTheme.themeSource = source;
      }, variant);
      await until(() =>
        page.evaluate((wanted) => matchMedia(`(prefers-color-scheme: ${wanted})`).matches, variant),
      );

      await paste(page, host.url);
      await arrived(page, 'paused.bin', 0.01);
      await pause(page, 'paused.bin');

      const drawn = await rowOf(page, 'paused.bin').evaluate((row) => {
        const stretches = [...row.querySelectorAll<HTMLElement>('[role="progressbar"] > div')];
        const stretch = stretches.find((element) => element.getBoundingClientRect().width > 0);
        // The token as the page resolves it: the built stylesheet writes it in its shortest form
        // (`gray` for #808080), so it is read through an element that wears it.
        const probe = document.createElement('div');
        probe.style.backgroundColor = 'var(--paused)';
        document.body.append(probe);
        const token = getComputedStyle(probe).backgroundColor;
        probe.remove();
        return {
          fill: stretch === undefined ? null : getComputedStyle(stretch).backgroundColor,
          token,
        };
      });

      // Only this form is compared: a colour in another one (`oklab(…)`, a transparent `rgba`)
      // would be compared as something it is not (.claude/gotchas.md, #246).
      expect(drawn.token).toMatch(/^rgb\(\d+, \d+, \d+\)$/);
      expect(drawn.fill).toMatch(/^rgb\(\d+, \d+, \d+\)$/);
      expect(drawn.fill).toBe(drawn.token);
    },
  );

  // docs/design/downloads-paused.png, taken from the real app by CI (the owner, on #143): a paused
  // download beside running ones, a failed and a finished one, in the default theme's dark variant,
  // each bar far enough along for its stretches to be seen.
  it('takes the capture of a paused download beside the running ones', async () => {
    const profile = await run.profile();
    const film = await slowHost(run, 'Big Buck Bunny 1080p.mkv', { sizeMiB: 64, chunkKiB: 32 });
    const image = await slowHost(run, 'ubuntu-26.04-desktop-amd64.iso', {
      sizeMiB: 64,
      chunkKiB: 32,
    });
    const report = run.keep(
      await startRangeServer({ body: randomBytes(6 * MIB), fileName: 'Annual report 2026.pdf' }),
    );
    const photos = run.keep(await startRangeServer({ body: Buffer.alloc(0), status: 404 }));
    const concert = await slowHost(run, 'Live concert.flac', { chunkKiB: 128, ranges: false });
    const setup = await slowHost(run, 'old-setup.exe', { chunkKiB: 32 });
    const scia = await run.launch(profile);
    const { page } = scia;
    await scia.app.evaluate(({ nativeTheme }) => {
      nativeTheme.themeSource = 'dark';
    });
    await viewportOf(page, 1040, 720);

    await paste(page, film.url);
    await paste(page, image.url);
    await arrived(page, 'ubuntu-26.04-desktop-amd64.iso', 0.12);
    await pause(page, 'ubuntu-26.04-desktop-amd64.iso');
    await paste(page, report.url);
    await rowOf(page, 'Annual report 2026.pdf')
      .getByRole('button', { name: 'Show in folder' })
      .waitFor({ timeout: 30_000 });
    // A refusal carries no name of the file: the row takes it from the address.
    await paste(page, photos.url.replace(/[^/]+$/, 'Holiday%20photos.zip'));
    await rowOf(page, 'Holiday photos.zip')
      .getByText('The file is no longer at this address.')
      .waitFor({ timeout: 30_000 });
    await paste(page, concert.url, setup.url);
    await arrived(page, 'old-setup.exe', 0.1);
    await arrived(page, 'Live concert.flac', 0.15);
    await arrived(page, 'Big Buck Bunny 1080p.mkv', 0.25);
    expect((await downloadsOf(page)).map((download) => download.status).sort()).toEqual(
      [
        DownloadStatus.Completed,
        DownloadStatus.Downloading,
        DownloadStatus.Downloading,
        DownloadStatus.Downloading,
        DownloadStatus.Failed,
        DownloadStatus.Paused,
      ].sort(),
    );

    // Nothing under the pointer, and nothing moving but the bars filling, before the capture.
    await page.mouse.move(1, 1);
    await until(() =>
      page.evaluate(
        () =>
          matchMedia('(prefers-color-scheme: dark)').matches &&
          document
            .getAnimations()
            .every(
              (animation) =>
                animation instanceof CSSTransition && animation.transitionProperty === 'width',
            ),
      ),
    );
    await page.screenshot({ path: await captureTo('downloads-paused.png') });
  });
});
