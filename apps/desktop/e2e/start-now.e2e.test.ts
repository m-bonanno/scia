import { randomBytes } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DownloadStatus } from '@scia/core';
import { startRangeServer } from '@scia/server/testing/range-server.ts';
import type { Page } from 'playwright-core';
import { describe, expect, it } from 'vitest';
import { downloadsOf, paste, type Profile, rowOf, until, useRun } from './scia.ts';

const MIB = 1024 * 1024;

// "Downloads at once" at 1, as the engine keeps it, before the app starts.
async function oneAtOnce(profile: Profile): Promise<void> {
  await mkdir(join(profile.path, 'engine'), { recursive: true });
  await writeFile(
    join(profile.path, 'engine', 'state.json'),
    JSON.stringify({
      version: 1,
      settings: {
        maxConcurrentDownloads: 1,
        connectionsPerDownload: 4,
        downloadDirectory: profile.downloads,
      },
      downloads: [],
    }),
  );
}

async function statusOf(page: Page, id: string): Promise<DownloadStatus | undefined> {
  return (await downloadsOf(page)).find((download) => download.id === id)?.status;
}

// Each download's name and status, said by a wait that ran out.
async function statusesOf(page: Page): Promise<string> {
  return (await downloadsOf(page))
    .map((download) => `${download.fileName}: ${download.status}`)
    .join(', ');
}

describe('a queued download started now (#492)', () => {
  const run = useRun();

  it('starts the queued download in the place of the running one, and both complete whole', async () => {
    const profile = await run.profile();
    await oneAtOnce(profile);
    // Each host sends part of each range, then holds it until the spec lets it go: the first
    // download is still running when the second is started, however slow the runner.
    const first = randomBytes(4 * MIB + 7);
    const second = randomBytes(4 * MIB + 11);
    const firstHost = run.keep(
      await startRangeServer({ body: first, fileName: 'first.bin', holdAfterBytes: 256 * 1024 }),
    );
    const secondHost = run.keep(
      await startRangeServer({ body: second, fileName: 'second.bin', holdAfterBytes: 256 * 1024 }),
    );
    const { page } = await run.launch(profile);

    await paste(page, firstHost.url);
    await until(async () =>
      (await downloadsOf(page)).some(
        (download) =>
          download.fileName === 'first.bin' &&
          download.status === DownloadStatus.Downloading &&
          download.downloadedBytes > 0,
      ),
    );
    const [running] = await downloadsOf(page);
    await paste(page, secondHost.url);
    // A queued download has not asked its host yet: its row shows the name its link gives.
    await until(async () => (await downloadsOf(page)).length === 2);
    const waiting = (await downloadsOf(page)).find((download) => download.id !== running?.id);
    if (running === undefined || waiting?.status !== DownloadStatus.Queued) {
      throw new Error(`Not one running and one queued: ${await statusesOf(page)}`);
    }
    const queued = rowOf(page, waiting.fileName);
    await queued.getByText('Queued').waitFor();

    // The most downloads seen running at once, read from the engine from the press to the end.
    let most = 0;
    const done = new AbortController();
    // A read that fails ends the watch: the spec has failed already, and the app is closing.
    const watched = (async () => {
      while (!done.signal.aborted) {
        const running = (await downloadsOf(page)).filter(
          (download) => download.status === DownloadStatus.Downloading,
        );
        most = Math.max(most, running.length);
      }
    })().catch(() => undefined);

    await queued.getByRole('button', { name: 'Start now' }).click();
    await until(
      async () =>
        (await statusOf(page, waiting.id)) === DownloadStatus.Downloading &&
        (await statusOf(page, running.id)) === DownloadStatus.Queued,
    ).catch(async (error: unknown) => {
      throw new Error(`Not sent back: ${await statusesOf(page)}`, { cause: error });
    });
    // The download sent back keeps its bytes.
    const kept = (await downloadsOf(page)).find((download) => download.id === running.id);
    expect(kept?.downloadedBytes).toBeGreaterThan(0);

    secondHost.release();
    firstHost.release();
    await until(
      async () =>
        (await statusOf(page, running.id)) === DownloadStatus.Completed &&
        (await statusOf(page, waiting.id)) === DownloadStatus.Completed,
    );
    done.abort();
    await watched;

    expect(most).toBe(1);
    expect(Buffer.compare(await readFile(join(profile.downloads, 'first.bin')), first)).toBe(0);
    expect(Buffer.compare(await readFile(join(profile.downloads, 'second.bin')), second)).toBe(0);
  });
});
