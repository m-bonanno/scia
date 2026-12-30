import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DownloadStatus } from '@scia/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DownloadManager, ManagerRefusal } from './download-manager.ts';
import { HttpSource } from './http-source.ts';
import { type DownloadRecord, JsonStateStore } from './state-store.ts';
import { EVERY_STEP } from './testing/growth.ts';
import { type RangeServer, startRangeServer } from './testing/range-server.ts';
import { scratchFolder, silentLogger, until } from './testing/scratch.ts';

const MIB = 1024 * 1024;
// Each connection sends half a MiB, then waits for `release()`: a download stays running, with
// bytes on the disk, however slow the machine (#311).
const HELD = { holdAfterBytes: 512 * 1024 } as const;

describe('a queued download started now (#492)', () => {
  const source = new HttpSource('scia-test');
  let folder: Awaited<ReturnType<typeof scratchFolder>>;
  let servers: RangeServer[];
  let manager: DownloadManager | undefined;
  let stopWatching: (() => void) | undefined;

  beforeEach(async () => {
    folder = await scratchFolder();
    servers = [];
  });
  afterEach(async () => {
    stopWatching?.();
    stopWatching = undefined;
    await manager?.close();
    manager = undefined;
    await Promise.all(servers.map((server) => server.close()));
    await folder.remove();
  });

  const statePath = () => join(folder.path, 'data', 'state.json');
  const downloadsFolder = () => join(folder.path, 'downloads');

  // Queued downloads, in this order, each on a host of its own that holds it unfinished, under a
  // limit of `max`: the queue starts the first `max` of them, in the list's order.
  async function queued(ids: readonly string[], max: number) {
    const hosts = new Map<string, RangeServer>();
    const bodies = new Map<string, Buffer>();
    for (const id of ids) {
      const body = randomBytes(4 * MIB + 7);
      const server = await startRangeServer({ body, fileName: `${id}.bin`, ...HELD });
      servers.push(server);
      hosts.set(id, server);
      bodies.set(id, body);
    }
    const record = (id: string): DownloadRecord => ({
      id,
      url: hosts.get(id)!.url,
      referrer: null,
      directory: downloadsFolder(),
      fileName: `${id}.bin`,
      title: null,
      named: false,
      status: DownloadStatus.Queued,
      totalBytes: null,
      resumable: false,
      validator: null,
      segments: [],
      downloadedBytes: 0,
      failure: null,
      failureStatus: null,
      via: null,
      unlockedUrl: null,
      video: null,
      fromPage: false,
      joinRefused: false,
      webmJoinRefused: false,
      streamJoinRefused: false,
      timeline: null,
      nameKept: false,
      group: null,
      postItem: null,
      accountMagnet: null,
      createdAt: '2026-12-08T10:00:00.000Z',
      completedAt: null,
      unmarked: false,
      speedLimitBytesPerSecond: null,
    });
    await new JsonStateStore(statePath()).save({
      version: 1,
      settings: {
        maxConcurrentDownloads: max,
        connectionsPerDownload: 4,
        downloadDirectory: downloadsFolder(),
        speedLimitBytesPerSecond: null,
        theme: 'black-tie',
        font: 'oxanium',
        betaUpdates: false,
        watchClipboard: false,
        windowClose: 'ask',
      },
      downloads: ids.map(record),
      magnets: [],
      bundles: [],
      groups: [],
      paused: false,
    });
    manager = await DownloadManager.open({
      source,
      store: new JsonStateStore(statePath()),
      defaultDirectory: downloadsFolder(),
      logger: silentLogger,
      retryDelayMs: () => 1,
      growthRule: EVERY_STEP,
    });
    const downloads = manager;
    const host = (id: string) => hosts.get(id)!;
    const body = (id: string) => bodies.get(id)!;
    return { downloads, host, body };
  }

  const statusOf = (downloads: DownloadManager, id: string) => downloads.find(id).status;
  const running = (downloads: DownloadManager) =>
    downloads
      .snapshot()
      .downloads.filter((download) => download.status === DownloadStatus.Downloading)
      .map((download) => download.id);
  const hasBytes = (downloads: DownloadManager, id: string) =>
    downloads.find(id).downloadedBytes > 0;

  // The most downloads seen running at once, read at every turn of the event loop from now on: a
  // download that ran beside the limit's would be seen.
  function mostRunning(downloads: DownloadManager): () => number {
    let most = 0;
    let watching = true;
    const look = () => {
      if (!watching) return;
      most = Math.max(most, running(downloads).length);
      setImmediate(look);
    };
    look();
    stopWatching = () => {
      watching = false;
    };
    return () => most;
  }

  async function completedAsTheirHosts(
    queue: Awaited<ReturnType<typeof queued>>,
    ids: readonly string[],
  ): Promise<void> {
    for (const id of ids) queue.host(id).release();
    await until(() =>
      ids.every((id) => statusOf(queue.downloads, id) === DownloadStatus.Completed),
    );
    for (const id of ids) {
      const written = await readFile(join(downloadsFolder(), `${id}.bin`));
      expect(Buffer.compare(written, queue.body(id))).toBe(0);
    }
  }

  it('sends back the download running, keeping its bytes, and both complete', async () => {
    const queue = await queued(['a', 'b'], 1);
    const { downloads } = queue;
    await until(() => hasBytes(downloads, 'a'));
    const most = mostRunning(downloads);

    const answer = await downloads.startNow('b');

    expect(answer).toEqual({ count: 1, sentBack: ['a'] });
    expect(statusOf(downloads, 'a')).toBe(DownloadStatus.Queued);
    expect(statusOf(downloads, 'b')).toBe(DownloadStatus.Downloading);
    const kept = downloads.find('a').downloadedBytes;
    expect(kept).toBeGreaterThan(0);
    await completedAsTheirHosts(queue, ['a', 'b']);
    expect(most()).toBe(1);
    // Its bytes were kept: past the probe of its first byte, no range of its second run asks for its
    // file's start again.
    const fromTheStart = queue
      .host('a')
      .ranges.filter((range) => range !== 'bytes=0-0' && range?.startsWith('bytes=0-') === true);
    expect(fromTheStart).toHaveLength(1);
  });

  it('sends back the download started most recently, not the first in the list', async () => {
    const { downloads } = await queued(['a', 'b', 'c'], 1);
    await until(() => hasBytes(downloads, 'a'));
    // `b` starts in `a`'s place, and `a`, at the queue's head, takes the place made next: `a` is
    // first in the list, and started last.
    await downloads.startNow('b');
    downloads.updateSettings({ maxConcurrentDownloads: 2 });
    await until(() => statusOf(downloads, 'a') === DownloadStatus.Downloading);

    expect(await downloads.startNow('c')).toEqual({ count: 1, sentBack: ['a'] });
    expect(running(downloads).sort()).toEqual(['b', 'c']);
  });

  it('sends back, at a second press, the download a first one started', async () => {
    const { downloads } = await queued(['a', 'b', 'c'], 1);
    await until(() => hasBytes(downloads, 'a'));

    await downloads.startNow('b');

    expect(await downloads.startNow('c')).toEqual({ count: 1, sentBack: ['b'] });
    // The last sent back is first at the head.
    downloads.updateSettings({ maxConcurrentDownloads: 2 });
    await until(() => running(downloads).length === 2);
    expect(running(downloads).sort()).toEqual(['b', 'c']);
  });

  it('takes two presses one after the other, the second choosing once the first has started', async () => {
    const { downloads } = await queued(['a', 'b', 'c'], 1);
    await until(() => hasBytes(downloads, 'a'));

    const [first, second] = await Promise.all([downloads.startNow('b'), downloads.startNow('c')]);

    expect(first).toEqual({ count: 1, sentBack: ['a'] });
    expect(second).toEqual({ count: 1, sentBack: ['b'] });
    expect(running(downloads)).toEqual(['c']);
  });

  it('starts a sent-back download before one queued earlier in the list', async () => {
    const queue = await queued(['a', 'b', 'c', 'd'], 1);
    const { downloads } = queue;
    await until(() => hasBytes(downloads, 'a'));
    await downloads.startNow('d');

    queue.host('d').release();
    await until(() => statusOf(downloads, 'd') === DownloadStatus.Completed);

    await until(() => running(downloads).length === 1);
    expect(running(downloads)).toEqual(['a']);
    expect(statusOf(downloads, 'b')).toBe(DownloadStatus.Queued);
  });

  it('starts the first listed queued download, keeps the others in their place, and sends back none it lists', async () => {
    const { downloads } = await queued(['a', 'b', 'c', 'd'], 2);
    await until(() => hasBytes(downloads, 'a') && hasBytes(downloads, 'b'));

    // `a` runs and is listed: it stays. Of `c` and `d`, one place is made, by `b`.
    expect(await downloads.startNowMany(['d', 'a', 'c'])).toEqual({ count: 1, sentBack: ['b'] });
    expect(running(downloads).sort()).toEqual(['a', 'c']);
    expect(statusOf(downloads, 'd')).toBe(DownloadStatus.Queued);
  });

  it('starts nothing, and sends nothing back, for downloads that are not queued', async () => {
    const { downloads } = await queued(['a', 'b'], 1);
    await until(() => hasBytes(downloads, 'a'));
    await downloads.pause('b');

    expect(await downloads.startNowMany(['a', 'b', 'unknown'])).toEqual({ count: 0, sentBack: [] });
    expect(running(downloads)).toEqual(['a']);
  });

  it('refuses one download that is not queued, and one it does not know', async () => {
    const { downloads } = await queued(['a', 'b'], 1);
    await until(() => hasBytes(downloads, 'a'));

    await expect(downloads.startNow('a')).rejects.toMatchObject({
      refusal: ManagerRefusal.Conflict,
    });
    await expect(downloads.startNow('unknown')).rejects.toMatchObject({
      refusal: ManagerRefusal.NotFound,
    });
  });

  it('sends back as many as the limit asks once it was lowered while they ran', async () => {
    const { downloads } = await queued(['a', 'b', 'c'], 2);
    await until(() => hasBytes(downloads, 'a') && hasBytes(downloads, 'b'));
    downloads.updateSettings({ maxConcurrentDownloads: 1 });

    expect(await downloads.startNow('c')).toEqual({ count: 1, sentBack: ['b', 'a'] });
    expect(running(downloads)).toEqual(['c']);
  });

  it('never starts a queued download beside its own run still stopping', async () => {
    const { downloads } = await queued(['a', 'b'], 1);
    await until(() => hasBytes(downloads, 'a'));

    // A list's pause says Paused before `a` stops, and a resume queues it again meanwhile (#462).
    const pausing = downloads.pauseMany(['a']);
    downloads.resume('a');
    const answer = await downloads.startNow('a');
    await pausing;

    expect(answer.count).toBe(0);
    await until(() => running(downloads).length === 1);
    expect(running(downloads)).toEqual(['a']);
  });

  it("counts a place held by a run a list's pause is still stopping", async () => {
    const { downloads } = await queued(['a', 'b'], 1);
    await until(() => hasBytes(downloads, 'a'));
    const most = mostRunning(downloads);

    // `a` says Paused at once, and runs until its stop ends.
    const pausing = downloads.pauseMany(['a']);
    const answer = await downloads.startNow('b');
    await pausing;

    expect(answer).toEqual({ count: 0, sentBack: [] });
    await until(() => running(downloads).length === 1);
    expect(running(downloads)).toEqual(['b']);
    expect(most()).toBe(1);
  });

  it('starts nothing when everything is paused while it makes room (#648)', async () => {
    const { downloads } = await queued(['a', 'b'], 1);
    await until(() => hasBytes(downloads, 'a'));

    const starting = downloads.startNow('b');
    await downloads.pauseAll();

    expect((await starting).count).toBe(0);
    expect(running(downloads)).toEqual([]);
    expect(['a', 'b'].map((id) => statusOf(downloads, id))).toEqual([
      DownloadStatus.Paused,
      DownloadStatus.Paused,
    ]);
  });

  it('lets a pause of a download being sent back win', async () => {
    const { downloads } = await queued(['a', 'b'], 1);
    await until(() => hasBytes(downloads, 'a'));

    const starting = downloads.startNow('b');
    await downloads.pause('a');
    await starting;

    expect(statusOf(downloads, 'a')).toBe(DownloadStatus.Paused);
    expect(running(downloads)).toEqual(['b']);
  });

  it('starts nothing once Scia stops, and keeps the download sent back queued', async () => {
    const { downloads } = await queued(['a', 'b'], 1);
    await until(() => hasBytes(downloads, 'a'));

    const starting = downloads.startNow('b');
    // Its turn has begun: `a` is being sent back when the stop begins.
    await new Promise((resolve) => setImmediate(resolve));
    await downloads.close();
    manager = undefined;

    expect(await starting).toEqual({ count: 0, sentBack: ['a'] });

    const kept = await new JsonStateStore(statePath()).load();
    expect(kept?.downloads.map(({ id, status }) => ({ id, status }))).toEqual([
      { id: 'a', status: DownloadStatus.Queued },
      { id: 'b', status: DownloadStatus.Queued },
    ]);
    await expect(downloads.startNow('b')).rejects.toMatchObject({
      refusal: ManagerRefusal.Conflict,
      message: 'Scia is stopping.',
    });
  });
});
