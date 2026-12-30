import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DownloadFailure, DownloadStatus } from '@scia/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DownloadManager } from './download-manager.ts';
import { HttpSource } from './http-source.ts';
import { JsonStateStore } from './state-store.ts';
import { EVERY_STEP } from './testing/growth.ts';
import {
  type RangeServer,
  type RangeServerOptions,
  startRangeServer,
} from './testing/range-server.ts';
import { scratchFolder, silentLogger, until } from './testing/scratch.ts';

const MIB = 1024 * 1024;
// Four files in turn, a second and a half of an idle computer: nothing here asserts how long (#814).
const SLOW_RUNNER_MS = 40_000;

const source = new HttpSource('scia-test');
let folder: Awaited<ReturnType<typeof scratchFolder>>;
let servers: RangeServer[];
let manager: DownloadManager | undefined;
let failed: string[];

beforeEach(async () => {
  folder = await scratchFolder();
  servers = [];
  failed = [];
});
afterEach(async () => {
  await manager?.close();
  manager = undefined;
  await Promise.all(servers.map((server) => server.close()));
  await folder.remove();
});

async function host(options: Partial<RangeServerOptions> & { body: Buffer }) {
  const server = await startRangeServer(options);
  servers.push(server);
  return server;
}
async function open(retryDelayMs = () => 1) {
  manager = await DownloadManager.open({
    source,
    store: new JsonStateStore(join(folder.path, 'data', 'state.json')),
    defaultDirectory: join(folder.path, 'downloads'),
    logger: { ...silentLogger, warn: (event) => failed.push(event) },
    retryDelayMs,
    growthRule: EVERY_STEP,
  });
  return manager;
}
const statusOf = (downloads: DownloadManager, id: string) => downloads.find(id).status;

// As a server of Bunkr's files is: it sends two bodies at once, whatever the files, and answers a
// 503 to any other request.
describe('downloads of a host that takes few connections at once (#579)', () => {
  it('downloads them all, the ones refused after the one under way', async () => {
    const body = randomBytes(4 * MIB + 7);
    // Few pieces: a wait of a few ms between them is about 15 ms on Windows (#814).
    const slowly = { chunkBytes: 128 * 1024, chunkDelayMs: 4 };
    const server = await host({ body, fileName: 'Film.mkv', atOnce: 2, ...slowly });
    const downloads = await open();
    const added = downloads.add({
      urls: [1, 2, 3, 4].map((n) => `${server.url}?file=${String(n)}`),
    });
    await until(
      () => added.every(({ id }) => statusOf(downloads, id) === DownloadStatus.Completed),
      SLOW_RUNNER_MS,
    );

    expect(failed).toEqual([]);
    for (const { id } of added) {
      const { directory, fileName } = downloads.find(id);
      expect(Buffer.compare(await readFile(join(directory, fileName)), body)).toBe(0);
    }
  }, 45_000);

  it('has the next ones wait for each other after one that came with connections refused, alone', async () => {
    const body = randomBytes(4 * MIB + 7);
    // Held, so that its connections are open together however slow the machine (#814).
    const server = await host({ body, atOnce: 2, holdAfterBytes: 64 * 1024 });
    const downloads = await open();
    const [alone] = downloads.add({ urls: [`${server.url}?file=1`] });
    // What the file is, the two it sends and one it refuses.
    await until(() => server.ranges.length >= 4);
    const [refused] = downloads.add({ urls: [`${server.url}?file=2`] });
    await until(() => statusOf(downloads, refused!.id) === DownloadStatus.Queued);
    await downloads.remove(refused!.id);
    server.release();
    await until(() => statusOf(downloads, alone!.id) === DownloadStatus.Completed);

    const next = downloads.add({ urls: [5, 6].map((n) => `${server.url}?file=${String(n)}`) });
    expect(next.map(({ id }) => statusOf(downloads, id)).sort()).toEqual([
      DownloadStatus.Downloading,
      DownloadStatus.Queued,
    ]);
  });

  it('holds back no download of another host', async () => {
    const full = await host({ body: randomBytes(4 * MIB), atOnce: 1, holdAfterBytes: 64 * 1024 });
    const other = await host({ body: randomBytes(MIB), fileName: 'other.bin' });
    const downloads = await open();
    const both = downloads.add({ urls: [`${full.url}?a`, `${full.url}?b`] });
    await until(() => both.some(({ id }) => statusOf(downloads, id) === DownloadStatus.Queued));

    const [third] = downloads.add({ urls: [other.url] });
    await until(() => statusOf(downloads, third!.id) === DownloadStatus.Completed);

    expect(both.map(({ id }) => statusOf(downloads, id)).sort()).toEqual([
      DownloadStatus.Downloading,
      DownloadStatus.Queued,
    ]);
    full.release();
  });

  it('starts them together again once one came with no connection refused', async () => {
    const server = await host({ body: randomBytes(MIB), holdAfterBytes: 64 * 1024 });
    const link = (name: string) => `${server.url}?${name}`;
    // One link the host answers with a 503 whatever happens: the host itself is not busy.
    await (await fetch(link('dead'), { headers: { range: 'bytes=0-0' } })).arrayBuffer();
    server.expireLinks(503);
    const downloads = await open();
    const [first] = downloads.add({ urls: [link('first')] });
    const [dead] = downloads.add({ urls: [link('dead')] });
    await until(() => statusOf(downloads, dead!.id) === DownloadStatus.Queued);

    server.release();
    await until(() => statusOf(downloads, first!.id) === DownloadStatus.Completed);
    await until(() => statusOf(downloads, dead!.id) === DownloadStatus.Failed);

    const both = downloads.add({ urls: [link('second'), link('third')] });
    expect(both.map(({ id }) => statusOf(downloads, id))).toEqual([
      DownloadStatus.Downloading,
      DownloadStatus.Downloading,
    ]);
  });

  it('fails a download refused with none other of its host under way', async () => {
    const full = await host({ body: randomBytes(MIB), status: 503 });
    const downloads = await open();

    const [added] = downloads.add({ urls: [full.url] });
    await until(() => statusOf(downloads, added!.id) === DownloadStatus.Failed);

    expect(downloads.find(added!.id)).toMatchObject({
      failure: DownloadFailure.HttpStatus,
      failureStatus: 503,
    });
  });
});

// Scia's own waits last a moment here: only a host's word makes a wait of a second (#656).
describe('a busy host that says when to come back', () => {
  it.each([
    ['what the file is', {}],
    // Its one connection is refused, and asks again: none is added before it is served.
    ['its ranges', { firstByteWhileBusy: true }],
    ['the file in one piece', { firstByteWhileBusy: true, ranges: false }],
  ])('is asked again then for %s, and the file comes whole', async (_, refusing) => {
    const body = randomBytes(2 * MIB + 3);
    const server = await host({ body, busyForMs: 900, retryAfter: '1', ...refusing });
    const downloads = await open();

    const [added] = downloads.add({ urls: [server.url] });
    await until(() => statusOf(downloads, added!.id) !== DownloadStatus.Downloading);

    const { status, directory, fileName } = downloads.find(added!.id);
    expect(status).toBe(DownloadStatus.Completed);
    expect(Buffer.compare(await readFile(join(directory, fileName)), body)).toBe(0);
  });

  it('is not waited for by a download it goes on serving', async () => {
    const body = randomBytes(6 * MIB + 7);
    const server = await host({ body, atOnce: 1, chunkDelayMs: 2, retryAfter: '50' });
    const downloads = await open(() => 50);

    const [added] = downloads.add({ urls: [server.url] });
    await until(() => statusOf(downloads, added!.id) !== DownloadStatus.Downloading);

    const { status, directory, fileName } = downloads.find(added!.id);
    expect(status).toBe(DownloadStatus.Completed);
    expect(Buffer.compare(await readFile(join(directory, fileName)), body)).toBe(0);
  });

  it('lets go of a download paused while it waits', async () => {
    const server = await host({ body: randomBytes(MIB), busyForMs: 60_000, retryAfter: '50' });
    // Scia's own wait is asked for as each wait begins: the second is the host's.
    let waits = 0;
    const downloads = await open(() => (waits += 1));
    const [added] = downloads.add({ urls: [server.url] });
    await until(() => waits === 2);

    await downloads.pause(added!.id);

    expect(statusOf(downloads, added!.id)).toBe(DownloadStatus.Paused);
    expect(server.asked).toHaveLength(2);
  });
});
