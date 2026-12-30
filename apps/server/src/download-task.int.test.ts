import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import {
  type FileHandle,
  open,
  readFile,
  stat,
  statfs,
  truncate,
  writeFile,
} from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { DownloadFailure, isComplete, type Segment } from '@scia/core';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { DownloadTask, type TaskOptions } from './download-task.ts';
import { joinIntoMp4 } from './mp4-join.ts';
import { PairTask } from './pair-task.ts';
import { HttpSource } from './http-source.ts';
import { DiskError, RemoteError, type RemoteSource } from './remote-source.ts';
import { sparseMarkerFor } from './sparse-file.ts';
import { countingSource, EVERY_STEP, inParts } from './testing/growth.ts';
import {
  type RangeServer,
  type RangeServerOptions,
  startRangeServer,
} from './testing/range-server.ts';
import { scratchFolder, sparseFlagOf, until } from './testing/scratch.ts';

const MIB = 1024 * 1024;
const body = randomBytes(6 * MIB + 123);

// Each range a host was asked, as [start, end).
function rangesOf(asked: readonly (string | undefined)[]): [number, number][] {
  return asked.flatMap((header) => {
    const match = /^bytes=(\d+)-(\d+)$/.exec(header ?? '');
    return match === null ? [] : [[Number(match[1]), Number(match[2]) + 1] as [number, number]];
  });
}

describe('DownloadTask against a real HTTP host', () => {
  const source = new HttpSource('scia-test');
  let folder: Awaited<ReturnType<typeof scratchFolder>>;
  let server: RangeServer | undefined;
  let partPath: string;

  beforeEach(async () => {
    folder = await scratchFolder();
    partPath = join(folder.path, 'sample.bin.scia');
  });
  afterEach(async () => {
    await server?.close();
    server = undefined;
    await folder.remove();
  });

  async function host(options: Partial<RangeServerOptions> = {}): Promise<RangeServer> {
    server = await startRangeServer({ body, ...options });
    return server;
  }

  function task(url: string, overrides: Partial<TaskOptions> = {}): DownloadTask {
    return new DownloadTask({
      source,
      url,
      headers: {},
      partPath,
      totalBytes: body.length,
      resumable: true,
      connections: 4,
      segments: inParts(body.length, 4),
      onBytes: () => undefined,
      retryDelayMs: () => 1,
      growthRule: EVERY_STEP,
      ...overrides,
    });
  }

  it.each([1, 2])(
    'brings the whole file over the %i connections its host takes, the others refused (#579)',
    async (atOnce) => {
      const { url } = await host({ atOnce, chunkDelayMs: 2 });

      await task(url).run(new AbortController().signal);

      expect(Buffer.compare(await readFile(partPath), body)).toBe(0);
    },
  );

  // Without it, the one connection served would end its ranges and leave: the last of the others
  // out of its attempts would then fail a file whose host was serving it (#579).
  it('brings the ranges of the connections its host refused while they wait to ask again', async () => {
    const { url } = await host({ atOnce: 1, chunkDelayMs: 2 });

    // Longer than the spec from the second refusal: the first may be the served connection's own,
    // asking again before its host has let go of the request it ended.
    const retryDelayMs = (attempt: number) => (attempt === 1 ? 20 : 60_000);
    await task(url, { retryDelayMs }).run(new AbortController().signal);

    expect(Buffer.compare(await readFile(partPath), body)).toBe(0);
  });

  // The second connection had nothing to take when it ended its own range: the last one of the file
  // was in the hands of the first, served before and refused now, asking for it for the last time
  // (#579).
  it('brings a range left by a connection out of its attempts once its own are done', async () => {
    const { url } = await host();
    const own = 5 * MIB;
    let brought = 0;
    let asks = 0;
    // Each held after its first chunk: one held before it would be a trial still, and its range
    // taken back (#870).
    const secondServed = Promise.withResolvers<undefined>();
    const lastAsk = Promise.withResolvers<undefined>();
    const crowded: RemoteSource = {
      probe: (...asked) => source.probe(...asked),
      open: async (...asked) => {
        const { start } = asked[2]!;
        if (start >= own && (asks += 1) <= 5) {
          if (asks === 5) {
            lastAsk.resolve(undefined);
            await until(() => brought === own);
            // eslint-disable-next-line scia/no-fixed-sleep -- the case itself: the other connection has looked for a range and found none, which nothing says; too short a wait lets the fault by, and never fails a good run
            await sleep(20);
          }
          throw new RemoteError(DownloadFailure.HttpStatus, true, 'busy', { status: 503 });
        }
        const answer = await source.open(...asked);
        return (async function* () {
          for await (const chunk of answer) {
            yield chunk;
            if (start === 0) await secondServed.promise;
            else if (start === MIB) {
              secondServed.resolve(undefined);
              await lastAsk.promise;
            }
          }
        })();
      },
    };

    await task(url, {
      source: crowded,
      connections: 2,
      segments: [
        { start: 0, end: MIB, downloaded: 0 },
        { start: MIB, end: own, downloaded: 0 },
        { start: own, end: body.length, downloaded: 0 },
      ],
      onBytes: (count) => {
        brought += count;
      },
    }).run(new AbortController().signal);

    expect(asks).toBe(6);
    expect(Buffer.compare(await readFile(partPath), body)).toBe(0);
  });

  it('fails with what the host answered when it refuses the only connection', async () => {
    const { url, ranges } = await host({ status: 503 });

    await expect(task(url).run(new AbortController().signal)).rejects.toMatchObject({
      failure: DownloadFailure.HttpStatus,
      status: 503,
    });
    // Its five attempts: no other is added before the first is served.
    expect(ranges).toHaveLength(5);
  });

  it('asks a host that serves nobody no more for the connections that had no range', async () => {
    const { url, ranges } = await host({ status: 503 });
    const last = [{ start: body.length - MIB, end: body.length, downloaded: 0 }];

    await expect(
      task(url, { segments: last }).run(new AbortController().signal),
    ).rejects.toMatchObject({ failure: DownloadFailure.HttpStatus, status: 503 });

    expect(ranges).toHaveLength(5);
  });

  it('fetches the file over several connections, byte for byte', async () => {
    const { url, ranges } = await host();
    let counted = 0;
    const download = task(url, { onBytes: (count) => (counted += count) });

    await download.run(new AbortController().signal);

    expect(Buffer.compare(await readFile(partPath), body)).toBe(0);
    expect(new Set(ranges).size).toBeGreaterThanOrEqual(4);
    expect(download.progress().downloadedBytes).toBe(body.length);
    expect(counted).toBe(body.length);
  });

  it('keeps every connection busy by splitting the range with the most left', async () => {
    const large = randomBytes(32 * MIB);
    const { url } = await host({ body: large, chunkDelayMs: 2 });
    const counting = countingSource(source);
    // One range for eight connections: seven of them have to take a share of it.
    const download = task(url, {
      source: counting,
      connections: 8,
      totalBytes: large.length,
      segments: [{ start: 0, end: large.length, downloaded: 0 }],
    });

    await download.run(new AbortController().signal);

    expect(Buffer.compare(await readFile(partPath), large)).toBe(0);
    expect(counting.most).toBe(8);
  });

  it('goes on after a pause from the bytes it already has', async () => {
    // Half a MiB of each range sent, the rest held: a host that sent 64 KiB every 5 ms could end
    // before a loaded spec paused (#311).
    const held = await host({ holdAfterBytes: 512 * 1024 });
    const { url } = held;
    const first = task(url);
    const pause = new AbortController();
    const running = first.run(pause.signal);
    await until(() => first.progress().downloadedBytes > MIB);
    pause.abort();
    await expect(running).rejects.toThrow();

    const kept: Segment[] = first.progress().segments;
    const keptBytes = first.progress().downloadedBytes;
    expect(keptBytes).toBeGreaterThan(0);
    expect(isComplete(kept)).toBe(false);

    held.release();
    let fetchedAfter = 0;
    const second = task(url, { segments: kept, onBytes: (count) => (fetchedAfter += count) });
    await second.run(new AbortController().signal);

    expect(Buffer.compare(await readFile(partPath), body)).toBe(0);
    expect(fetchedAfter).toBe(body.length - keptBytes);
  });

  it('cuts a part file left longer by an earlier attempt to the length of the file it fetches', async () => {
    const { url } = await host();
    // What an attempt at a larger file left, before the host's file got smaller.
    await writeFile(partPath, Buffer.alloc(body.length + 3 * MIB, 0xaa));

    await task(url).run(new AbortController().signal);

    expect((await readFile(partPath)).length).toBe(body.length);
    expect(Buffer.compare(await readFile(partPath), body)).toBe(0);
  });

  it('retries a connection the host cut, without losing what had arrived', async () => {
    const { url } = await host({ drops: 3, dropAfterBytes: 200 * 1024 });

    await task(url).run(new AbortController().signal);

    expect(Buffer.compare(await readFile(partPath), body)).toBe(0);
  });

  // googlevideo holds a range longer than about 11 MiB to about twice the video's bitrate (#421).
  describe('a file its reader asks in ranges of a size (#421)', () => {
    const SIZE = 256 * 1024;

    it('asks no range longer than the size, one after another, and gets the file byte for byte', async () => {
      const { url, ranges } = await host();
      let counted = 0;
      const download = task(url, { requestBytes: SIZE, onBytes: (count) => (counted += count) });

      await download.run(new AbortController().signal);

      expect(Buffer.compare(await readFile(partPath), body)).toBe(0);
      expect(counted).toBe(body.length);
      const asked = rangesOf(ranges);
      expect(asked.length).toBeGreaterThanOrEqual(Math.ceil(body.length / SIZE));
      expect(asked.every(([start, end]) => end - start <= SIZE)).toBe(true);
    });

    it('asks a range the host cut again from where its bytes stopped, no longer than the size', async () => {
      const { url, ranges } = await host({
        drops: 3,
        chunkBytes: 16 * 1024,
        // Paced, so that what the host sent before the cut has been read when it cuts.
        chunkDelayMs: 2,
        dropAfterBytes: 32 * 1024,
      });

      await task(url, { requestBytes: SIZE }).run(new AbortController().signal);

      expect(Buffer.compare(await readFile(partPath), body)).toBe(0);
      const asked = rangesOf(ranges);
      expect(asked.every(([start, end]) => end - start <= SIZE)).toBe(true);
      // A cut range is asked again from inside it, not from its start.
      const startsInside = asked.some(([start], index) =>
        asked.slice(0, index).some(([from, to]) => start > from && start < to),
      );
      expect(startsInside).toBe(true);
    });

    it('asks a share split off for an idle connection in ranges no longer than the size too', async () => {
      const { url, ranges } = await host({ chunkDelayMs: 2 });
      const download = task(url, {
        requestBytes: SIZE,
        connections: 8,
        segments: [{ start: 0, end: body.length, downloaded: 0 }],
      });

      await download.run(new AbortController().signal);

      expect(Buffer.compare(await readFile(partPath), body)).toBe(0);
      expect(download.progress().segments.length).toBe(1);
      expect(rangesOf(ranges).every(([start, end]) => end - start <= SIZE)).toBe(true);
    });

    it('counts the failures in a row of each request: one that came whole starts the count again', async () => {
      const { url } = await host();
      // Four failures with no byte before the first request, one more before the second: five in
      // a row would fail the download, four and one do not.
      let opened = 0;
      const failing: TaskOptions['source'] = {
        probe: (...asked) => source.probe(...asked),
        open: (...asked) => {
          opened += 1;
          if (opened <= 4 || opened === 6) {
            return Promise.reject(new RemoteError(DownloadFailure.Network, true, 'Busy.'));
          }
          return source.open(...asked);
        },
      };
      const download = task(url, {
        source: failing,
        connections: 1,
        segments: [{ start: 0, end: 2 * SIZE, downloaded: 0 }],
        totalBytes: body.length,
        requestBytes: SIZE,
      });

      await download.run(new AbortController().signal);

      expect(download.progress().downloadedBytes).toBe(2 * SIZE);
      expect(opened).toBe(7);
    });

    it('asks the next range at once after one that came whole, with no wait of a retry', async () => {
      const { url } = await host();
      const delays: number[] = [];

      await task(url, {
        requestBytes: SIZE,
        retryDelayMs: (attempt) => {
          delays.push(attempt);
          return 1;
        },
      }).run(new AbortController().signal);

      expect(Buffer.compare(await readFile(partPath), body)).toBe(0);
      expect(delays).toEqual([]);
    });

    it('fails a range its host keeps ending with no byte, after its attempts, as before', async () => {
      const { url } = await host();
      // A 206 that ends at once, cleanly: no byte, no error. Answered for good after many asks, so
      // that a download that asked again without end would complete instead of failing.
      let opened = 0;
      const empty: TaskOptions['source'] = {
        probe: (...asked) => source.probe(...asked),
        open: (...asked) => {
          opened += 1;
          if (opened > 50) return source.open(...asked);
          const nothing: AsyncIterable<Uint8Array> = {
            [Symbol.asyncIterator]: () => ({
              next: () => Promise.resolve({ done: true, value: undefined }),
            }),
          };
          return Promise.resolve(nothing);
        },
      };

      const failure = await task(url, {
        source: empty,
        connections: 1,
        segments: [{ start: 0, end: 2 * SIZE, downloaded: 0 }],
        requestBytes: SIZE,
      })
        .run(new AbortController().signal)
        .then(
          () => undefined,
          (error: unknown) => (error instanceof RemoteError ? error.failure : error),
        );

      expect(failure).toBe(DownloadFailure.Incomplete);
      expect(opened).toBe(5);
    });

    it('asks a file with no size given one range per segment, as before', async () => {
      const { url, ranges } = await host();

      // One connection: of several, one that ends its range may take another's before its first byte.
      await task(url, { connections: 1 }).run(new AbortController().signal);

      expect(rangesOf(ranges)).toHaveLength(4);
    });

    it('asks a host without ranges, or one that does not say the size, once from the first byte', async () => {
      const whole = await host({ ranges: false });
      await task(whole.url, { requestBytes: SIZE, resumable: false, segments: [] }).run(
        new AbortController().signal,
      );
      expect(Buffer.compare(await readFile(partPath), body)).toBe(0);
      expect(whole.ranges).toEqual([undefined]);
      await server?.close();

      const sizeless = await host({ ranges: false, announcesLength: false });
      await task(sizeless.url, {
        requestBytes: SIZE,
        resumable: false,
        totalBytes: null,
        segments: [],
      }).run(new AbortController().signal);
      expect(Buffer.compare(await readFile(partPath), body)).toBe(0);
      expect(sizeless.ranges).toEqual([undefined]);
    });
  });

  it('syncs its part file before it closes it, when it is stopped and when it fails (#347)', async () => {
    // What a stopped or failed run says it has is kept in the state: it is on the disk first.
    // Read on the file's own handle, still open when it is synced (`close` is no method of the
    // prototype, to watch; a sync after it would fail).
    const events: string[] = [];
    const probe = await open(join(folder.path, 'probe'), 'w');
    await probe.close();
    const handles = Object.getPrototypeOf(probe) as FileHandle;
    const datasync = Reflect.get(handles, 'datasync');
    const syncs = vi.spyOn(handles, 'datasync').mockImplementation(function (this: FileHandle) {
      events.push(this.fd >= 0 ? 'sync' : 'sync after close');
      return datasync.call(this);
    });
    onTestFinished(() => {
      syncs.mockRestore();
    });

    // A host that does not end before the pause: 16 KiB every 100 ms on each connection.
    const { url } = await host({ chunkBytes: 16 * 1024, chunkDelayMs: 100 });
    const stopped = task(url);
    const pause = new AbortController();
    const running = stopped.run(pause.signal);
    await until(() => stopped.progress().downloadedBytes > 128 * 1024);
    pause.abort();
    await expect(running).rejects.toThrow();
    expect(events.splice(0)).toEqual(['sync']);
    // What it fetched is what its sync covered.
    expect(stopped.covered()).toEqual(stopped.progress());

    await server?.close();
    const cutting = await host({ drops: 1000, dropAfterBytes: 0 });
    await expect(task(cutting.url).run(new AbortController().signal)).rejects.toThrow(RemoteError);
    expect(events.splice(0)).toEqual(['sync']);
  });

  it('keeps covering only what its last sync found when the sync at its end fails (#347)', async () => {
    const probe = await open(join(folder.path, 'probe'), 'w');
    await probe.close();
    const handles = Object.getPrototypeOf(probe) as FileHandle;
    const refused = vi
      .spyOn(handles, 'datasync')
      .mockRejectedValue(Object.assign(new Error('EIO'), { code: 'EIO' }));
    onTestFinished(() => {
      refused.mockRestore();
    });
    const { url } = await host({ chunkBytes: 16 * 1024, chunkDelayMs: 100 });
    const stopped = task(url);
    const pause = new AbortController();
    const running = stopped.run(pause.signal);
    await until(() => stopped.progress().downloadedBytes > 128 * 1024);

    pause.abort();
    await expect(running).rejects.toThrow();

    // Nothing was synced: what it fetched is not what it kept.
    expect(stopped.progress().downloadedBytes).toBeGreaterThan(0);
    expect(stopped.covered().downloadedBytes).toBe(0);
  });

  // The refusal of every sync, for the specs of what is covered without one.
  async function refuseEverySync(): Promise<void> {
    const probe = await open(join(folder.path, 'probe'), 'w');
    await probe.close();
    const handles = Object.getPrototypeOf(probe) as FileHandle;
    const refused = vi
      .spyOn(handles, 'datasync')
      .mockRejectedValue(Object.assign(new Error('EIO'), { code: 'EIO' }));
    onTestFinished(() => {
      refused.mockRestore();
    });
  }

  it('covers nothing of a part file that is gone, when the run then fails for room (#347)', async () => {
    const { url } = await host();
    // Bytes the record remembers, of a part file removed while the download was paused.
    const remembered = inParts(body.length, 4).map((segment) => ({
      ...segment,
      downloaded: 256 * 1024,
    }));
    const resumed = task(url, { segments: remembered, freeBytes: () => Promise.resolve(0) });

    await expect(resumed.run(new AbortController().signal)).rejects.toThrow(DiskError);

    expect(existsSync(partPath)).toBe(false);
    expect(resumed.progress().downloadedBytes).toBe(0);
    expect(resumed.covered().downloadedBytes).toBe(0);
  });

  it('covers none of the segments it was given when their part file is gone and no sync lands (#347)', async () => {
    await refuseEverySync();
    const { url } = await host({ chunkBytes: 16 * 1024, chunkDelayMs: 100 });
    // Kept by an earlier run, half of each segment; their part file is gone since.
    const kept = inParts(body.length, 4).map((segment) => ({
      ...segment,
      downloaded: Math.floor((segment.end - segment.start) / 2),
    }));
    const keptBytes = kept.reduce((sum, segment) => sum + segment.downloaded, 0);
    const stopped = task(url, { segments: kept });
    const pause = new AbortController();
    const running = stopped.run(pause.signal);
    await until(() => {
      const fetched = stopped.progress().downloadedBytes;
      return fetched > 64 * 1024 && fetched < keptBytes;
    });

    pause.abort();
    await expect(running).rejects.toThrow();

    expect(stopped.covered().downloadedBytes).toBe(0);
  });

  it('covers, as a picture and its sound, only what their files synced (#347)', async () => {
    await refuseEverySync();
    const picture = await startRangeServer({ body, chunkBytes: 16 * 1024, chunkDelayMs: 100 });
    const sound = await startRangeServer({
      body: body.subarray(0, MIB),
      chunkBytes: 16 * 1024,
      chunkDelayMs: 100,
    });
    onTestFinished(async () => {
      await picture.close();
      await sound.close();
    });
    const pair = new PairTask({
      source,
      picture: {
        url: picture.url,
        headers: {},
        totalBytes: body.length,
        resumable: true,
        requestBytes: null,
      },
      sound: { url: sound.url, headers: {}, totalBytes: MIB, resumable: true, requestBytes: null },
      partPath,
      join: joinIntoMp4,
      connections: 4,
      segments: inParts(body.length + MIB, 4),
      onBytes: () => undefined,
      retryDelayMs: () => 1,
      growthRule: EVERY_STEP,
    });
    const pause = new AbortController();
    const running = pair.run(pause.signal);
    await until(() => pair.progress().downloadedBytes > 64 * 1024);

    pause.abort();
    await expect(running).rejects.toThrow();

    expect(pair.progress().downloadedBytes).toBeGreaterThan(0);
    expect(pair.covered().downloadedBytes).toBe(0);
  });

  it.each([
    ['over several connections', true],
    ['from a host with no ranges', false],
  ])(
    `fails as the disk at once a run %s one of whose syncs failed (#347, #811)`,
    async (_, ranges) => {
      let refused = false;
      const probe = await open(join(folder.path, 'probe'), 'w');
      await probe.close();
      const handles = Object.getPrototypeOf(probe) as FileHandle;
      const datasync = Reflect.get(handles, 'datasync');
      const once = vi.spyOn(handles, 'datasync').mockImplementation(function (this: FileHandle) {
        if (refused) return datasync.call(this);
        refused = true;
        return Promise.reject(Object.assign(new Error('EIO'), { code: 'EIO' }));
      });
      onTestFinished(() => {
        once.mockRestore();
      });
      // Held for good: only the failed sync can end the run.
      const { url } = await host({ ranges, holdAfterBytes: 256 * 1024 });
      const whole = task(url, { resumable: ranges });
      const running = whole.run(new AbortController().signal);
      await until(() => whole.progress().downloadedBytes > 64 * 1024);
      await expect(whole.sync()).rejects.toThrow('EIO');

      await expect(running).rejects.toThrow(DiskError);

      expect(whole.covered().downloadedBytes).toBe(0);
    },
  );

  it('covers nothing more once a sync has failed, though a later one says it landed (#347)', async () => {
    // A write the system could not put on the disk is said once, to the sync that met it: a later
    // sync can succeed over what was lost.
    let refused = false;
    const probe = await open(join(folder.path, 'probe'), 'w');
    await probe.close();
    const handles = Object.getPrototypeOf(probe) as FileHandle;
    const datasync = Reflect.get(handles, 'datasync');
    const once = vi.spyOn(handles, 'datasync').mockImplementation(function (this: FileHandle) {
      if (refused) return datasync.call(this);
      refused = true;
      return Promise.reject(Object.assign(new Error('EIO'), { code: 'EIO' }));
    });
    onTestFinished(() => {
      once.mockRestore();
    });
    const { url } = await host({ chunkBytes: 16 * 1024, chunkDelayMs: 100 });
    const stopped = task(url);
    const pause = new AbortController();
    const running = stopped.run(pause.signal);
    await until(() => stopped.progress().downloadedBytes > 64 * 1024);
    await expect(stopped.sync()).rejects.toThrow('EIO');

    pause.abort();
    await expect(running).rejects.toThrow();

    expect(stopped.progress().downloadedBytes).toBeGreaterThan(0);
    expect(stopped.covered().downloadedBytes).toBe(0);
  });

  it('keeps what its newest sync covered when an older one ends after it (#347)', async () => {
    // The first sync lands, then is slow to say so; the one at the end of the run, begun later,
    // ends first.
    let first = true;
    const probe = await open(join(folder.path, 'probe'), 'w');
    await probe.close();
    const handles = Object.getPrototypeOf(probe) as FileHandle;
    const datasync = Reflect.get(handles, 'datasync');
    const syncs = vi.spyOn(handles, 'datasync').mockImplementation(async function (
      this: FileHandle,
    ) {
      const slow = first;
      first = false;
      await datasync.call(this);
      // eslint-disable-next-line scia/no-fixed-sleep -- the case itself: a sync slow to end
      if (slow) await new Promise((resolve) => setTimeout(resolve, 500));
    });
    onTestFinished(() => {
      syncs.mockRestore();
    });
    const { url } = await host({ chunkBytes: 16 * 1024, chunkDelayMs: 100 });
    const stopped = task(url);
    const pause = new AbortController();
    const running = stopped.run(pause.signal);
    await until(() => stopped.progress().downloadedBytes > 64 * 1024);
    const older = stopped.sync();
    const atOlder = stopped.progress().downloadedBytes;
    await until(() => stopped.progress().downloadedBytes > atOlder);

    pause.abort();
    await expect(running).rejects.toThrow();
    await older;

    expect(stopped.covered()).toEqual(stopped.progress());
    expect(stopped.covered().downloadedBytes).toBeGreaterThan(atOlder);
  });

  it('gives up on a host that keeps cutting, and says the network failed', async () => {
    const { url } = await host({ drops: 1000, dropAfterBytes: 0 });

    const failure = await task(url)
      .run(new AbortController().signal)
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(RemoteError);
  });

  it('empties the file before it asks a host without ranges, not between the answer and the reading of it', async () => {
    const { url } = await host({ ranges: false });
    await writeFile(partPath, 'what an earlier attempt left here');
    let sizeWhenAsked: number | undefined;
    const download = task(url, {
      resumable: false,
      segments: [],
      source: {
        probe: (...asked) => source.probe(...asked),
        open: async (...asked) => {
          sizeWhenAsked = (await stat(partPath)).size;
          return source.open(...asked);
        },
      },
    });

    await download.run(new AbortController().signal);

    expect(sizeWhenAsked).toBe(0);
    expect(Buffer.compare(await readFile(partPath), body)).toBe(0);
  });

  it('takes the whole file in one connection from a host without ranges', async () => {
    const { url, ranges } = await host({ ranges: false });
    const download = task(url, { resumable: false, segments: [] });

    await download.run(new AbortController().signal);

    expect(Buffer.compare(await readFile(partPath), body)).toBe(0);
    expect(ranges).toEqual([undefined]);
  });

  it('takes a file whose size the host never says', async () => {
    const { url } = await host({ ranges: false, announcesLength: false });
    const download = task(url, { resumable: false, totalBytes: null, segments: [] });

    await download.run(new AbortController().signal);

    expect(Buffer.compare(await readFile(partPath), body)).toBe(0);
    expect(download.progress()).toEqual({ segments: [], downloadedBytes: body.length });
  });

  it('waits for a host that has no content yet for some ranges, and takes them when it has', async () => {
    // One less than the attempts of the one connection.
    const { url, ranges } = await host({ noContent: 4 });

    await task(url, { connections: 1 }).run(new AbortController().signal);

    expect(Buffer.compare(await readFile(partPath), body)).toBe(0);
    // Four ranges, and four refusals asked again.
    expect(ranges).toHaveLength(4 + 4);
  });

  it('asks again for a range its host answered with another, and gets the file byte for byte', async () => {
    // Fewer than a connection's attempts in a row, whichever takes them.
    let wrong = 4;
    const { url } = await host({
      answersRange: ({ start, end }) => {
        if (start === 0 || wrong === 0) return undefined;
        wrong -= 1;
        return { start: start - 1024, end: end - 1024 };
      },
    });

    await task(url).run(new AbortController().signal);

    expect(wrong).toBe(0);
    expect(Buffer.compare(await readFile(partPath), body)).toBe(0);
  });

  it('fails a file whose host goes on answering another range, and keeps none of its bytes', async () => {
    const { url } = await host({
      answersRange: ({ end, start }) => ({ start: 0, end: end - start }),
    });
    const download = task(url, {
      connections: 1,
      segments: [
        { start: 0, end: MIB, downloaded: MIB },
        { start: MIB, end: body.length, downloaded: 0 },
      ],
    });
    // The part file the first segment is of.
    await writeFile(partPath, body.subarray(0, MIB));

    const failure = await download
      .run(new AbortController().signal)
      .catch((error: unknown) => error);

    expect(failure).toMatchObject({ failure: DownloadFailure.Incomplete });
    expect(download.progress().downloadedBytes).toBe(MIB);
  });

  it('does not retry a refusal', async () => {
    const { url, ranges } = await host({ status: 404 });

    const failure = await task(url)
      .run(new AbortController().signal)
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(RemoteError);
    expect((failure as RemoteError).failure).toBe(DownloadFailure.HttpStatus);
    expect((failure as RemoteError).status).toBe(404);
    expect(ranges).toHaveLength(1);
  });

  describe('the part file on its disk (#182)', () => {
    it('asks for a new part file to be made sparse while it is still empty, before its size is set', async () => {
      const { url } = await host();
      const sizesWhenMarked: number[] = [];
      const download = task(url, {
        markSparse: async (path) => {
          expect(path).toBe(partPath);
          sizesWhenMarked.push((await stat(path)).size);
        },
      });

      await download.run(new AbortController().signal);

      expect(sizesWhenMarked).toEqual([0]);
      expect(Buffer.compare(await readFile(partPath), body)).toBe(0);
    });

    it.runIf(process.platform === 'win32')(
      'on Windows, leaves a new part file sparse: a write far into it waits for no zeros',
      async () => {
        const { url } = await host();
        const dense = join(folder.path, 'dense.bin');
        await writeFile(dense, body);

        await task(url, { markSparse: sparseMarkerFor('win32') }).run(new AbortController().signal);

        expect(Buffer.compare(await readFile(partPath), body)).toBe(0);
        // fsutil answers in the system's language: the part file's answer is told from a dense
        // file's, not read for words.
        expect(sparseFlagOf(partPath)).not.toBe(sparseFlagOf(dense));
      },
    );

    it('refuses a file larger than the room left on its disk before asking its host for a byte', async () => {
      const { url, ranges } = await host();
      const room = await statfs(folder.path);
      const totalBytes = room.bavail * room.bsize + 1024 * MIB;

      const failure = await task(url, {
        totalBytes,
        segments: inParts(totalBytes, 4),
        markSparse: sparseMarkerFor(process.platform),
      })
        .run(new AbortController().signal)
        .catch((error: unknown) => error);

      expect(failure).toBeInstanceOf(DiskError);
      expect(ranges).toEqual([]);
      // Not made: one kept would be taken up again as it is, never made sparse.
      expect(existsSync(partPath)).toBe(false);
    });

    it('checks the room of a part file it makes against the whole file', async () => {
      const short = await host();
      const refused = await task(short.url, {
        freeBytes: () => Promise.resolve(body.length - 1),
      })
        .run(new AbortController().signal)
        .catch((error: unknown) => error);
      expect(refused).toBeInstanceOf(DiskError);
      expect(short.ranges).toEqual([]);
      await short.close();

      const enough = await host();
      await task(enough.url, {
        freeBytes: () => Promise.resolve(body.length),
      }).run(new AbortController().signal);
      expect(Buffer.compare(await readFile(partPath), body)).toBe(0);
    });

    it('goes on with a part file it keeps, whatever room is left: its room was looked at, or taken, when it was made', async () => {
      const { url } = await host();
      const kept = 4 * MIB;
      // A dense part file of an earlier attempt: its whole size is already its own on the disk.
      await writeFile(partPath, body.subarray(0, kept));
      await truncate(partPath, body.length);

      await task(url, {
        segments: [
          { start: 0, end: kept, downloaded: kept },
          { start: kept, end: body.length, downloaded: 0 },
        ],
        freeBytes: () => Promise.resolve(0),
      }).run(new AbortController().signal);

      expect(Buffer.compare(await readFile(partPath), body)).toBe(0);
    });

    it('checks the room of a part file that is gone as of one it makes, its bytes to come again', async () => {
      const { url, ranges } = await host();
      const kept = 4 * MIB;

      // The segments remember bytes the disk no longer has: all of the file is to come again.
      const refused = await task(url, {
        segments: [
          { start: 0, end: kept, downloaded: kept },
          { start: kept, end: body.length, downloaded: 0 },
        ],
        freeBytes: () => Promise.resolve(body.length - kept),
      })
        .run(new AbortController().signal)
        .catch((error: unknown) => error);

      expect(refused).toBeInstanceOf(DiskError);
      expect(ranges).toEqual([]);
    });

    it('goes on when the room left cannot be read: a full disk is then said by the write that finds it', async () => {
      const { url } = await host();

      await task(url, {
        freeBytes: () => Promise.reject(new Error('This disk does not say.')),
      }).run(new AbortController().signal);

      expect(Buffer.compare(await readFile(partPath), body)).toBe(0);
    });
  });

  describe('under a speed limit', () => {
    const small = randomBytes(200_000);
    // What the connections of a download do with the limit, in the order they do it.
    function ledger() {
      const events: string[] = [];
      let opened = 0;
      const allowance: TaskOptions['allowance'] = () => {
        const name = String.fromCharCode('a'.charCodeAt(0) + opened);
        opened += 1;
        return {
          next: () => {
            events.push(`${name} asks`);
            return {
              ms: 0,
              over: () => {
                events.push(`${name} waits`);
                return Promise.resolve();
              },
            };
          },
          took: (bytes) => {
            events.push(`${name} took ${String(bytes)}`);
          },
          settle: () => {
            events.push(`${name} settles`);
          },
        };
      };
      return { events, allowance };
    }
    const taken = (events: readonly string[]) =>
      events
        .map((event) => /took (\d+)$/.exec(event)?.[1])
        .reduce((total, bytes) => total + Number(bytes ?? 0), 0);
    // "a asks", "a waits" before every read; "a took <n>" after it.
    const withoutCounts = (events: readonly string[]) =>
      events.map((event) => event.replace(/ \d+$/, ''));

    it('asks before the host is asked and before every read, never after the last, and settles', async () => {
      const { url, ranges } = await host({ body: small });
      const { events, allowance } = ledger();
      const asksAt: number[] = [];
      const download = task(url, {
        totalBytes: small.length,
        connections: 1,
        segments: [{ start: 0, end: small.length, downloaded: 0 }],
        allowance: () => {
          const own = allowance(null);
          return {
            ...own,
            next: () => {
              // How many requests the host had seen when the limit was asked.
              asksAt.push(ranges.length);
              return own.next();
            },
          };
        },
      });

      await download.run(new AbortController().signal);

      expect(Buffer.compare(await readFile(partPath), small)).toBe(0);
      expect(taken(events)).toBe(small.length);
      expect(asksAt[0]).toBe(0);
      const reads = events.filter((event) => event.includes('took')).length;
      expect(withoutCounts(events)).toEqual([
        ...Array.from({ length: reads }, () => ['a asks', 'a waits', 'a took']).flat(),
        'a settles',
      ]);
    });

    it('books each request of a size on its own, from before its host is asked to its last read, and never after it (#421)', async () => {
      const { url, ranges } = await host({ body: small });
      const { events, allowance } = ledger();
      const told: (number | null)[] = [];
      const size = 64 * 1024;
      const download = task(url, {
        totalBytes: small.length,
        connections: 1,
        segments: [{ start: 0, end: small.length, downloaded: 0 }],
        requestBytes: size,
        allowance: (expectedBytes) => {
          told.push(expectedBytes);
          return allowance(expectedBytes);
        },
      });

      await download.run(new AbortController().signal);

      expect(Buffer.compare(await readFile(partPath), small)).toBe(0);
      expect(taken(events)).toBe(small.length);
      const requests = Math.ceil(small.length / size);
      expect(rangesOf(ranges)).toHaveLength(requests);
      expect(told).toEqual(
        Array.from({ length: requests }, (_, index) => Math.min(size, small.length - index * size)),
      );
      for (const name of told.map((_, index) => String.fromCharCode('a'.charCodeAt(0) + index))) {
        const own = withoutCounts(events.filter((event) => event.startsWith(`${name} `)));
        const reads = own.filter((event) => event.endsWith('took')).length;
        expect(own).toEqual([
          ...Array.from({ length: reads }, () => [
            `${name} asks`,
            `${name} waits`,
            `${name} took`,
          ]).flat(),
          `${name} settles`,
        ]);
      }
    });

    it('reads one read at most past the end it asked of a host that sends more, and books every other (#421)', async () => {
      const { url } = await host();
      const { events, allowance } = ledger();
      const size = 256 * 1024;
      const delays: number[] = [];
      // A host that answers each range to the end of the file.
      const generous: TaskOptions['source'] = {
        probe: (...asked) => source.probe(...asked),
        open: (link, headers, range, signal) =>
          source.open(
            link,
            headers,
            range === null ? null : { start: range.start, end: body.length },
            signal,
          ),
      };
      const download = task(url, {
        source: generous,
        connections: 1,
        segments: [{ start: 0, end: body.length, downloaded: 0 }],
        requestBytes: size,
        allowance,
        retryDelayMs: (attempt) => {
          delays.push(attempt);
          return 1;
        },
      });

      await download.run(new AbortController().signal);

      expect(Buffer.compare(await readFile(partPath), body)).toBe(0);
      // A request that came whole, more with it, is no failure: no wait before the next.
      expect(delays).toEqual([]);
      const names = [...new Set(events.map((event) => event.split(' ')[0]))];
      expect(names.length).toBeGreaterThan(1);
      for (const name of names) {
        const own = withoutCounts(events.filter((event) => event.startsWith(`${name} `)));
        // A read with no booking before it: one at most, past the end the request asked.
        const unbooked = own.filter(
          (event, index) => event.endsWith('took') && own[index - 1] !== `${name} waits`,
        );
        expect(unbooked.length).toBeLessThanOrEqual(1);
      }
    });

    it('tells the limit how much each connection can bring, when its host says', async () => {
      const told: (number | null)[] = [];
      const quiet = (expectedBytes: number | null) => {
        told.push(expectedBytes);
        return {
          next: () => ({ ms: 0, over: () => Promise.resolve() }),
          took: () => undefined,
          settle: () => undefined,
        };
      };
      const signal = new AbortController().signal;

      const ranged = await host({ body: small });
      await task(ranged.url, {
        totalBytes: small.length,
        connections: 1,
        segments: [{ start: 50_000, end: small.length, downloaded: 0 }],
        allowance: quiet,
      }).run(signal);
      await server?.close();
      const whole = await host({ body: small, ranges: false });
      await task(whole.url, {
        totalBytes: small.length,
        resumable: false,
        segments: [],
        allowance: quiet,
      }).run(signal);
      await server?.close();
      const sizeless = await host({ body: small, ranges: false, announcesLength: false });
      await task(sizeless.url, {
        totalBytes: null,
        resumable: false,
        segments: [],
        allowance: quiet,
      }).run(signal);

      // What is left of the range, the whole file, and nothing when the host does not say.
      expect(told).toEqual([small.length - 50_000, small.length, null]);
    });

    it('does the same on a host without ranges', async () => {
      const { url } = await host({ body: small, ranges: false });
      const { events, allowance } = ledger();
      const download = task(url, {
        totalBytes: small.length,
        resumable: false,
        segments: [],
        allowance,
      });

      await download.run(new AbortController().signal);

      expect(Buffer.compare(await readFile(partPath), small)).toBe(0);
      expect(taken(events)).toBe(small.length);
      const reads = events.filter((event) => event.includes('took')).length;
      expect(withoutCounts(events)).toEqual([
        ...Array.from({ length: reads }, () => ['a asks', 'a waits', 'a took']).flat(),
        'a settles',
      ]);
    });

    it('settles what a connection booked when it is stopped while it waits, before or after its host answered', async () => {
      const { url, ranges } = await host();
      for (const heldAt of [1, 2]) {
        const stopped = new AbortController();
        const events: string[] = [];
        let asked = 0;
        const download = task(url, {
          connections: 1,
          segments: [{ start: 0, end: body.length, downloaded: 0 }],
          allowance: () => ({
            next: () => {
              asked += 1;
              const held = asked === heldAt;
              return {
                ms: held ? 60_000 : 0,
                over: (signal) =>
                  held
                    ? new Promise((_, reject) => {
                        events.push('waits');
                        signal.addEventListener('abort', () => {
                          reject(signal.reason as Error);
                        });
                      })
                    : Promise.resolve(),
              };
            },
            took: () => undefined,
            settle: () => {
              events.push('settles');
            },
          }),
        });

        const running = download.run(stopped.signal).catch((error: unknown) => error);
        await until(() => events.includes('waits'), 2000);
        const requests = ranges.length;
        stopped.abort(new Error('paused'));

        expect(await running, `held at ask ${String(heldAt)}`).toEqual(new Error('paused'));
        expect(events).toEqual(['waits', 'settles']);
        // Held before its first read, the connection had asked its host for nothing yet.
        if (heldAt === 1) expect(requests).toBe(0);
      }
    });

    it('writes and counts what arrived before a long wait, not after it', async () => {
      const { url } = await host();
      const stopped = new AbortController();
      let asked = 0;
      const download = task(url, {
        connections: 1,
        segments: [{ start: 0, end: body.length, downloaded: 0 }],
        // Nothing holds the first read; before the second the limit asks for a minute.
        allowance: () => ({
          next: () => {
            asked += 1;
            const held = asked > 1;
            return {
              ms: held ? 60_000 : 0,
              over: (signal) =>
                held
                  ? new Promise((_, reject) => {
                      signal.addEventListener('abort', () => {
                        reject(signal.reason as Error);
                      });
                    })
                  : Promise.resolve(),
            };
          },
          took: () => undefined,
          settle: () => undefined,
        }),
      });

      const running = download.run(stopped.signal).catch((error: unknown) => error);
      await until(() => download.progress().downloadedBytes > 0, 2000);
      const held = download.progress().downloadedBytes;
      stopped.abort(new Error('paused'));

      expect(await running).toEqual(new Error('paused'));
      expect((await readFile(partPath)).subarray(0, held).equals(body.subarray(0, held))).toBe(
        true,
      );
    });
  });
});

describe('HttpSource.probe', () => {
  const source = new HttpSource('scia-test');
  let server: RangeServer | undefined;
  afterEach(async () => {
    await server?.close();
    server = undefined;
  });

  it('learns the size, the name and that ranges are served from the first byte', async () => {
    server = await startRangeServer({ body, fileName: 'Relazione finale.pdf' });

    expect(await source.probe(server.url, {}, new AbortController().signal)).toEqual({
      totalBytes: body.length,
      acceptsRanges: true,
      fileName: 'Relazione finale.pdf',
      validator: '"v1"',
      isPage: false,
      contentType: null,
      url: server.url,
    });
  });

  it('tells a web page from a file by what the host says it is', async () => {
    const isPage = async (contentType: string | undefined) => {
      await server?.close();
      server = await startRangeServer({
        body,
        ...(contentType === undefined ? {} : { contentType }),
      });
      return (await source.probe(server.url, {}, new AbortController().signal)).isPage;
    };

    expect(await isPage('text/html; charset=utf-8')).toBe(true);
    expect(await isPage('application/xhtml+xml')).toBe(true);
    expect(await isPage('TEXT/HTML')).toBe(true);
    expect(await isPage('video/mp4')).toBe(false);
    expect(await isPage('text/html-sandboxed')).toBe(false);
    expect(await isPage(undefined)).toBe(false);
  });

  it('asks for the bytes as they are, whatever headers a site asks to be sent', async () => {
    server = await startRangeServer({ body });

    await source.probe(
      server.url,
      { 'Accept-Encoding': 'gzip, deflate', 'User-Agent': 'SiteAgent/1' },
      new AbortController().signal,
    );

    expect(server.asked.map((request) => request.acceptEncoding)).toEqual(['identity']);
    expect(server.asked.map((request) => request.userAgent)).toEqual(['SiteAgent/1']);
  });

  it('sees a host that ignores ranges', async () => {
    server = await startRangeServer({ body, ranges: false });

    const remote = await source.probe(server.url, {}, new AbortController().signal);

    expect(remote.acceptsRanges).toBe(false);
    expect(remote.totalBytes).toBe(body.length);
    expect(remote.fileName).toBeUndefined();
  });

  it('does not take a one-byte answer to its first question for the size of the file', async () => {
    server = await startRangeServer({ body, fileName: 'Film.mkv', firstByteAs200: 1 });

    const remote = await source.probe(server.url, {}, new AbortController().signal);

    // A 200 that carries only the byte asked is a range answered with the wrong status: the
    // length is asked again without a range, and ranges are not trusted on this host.
    expect(remote.totalBytes).toBe(body.length);
    expect(remote.acceptsRanges).toBe(false);
    expect(remote.fileName).toBe('Film.mkv');
    expect(server.ranges).toEqual(['bytes=0-0', undefined]);
  });

  it('still reads a file of one byte as one byte long', async () => {
    server = await startRangeServer({ body: body.subarray(0, 1), ranges: false });

    const remote = await source.probe(server.url, {}, new AbortController().signal);

    expect(remote.totalBytes).toBe(1);
    expect(remote.acceptsRanges).toBe(false);
  });

  it('reports a refusal with its status', async () => {
    server = await startRangeServer({ body, status: 403 });

    const failure = await source
      .probe(server.url, {}, new AbortController().signal)
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(RemoteError);
    expect((failure as RemoteError).status).toBe(403);
    expect((failure as RemoteError).retryable).toBe(false);
  });
});
