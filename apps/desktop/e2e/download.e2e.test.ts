import { randomBytes } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { API_PREFIX, ApiErrorCode, MAX_URLS_PER_REQUEST } from '@scia/contracts';
import { DownloadStatus } from '@scia/core';
import { startRangeServer } from '@scia/server/testing/range-server.ts';
import { sparseFlagOf } from '@scia/server/testing/scratch.ts';
import type { Locator } from 'playwright-core';
import { describe, expect, it } from 'vitest';
import { allCompleted, downloadsOf, drawnCompleted, paste, rowOf, until, useRun } from './scia.ts';
import { captureTo, noticesIn, viewportOf } from './under-notices.ts';

describe('the real app downloads', () => {
  const run = useRun();

  it('starts, and its engine serves the page on the port it took', async () => {
    const profile = await run.profile();

    const scia = await run.launch(profile);

    const log = await profile.log();
    expect(log).toContain('engine_ready');
    expect(log).not.toMatch(/\[error\]/);
    expect(scia.origin).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
  });

  it('fetches a pasted link over several connections, byte for byte', async () => {
    const profile = await run.profile();
    // A host that holds each connection to a speed: only there, and with more than five seconds
    // left, does Scia open a second one (#870).
    const body = randomBytes(24 * 1024 * 1024);
    const host = run.keep(
      await startRangeServer({
        body,
        fileName: 'sample.bin',
        chunkBytes: 64 * 1024,
        chunkDelayMs: 50,
      }),
    );
    const scia = await run.launch(profile);

    await paste(scia.page, host.url);

    await rowOf(scia.page, 'sample.bin')
      .getByRole('button', { name: 'Show in folder' })
      .waitFor({ timeout: 30_000 });
    const written = await readFile(join(profile.downloads, 'sample.bin'));
    expect(Buffer.compare(written, body)).toBe(0);
    // A text trimmed to its letters loses their top where what is past its end is hidden (#771).
    const cutAtTheTop = await scia.page.evaluate(() =>
      [...document.querySelectorAll('body *')]
        .filter((element) => {
          const style = getComputedStyle(element);
          return (
            element.textContent !== '' &&
            style.overflowY !== 'visible' &&
            style.getPropertyValue('text-box-trim') !== 'none'
          );
        })
        .map((element) => element.textContent),
    );
    expect(cutAtTheTop).toEqual([]);
    // Besides the probe of the first byte, the host was asked for more than one range.
    const ranges = host.ranges.filter((range) => range !== undefined && range !== 'bytes=0-0');
    expect(ranges.length).toBeGreaterThan(1);
  });

  it('says that a link opened a web page, and saves nothing under the name of the file (#851)', async () => {
    const profile = await run.profile();
    const host = run.keep(
      await startRangeServer({
        body: Buffer.from('<!doctype html><title>Too many downloads</title>'),
        contentType: 'text/html',
        fileName: 'film.mkv',
      }),
    );
    const { page } = await run.launch(profile);

    await paste(page, new URL('film.mkv', host.url).href);

    const row = rowOf(page, 'film.mkv');
    // yt-dlp reads the page before it is given up on.
    await row
      .getByText(
        'This link opened a web page, not the file. Open the link in your browser to see why.',
      )
      .waitFor({ timeout: 60_000 });
    expect(await row.getByRole('button', { name: 'Retry' }).count()).toBe(1);
    expect(await readdir(profile.downloads).catch(() => [])).toEqual([]);
  });

  it('gives the focus back to the field at Enter on its "Download", which that press disables', async () => {
    const host = run.keep(await startRangeServer({ body: randomBytes(64 * 1024) }));
    const { page } = await run.launch(await run.profile());
    const field = page.getByRole('textbox', { name: 'Links to download' });
    await field.fill(host.url);

    await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');

    await until(async () => (await field.inputValue()) === '');
    expect(await field.evaluate((each) => each === document.activeElement)).toBe(true);
  });

  it('takes every completed download off the list at the second press of "Clear completed", keeping the files (#215)', async () => {
    const profile = await run.profile();
    const first = randomBytes(1024 * 1024);
    const second = randomBytes(1024 * 1024);
    const one = run.keep(await startRangeServer({ body: first, fileName: 'one.bin' }));
    const two = run.keep(await startRangeServer({ body: second, fileName: 'two.bin' }));
    // Still on its way as it is paused.
    const slow = run.keep(
      await startRangeServer({
        body: randomBytes(8 * 1024 * 1024),
        fileName: 'slow.bin',
        holdAfterBytes: 256 * 1024,
      }),
    );
    const { page } = await run.launch(profile);
    await paste(page, one.url, two.url, slow.url);
    await until(async () =>
      (await downloadsOf(page)).some(
        (download) => download.fileName === 'slow.bin' && download.downloadedBytes > 0,
      ),
    );
    await rowOf(page, 'slow.bin').getByRole('button', { name: 'Pause' }).click();
    await until(async () => {
      const statuses = (await downloadsOf(page)).map((download) => download.status).sort();
      return (
        JSON.stringify(statuses) ===
        JSON.stringify(
          [DownloadStatus.Completed, DownloadStatus.Completed, DownloadStatus.Paused].sort(),
        )
      );
    });

    const clear = page.getByRole('button', { name: 'Clear completed' });
    await clear.focus();
    await page.keyboard.press('Enter');
    await page.getByRole('button', { name: 'Clear 2 completed' }).waitFor();
    expect((await downloadsOf(page)).length).toBe(3);
    await page.keyboard.press('Enter');

    await page.getByRole('button', { name: /^Clear/ }).waitFor({ state: 'detached' });
    const left = await downloadsOf(page);
    expect(left.map((download) => [download.fileName, download.status])).toEqual([
      ['slow.bin', DownloadStatus.Paused],
    ]);
    await rowOf(page, 'one.bin').waitFor({ state: 'detached' });
    expect(await rowOf(page, 'slow.bin').count()).toBe(1);
    expect(Buffer.compare(await readFile(join(profile.downloads, 'one.bin')), first)).toBe(0);
    expect(Buffer.compare(await readFile(join(profile.downloads, 'two.bin')), second)).toBe(0);
    // The focus it held goes to the filter in use, beside it.
    expect(
      await page
        .getByRole('button', { name: /^All/ })
        .evaluate((tab) => tab === document.activeElement),
    ).toBe(true);
  });

  it('asks in place: "Clear completed" keeps its box at the first press, and in the smallest window opens over its line, which stays one (#215, #534)', async () => {
    const profile = await run.profile();
    const one = run.keep(
      await startRangeServer({ body: randomBytes(1024 * 1024), fileName: 'report.pdf' }),
    );
    const two = run.keep(
      await startRangeServer({ body: randomBytes(1024 * 1024), fileName: 'photos.zip' }),
    );
    const scia = await run.launch(profile);
    const { page } = scia;
    await paste(page, one.url, two.url);
    await until(() => allCompleted(page));
    await until(async () => (await drawnCompleted(page)) === 2);
    const clear = page.getByRole('button', { name: 'Clear completed' });
    const question = page.getByRole('button', { name: 'Clear 2 completed' });

    // The question, which nobody had seen, in both variants, the pointer away from it.
    for (const variant of ['dark', 'light'] as const) {
      await scia.app.evaluate(({ nativeTheme }, source) => {
        nativeTheme.themeSource = source;
      }, variant);
      await clear.click();
      await question.waitFor();
      await page.mouse.move(1, 1);
      await until(() =>
        page.evaluate(
          (scheme) =>
            matchMedia(`(prefers-color-scheme: ${scheme})`).matches &&
            document.getAnimations().length === 0,
          variant,
        ),
      );
      const name = `clear-completed-question${variant === 'dark' ? '' : '-light'}.png`;
      await page.screenshot({ path: await captureTo(name) });
      // The focus leaves it, and it is its word again.
      await page.keyboard.press('Tab');
      await clear.waitFor();
    }

    // How wide the button is for its question, measured in the button, whatever it is made of, so in
    // the letters, the weight and the figures it draws.
    const questionWidth = () =>
      clear.evaluate((button) => {
        const style = getComputedStyle(button);
        const probe = document.createElement('span');
        probe.style.whiteSpace = 'nowrap';
        probe.style.position = 'absolute';
        probe.textContent = 'Clear 2 completed';
        button.append(probe);
        const words = probe.getBoundingClientRect().width;
        probe.remove();
        // Its icon stands before either word.
        const icon = button.querySelector('svg')?.getBoundingClientRect().width ?? 0;
        return (
          words +
          parseFloat(style.paddingLeft) +
          parseFloat(style.paddingRight) +
          parseFloat(style.borderLeftWidth) +
          parseFloat(style.borderRightWidth) +
          icon +
          parseFloat(style.columnGap)
        );
      });
    // What the button draws: its width, whether each of its two words is seen, how high each is,
    // and the figures of the question.
    const drawn = (button: Locator) =>
      button.evaluate((element) => {
        const spans = (text: string) =>
          [...element.querySelectorAll('span')].filter(
            (span) => span.children.length === 0 && span.textContent === text,
          );
        const seen = (text: string) => spans(text).map((span) => getComputedStyle(span).visibility);
        return {
          width: element.getBoundingClientRect().width,
          word: seen('Clear completed'),
          question: seen('Clear 2 completed'),
          tops: ['Clear completed', 'Clear 2 completed'].flatMap((text) =>
            spans(text).map((span) => Math.round(span.getBoundingClientRect().top)),
          ),
          figures: spans('Clear 2 completed').map(
            (span) => getComputedStyle(span).fontVariantNumeric,
          ),
        };
      });
    await viewportOf(page, 1040, 720);
    const forQuestion = await questionWidth();
    await clear.focus();
    const atRest = await clear.boundingBox();
    const rest = await drawn(clear);
    await page.keyboard.press('Enter');
    await question.waitFor();
    const asking = await question.boundingBox();
    const asked = await drawn(question);
    // Each hold in turn, so that a line taken away fails at its own: the box at the press first;
    // then the box at rest, the question's own width; the two words in one place, not one under the
    // other; at rest the word seen and the question not; while it asks, the other way round; and
    // the question's figures, of one width.
    const numbers = JSON.stringify({ atRest, asking, rest, asked, forQuestion });
    expect(asking, numbers).toEqual(atRest);
    expect(Math.abs(rest.width - forQuestion), numbers).toBeLessThanOrEqual(1);
    expect(rest.tops, numbers).toEqual([rest.tops[0], rest.tops[0]]);
    expect({ word: rest.word, question: rest.question }, numbers).toEqual({
      word: ['visible'],
      question: ['hidden'],
    });
    expect({ word: asked.word, question: asked.question }, numbers).toEqual({
      word: ['hidden'],
      question: ['visible'],
    });
    expect(rest.figures, numbers).toEqual(['tabular-nums']);

    // At the window's smallest it is an icon until it asks (#534): the question opens to its right,
    // over what is there, and nothing else moves. The line is one line all along.
    await page.keyboard.press('Tab');
    await clear.waitFor();
    await viewportOf(page, 640, 480);
    const line = () =>
      page.evaluate(() => {
        const filters = document.querySelector('[role="group"][aria-label="Filter downloads"]');
        const kind = document.querySelector('[aria-label^="Kind: "]');
        const list = document.querySelector('[role="treegrid"]');
        return {
          filters: filters?.getBoundingClientRect().top,
          kind: kind?.getBoundingClientRect().top,
          list: list?.getBoundingClientRect().top,
        };
      });
    const before = await line();
    const icon = await clear.boundingBox();
    // ViraUI's own padding around the icon alone, and no word.
    expect(icon?.width).toBeLessThan(40);
    expect(before.kind).toBe(before.filters);
    await clear.click();
    await question.waitFor();
    const open = await question.boundingBox();
    expect([open?.x, open?.y]).toEqual([icon?.x, icon?.y]);
    expect(await line()).toEqual(before);
    // Inside the page, whose title bar follows the real window and not the size emulated.
    expect((open?.x ?? 0) + (open?.width ?? 0)).toBeLessThanOrEqual(640);
  });

  // The engine takes at most MAX_URLS_PER_REQUEST links in one request (#142): the page sends a
  // paste of more in batches, and "Download 201 files" adds 201 downloads.
  it('adds every link of a paste larger than one request holds', async () => {
    const profile = await run.profile();
    const host = run.keep(
      await startRangeServer({ body: randomBytes(64 * 1024), fileName: 'sample.bin' }),
    );
    const { page } = await run.launch(profile);
    const links = Array.from(
      { length: MAX_URLS_PER_REQUEST + 1 },
      (_, n) => `${host.url}?copy=${String(n)}`,
    );
    const field = page.getByRole('textbox', { name: 'Links to download' });

    await field.fill(links.join('\n'));
    await page.getByRole('button', { name: `Download ${String(links.length)} files` }).click();

    await until(async () => (await field.inputValue()) === '');
    const added = (await downloadsOf(page)).map((download) => download.url);
    expect([...added].sort()).toEqual([...links].sort());
    expect(await field.getAttribute('aria-invalid')).toBeNull();
  });

  // An answer the engine cannot be made to give, given in its place on the page's road
  // (docs/development/testing.md, "E2E"): no known cause makes it refuse what the page sends.
  it('says under the field what the engine did not take of the links sent from it', async () => {
    const profile = await run.profile();
    const { page } = await run.launch(profile);
    await page.route(`**${API_PREFIX}/downloads`, async (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      return route.fulfill({
        status: 400,
        contentType: 'application/json',
        body: JSON.stringify({ error: { code: ApiErrorCode.InvalidRequest, message: 'refused' } }),
      });
    });
    const field = page.getByRole('textbox', { name: 'Links to download' });

    await paste(page, 'http://127.0.0.1/a.zip');

    await until(async () => (await field.getAttribute('aria-invalid')) === 'true');
    const described = await field.evaluate(
      (element) =>
        document.getElementById(element.getAttribute('aria-describedby') ?? '')?.textContent,
    );
    expect(described).toBe('Scia’s engine did not take this link.');
    expect(await field.inputValue()).toBe('http://127.0.0.1/a.zip');
    expect(await noticesIn(page).count()).toBe(0);
  });

  it.runIf(process.platform === 'win32')(
    "makes the part file of a download sparse with the system's own fsutil, so that a large file starts at once (#182)",
    async () => {
      const profile = await run.profile();
      const body = randomBytes(4 * 1024 * 1024);
      const host = run.keep(
        await startRangeServer({ body, fileName: 'sample.bin', holdAfterBytes: 256 * 1024 }),
      );
      const scia = await run.launch(profile);
      await paste(scia.page, host.url);
      await until(async () =>
        (await downloadsOf(scia.page)).some((download) => download.downloadedBytes > 0),
      );

      await rowOf(scia.page, 'sample.bin').getByRole('button', { name: 'Pause' }).click();
      await until(async () =>
        (await downloadsOf(scia.page)).every(
          (download) => download.status === DownloadStatus.Paused,
        ),
      );

      // fsutil answers in the system's words: the part file's answer is told from a dense file's.
      const dense = join(profile.path, 'dense.bin');
      await writeFile(dense, body);
      expect(sparseFlagOf(join(profile.downloads, 'sample.bin.scia'))).not.toBe(
        sparseFlagOf(dense),
      );
      expect(await profile.log()).not.toContain('part_file_not_sparse');
    },
  );
});
