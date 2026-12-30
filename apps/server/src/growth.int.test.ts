import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { BundleFailure, DownloadFailure, DownloadStatus, type GrowthRule } from '@scia/core';
import { describe, it, type TestContext } from 'vitest';
import { DownloadManager, type ManagerDeps } from './download-manager.ts';
import { DownloadTask, type TaskOptions } from './download-task.ts';
import { HttpSource } from './http-source.ts';
import type { LinkResolver } from './link-resolver.ts';
import { PairTask } from './pair-task.ts';
import { RemoteError, type RemoteSource } from './remote-source.ts';
import { JsonStateStore } from './state-store.ts';
import { type AskedRange, countingSource, EVERY_STEP } from './testing/growth.ts';
import { type RangeServerOptions, startRangeServer } from './testing/range-server.ts';
import { scratchFolder, silentLogger, until } from './testing/scratch.ts';
import { Throttle } from './throttle.ts';

// These run the real rule, and together: a host held by the clock costs little, and one after the
// other they take minutes. So `expect` and `onTestFinished` come from each spec's own context: the
// ones imported are those of the last spec started.
type Context = Pick<TestContext, 'expect' | 'onTestFinished'>;

const MIB = 1024 * 1024;
// The largest file of a spec: each takes the beginning of it.
const bytes = randomBytes(96 * MIB);
const never = new AbortController().signal;
// For a spec whose download takes nine seconds or more: a loaded machine only makes it slower.
const LONG = 30_000;

type HostOptions = Partial<Omit<RangeServerOptions, 'body'>>;

async function aHost({ onTestFinished }: Context, body: Buffer, options: HostOptions = {}) {
  const server = await startRangeServer({ body, ...options });
  onTestFinished(() => server.close());
  return server;
}

async function aFolder({ onTestFinished }: Context): Promise<string> {
  const folder = await scratchFolder();
  onTestFinished(() => folder.remove());
  return folder.path;
}

async function aDownload(
  context: Context,
  mib: number,
  host: HostOptions,
  overrides: Partial<TaskOptions> = {},
) {
  const body = bytes.subarray(0, mib * MIB);
  const [server, folder] = [await aHost(context, body, host), await aFolder(context)];
  const source = countingSource(new HttpSource('scia-test'));
  const partPath = join(folder, 'sample.bin.scia');
  let [last, isSteady] = [0, true];
  const task: DownloadTask = new DownloadTask({
    source,
    url: server.url,
    headers: {},
    partPath,
    totalBytes: body.length,
    resumable: true,
    connections: 8,
    segments: [{ start: 0, end: body.length, downloaded: 0 }],
    onBytes: () => {
      const { segments, downloadedBytes } = task.progress();
      isSteady &&= downloadedBytes >= last && segments.every(({ start, end }) => end > start);
      last = downloadedBytes;
    },
    retryDelayMs: () => 1,
    ...overrides,
  });
  return {
    server,
    source,
    partPath,
    task,
    body,
    isWhole: async () => Buffer.compare(await readFile(partPath), body) === 0,
    // Its bytes never went down, and no range of it was empty, whenever bytes came.
    isSteady: () => isSteady,
  };
}

// How many connections were open after each addition: those asked within half a second of one
// another are of one step.
function stepsOf(asked: readonly AskedRange[]): number[] {
  const steps: number[] = [];
  let last = -Infinity;
  for (const { at, among } of asked) {
    if (among <= (steps.at(-1) ?? 0)) continue;
    if (at - last < 500) steps.pop();
    steps.push(among);
    last = at;
  }
  return steps;
}

describe.concurrent(
  'a download begins with one connection, and adds others while they help',
  () => {
    it(
      'goes 1, 2, 4, 8 from a host that holds each connection to a speed',
      async (context) => {
        const { expect } = context;
        const download = await aDownload(context, 48, { bytesPerSecond: MIB });

        await download.task.run(never);

        expect(stepsOf(download.source.asked)).toEqual([1, 2, 4, 8]);
        expect(download.source.most).toBe(8);
        expect(await download.isWhole()).toBe(true);
        expect(download.isSteady()).toBe(true);
      },
      LONG,
    );

    it(
      'goes on to a most that is no power of two',
      async (context) => {
        const { expect } = context;
        const download = await aDownload(context, 96, { bytesPerSecond: MIB }, { connections: 12 });

        await download.task.run(never);

        expect(stepsOf(download.source.asked)).toEqual([1, 2, 4, 8, 12]);
        expect(download.source.most).toBe(12);
        expect(await download.isWhole()).toBe(true);
      },
      LONG,
    );

    it(
      'never adds one when one is the most',
      async (context) => {
        const { expect } = context;
        const download = await aDownload(context, 8, { bytesPerSecond: MIB }, { connections: 1 });

        await download.task.run(never);

        expect(download.source.asked).toHaveLength(1);
        expect(await download.isWhole()).toBe(true);
      },
      LONG,
    );

    it(
      'stops at two from a host with one speed for all, and keeps the second open',
      async (context) => {
        const { expect } = context;
        const { source, task, isWhole } = await aDownload(context, 30, {
          totalBytesPerSecond: 3 * MIB,
        });
        const running = task.run(never);
        await until(() => source.asked.length > 1);
        // Its step is measured a second and a half after it opened.
        const second = source.asked[1]?.at ?? 0;
        await until(() => performance.now() - second > 3500);
        expect(source.now).toBe(2);

        await running;

        expect(source.most).toBe(2);
        expect(await isWhole()).toBe(true);
      },
      LONG,
    );

    it('asks a file with less than five seconds left once, over one connection', async (context) => {
      const { expect } = context;
      const download = await aDownload(context, 18, { bytesPerSecond: 4 * MIB });

      await download.task.run(never);

      expect(download.source.asked).toHaveLength(1);
      expect(await download.isWhole()).toBe(true);
    });

    it('adds a second with more than five seconds left, and no third with less', async (context) => {
      const { expect } = context;
      const download = await aDownload(context, 32, { bytesPerSecond: 4 * MIB });

      await download.task.run(never);

      expect(stepsOf(download.source.asked)).toEqual([1, 2]);
      expect(download.source.most).toBe(2);
      expect(await download.isWhole()).toBe(true);
    });

    it('cuts a small file in no range of less than 1 MiB', async (context) => {
      const { expect } = context;
      const download = await aDownload(context, 8, { bytesPerSecond: MIB });

      await download.task.run(never);

      expect(download.source.asked.length).toBeGreaterThan(1);
      // Each after the first is the second half of what another had left.
      for (const { start, end } of download.source.asked) {
        expect(end - start).toBeGreaterThanOrEqual(MIB);
      }
      expect(await download.isWhole()).toBe(true);
    });
  },
);

describe.concurrent('a connection added and refused is given up', () => {
  it.for([503, 'drop', 403, 204] as const)(
    'asks a host that sends two at once and answers %s to a third once for each it added',
    { timeout: LONG },
    async (refusal, context) => {
      const { expect } = context;
      const { source, task, isWhole, isSteady } = await aDownload(context, 40, {
        bytesPerSecond: 2 * MIB,
        // The third and the fourth are the two of the step from two to four. A served connection
        // that asks for its next range before its host let go of its last may meet a refusal too:
        // it asks again after any that may heal, which a 403 may not.
        refuses: ({ nth, sending }) =>
          sending >= 2 && (refusal !== 403 || nth <= 4) ? refusal : undefined,
      });

      await task.run(never);

      expect(source.asked.slice(0, 4).map(({ among }) => among)).toEqual([1, 2, 3, 4]);
      expect(source.asked.slice(4).every(({ among }) => among <= 2)).toBe(true);
      expect(task.refused).toBe(refusal === 503);
      expect(await isWhole()).toBe(true);
      expect(isSteady()).toBe(true);
    },
  );

  it(
    'adds no more after some of a step were refused, though the others helped',
    async (context) => {
      const { expect } = context;
      const { source, task, isWhole } = await aDownload(
        context,
        64,
        { bytesPerSecond: MIB, refuses: ({ sending }) => (sending >= 6 ? 503 : undefined) },
        { connections: 16 },
      );

      await task.run(never);

      expect(source.most).toBe(8);
      expect(source.asked.filter(({ among }) => among > 6)).toHaveLength(2);
      expect(await isWhole()).toBe(true);
    },
    LONG,
  );

  // Two served; the first ends its range, and is refused another until it is out of attempts.
  it('adds no more after a connection it was serving is refused to its last attempt', async (context) => {
    const { expect } = context;
    const http = new HttpSource('scia-test');
    const secondServed = Promise.withResolvers<undefined>();
    let asks = 0;
    const source = countingSource({
      probe: (...asked) => http.probe(...asked),
      open: async (...asked) => {
        asks += 1;
        const [ask, body] = [asks, asks > 2 && asks <= 7 ? undefined : await http.open(...asked)];
        if (body === undefined) {
          throw new RemoteError(DownloadFailure.HttpStatus, true, 'busy', { status: 503 });
        }
        return (async function* () {
          for await (const chunk of body) {
            yield chunk;
            if (ask === 1) await secondServed.promise;
            if (ask === 2) secondServed.resolve(undefined);
          }
        })();
      },
    });
    const { task, isWhole } = await aDownload(
      context,
      16,
      { bytesPerSecond: 8 * MIB },
      {
        source,
        segments: [
          { start: 0, end: MIB / 4, downloaded: 0 },
          { start: MIB / 4, end: 16 * MIB, downloaded: 0 },
        ],
        growthRule: { settleMs: 0, measureMs: 400, gain: 0, secondsLeft: 0 },
      },
    );

    await task.run(never);

    expect(source.asked.slice(0, 7).map(({ among }) => among)).toEqual([1, 2, 2, 2, 2, 2, 2]);
    expect(source.asked.slice(7).every(({ among }) => among === 1)).toBe(true);
    expect(await isWhole()).toBe(true);
  });

  // Three ranges of an earlier run after the first: the second connection takes back the range of the
  // third, which ends where the fourth's begins.
  it('gives up only the connection whose range went back, not the one after it', async (context) => {
    const { expect } = context;
    const http = new HttpSource('scia-test');
    const fourthServed = Promise.withResolvers<undefined>();
    const thirdGivenUp = Promise.withResolvers<undefined>();
    let asks = 0;
    const source = countingSource({
      probe: (...asked) => http.probe(...asked),
      open: async (...asked) => {
        asks += 1;
        const ask = asks;
        const body = await http.open(...asked);
        return (async function* () {
          if (ask === 3) {
            // Answered, with a body that never comes.
            await once(asked[3], 'abort').then(() => {
              thirdGivenUp.resolve(undefined);
            });
            asked[3].throwIfAborted();
          }
          if (ask === 4) {
            await thirdGivenUp.promise;
            // The third's own end is told to nobody.
            // eslint-disable-next-line scia/no-fixed-sleep -- the case itself: too short a wait lets the fault by, and never fails a good run
            await sleep(50);
            fourthServed.resolve(undefined);
          }
          for await (const chunk of body) {
            yield chunk;
            if (ask === 1) await fourthServed.promise;
          }
        })();
      },
    });
    const { task, isWhole } = await aDownload(
      context,
      16,
      {},
      {
        source,
        connections: 4,
        segments: [0, 4, 8, 12].map((from) => ({
          start: from * MIB,
          end: (from + 4) * MIB,
          downloaded: 0,
        })),
        growthRule: EVERY_STEP,
      },
    );

    await task.run(never);

    const asked = source.asked.map(({ start, end }) => [start / MIB, end / MIB]);
    expect(asked.slice(0, 5)).toEqual([
      [0, 4],
      [4, 8],
      [8, 12],
      [12, 16],
      [8, 12],
    ]);
    expect(await isWhole()).toBe(true);
  });

  it.for([429, 403, 'silence'] as const)(
    'brings the whole file over the one request of a host that answers %s to any other',
    { timeout: LONG },
    async (refusal, context) => {
      const { expect } = context;
      const { source, task, isWhole, isSteady } = await aDownload(context, 20, {
        bytesPerSecond: 2 * MIB,
        refuses: ({ nth }) => (nth > 1 ? refusal : undefined),
      });
      const startedAt = performance.now();

      await task.run(never);

      // Ten seconds of the one connection; thirty more before a silent host is given up on.
      expect(performance.now() - startedAt).toBeLessThan(20_000);
      expect(source.asked).toHaveLength(2);
      expect(await isWhole()).toBe(true);
      expect(isSteady()).toBe(true);
    },
  );

  // Its request ends where the range was cut: only a new one goes on from there.
  it(
    'does not wait for a silent host at the end of a file asked in ranges of a size',
    async (context) => {
      const { expect } = context;
      let silenced = 0;
      const { task, isWhole, isSteady } = await aDownload(
        context,
        14,
        {
          bytesPerSecond: 2 * MIB,
          // The first request of the file's second half is the added connection's.
          refuses: ({ start }) =>
            start >= 7 * MIB && (silenced += 1) === 1 ? 'silence' : undefined,
        },
        { requestBytes: 2 * MIB },
      );
      const startedAt = performance.now();

      await task.run(never);

      expect(performance.now() - startedAt).toBeLessThan(20_000);
      expect(silenced).toBeGreaterThan(1);
      expect(await isWhole()).toBe(true);
      expect(isSteady()).toBe(true);
    },
    LONG,
  );

  it(
    'does not wait for a silent host at the end of a range that was there before a pause',
    async (context) => {
      const { expect } = context;
      const { source, task, body, partPath, isWhole, isSteady } = await aDownload(
        context,
        24,
        {
          bytesPerSecond: 2 * MIB,
          refuses: ({ nth }) => (nth === 2 ? 'silence' : undefined),
        },
        {
          segments: [
            { start: 0, end: 12 * MIB, downloaded: MIB },
            { start: 12 * MIB, end: 24 * MIB, downloaded: 4 * MIB },
          ],
        },
      );
      const kept = Buffer.alloc(body.length);
      body.copy(kept, 0, 0, MIB);
      body.copy(kept, 12 * MIB, 12 * MIB, 16 * MIB);
      await writeFile(partPath, kept);
      const startedAt = performance.now();

      await task.run(never);

      expect(performance.now() - startedAt).toBeLessThan(20_000);
      // The bytes kept of either range are asked by nobody.
      expect(source.asked.slice(0, 2).map(({ start }) => start / MIB)).toEqual([1, 16]);
      expect(source.asked.slice(2).every(({ start }) => start >= 16 * MIB)).toBe(true);
      expect(await isWhole()).toBe(true);
      expect(isSteady()).toBe(true);
    },
    LONG,
  );
});

// A range goes back at any moment: before the connection it was cut from reaches the cut, as it
// writes the bytes around it, or after. Short downloads, the second connection of each refused, and
// one spec at a time: under more load the cut is always reached too late to be met.
describe('no byte is lost or written twice when a range goes back', () => {
  const ROUNDS = 40;
  const TOGETHER = 10;
  // The second connection opens at once.
  const QUICK: GrowthRule = { settleMs: 0, measureMs: 5, gain: 0, secondsLeft: 0 };
  const REFUSALS = [
    () => new RemoteError(DownloadFailure.HttpStatus, true, 'busy', { status: 429 }),
    () => new RemoteError(DownloadFailure.HttpStatus, false, 'refused', { status: 403 }),
    () => new RemoteError(DownloadFailure.Network, true, 'dropped'),
    () => new RemoteError(DownloadFailure.HttpStatus, true, 'no content', { status: 204 }),
  ] as const;

  // How many of the rounds' files came whole, each asked through a source of its own and with every
  // read booked before it was made.
  async function wholeOf(
    context: Context,
    connections: number,
    openOf: (round: number, open: RemoteSource['open']) => RemoteSource['open'],
  ): Promise<number> {
    const body = bytes.subarray(0, 8 * MIB);
    const server = await aHost(context, body, { bytesPerSecond: 24 * MIB });
    const folder = await aFolder(context);
    const http = new HttpSource('scia-test');
    let whole = 0;
    let begun = 0;
    const next = async () => {
      while (begun < ROUNDS) {
        const round = (begun += 1);
        const partPath = join(folder, `${String(round)}.scia`);
        let [isBooked, isAllBooked] = [false, true];
        await new DownloadTask({
          source: {
            probe: (...asked) => http.probe(...asked),
            open: openOf(round, (...asked) => http.open(...asked)),
          },
          url: server.url,
          headers: {},
          partPath,
          totalBytes: body.length,
          resumable: true,
          connections,
          segments: [{ start: 0, end: body.length, downloaded: 0 }],
          onBytes: () => undefined,
          retryDelayMs: () => 1,
          growthRule: QUICK,
          allowance: () => ({
            next: () => {
              isBooked = true;
              return { ms: 0, over: () => Promise.resolve() };
            },
            took: () => {
              isAllBooked &&= isBooked;
              isBooked = false;
            },
            settle: () => undefined,
          }),
        })
          .run(never)
          .catch(() => undefined);
        if (isAllBooked && Buffer.compare(await readFile(partPath), body) === 0) whole += 1;
      }
    };
    await Promise.all(Array.from({ length: TOGETHER }, next));
    return whole;
  }

  it('from a host that serves one request and refuses the others after any wait', async (context) => {
    const { expect } = context;
    const whole = await wholeOf(context, 8, (round, open) => {
      let asks = 0;
      return async (...asked) => {
        asks += 1;
        if (asks === 1) return open(...asked);
        // eslint-disable-next-line scia/no-fixed-sleep -- the case itself: a refusal at a moment of chance
        if (asks === 2) await sleep(Math.random() * 260, undefined, { signal: asked[3] });
        throw REFUSALS[round % REFUSALS.length]!();
      };
    });

    expect(whole).toBe(ROUNDS);
  });

  it('from a host that never answers the second request, and serves the others', async (context) => {
    const { expect } = context;
    const whole = await wholeOf(context, 2, (_round, open) => {
      let asks = 0;
      return async (...asked) => {
        asks += 1;
        if (asks === 2) await once(asked[3], 'abort');
        return open(...asked);
      };
    });

    expect(whole).toBe(ROUNDS);
  });
});

describe.concurrent('no connection is added while a speed limit holds the download', () => {
  const under = (throttle: Throttle) => ({
    allowance: (expectedBytes: number | null) => throttle.allowance(expectedBytes),
  });

  it(
    'stays on one under a limit it reaches alone',
    async (context) => {
      const { expect } = context;
      const { source, task, isWhole } = await aDownload(context, 10, {}, under(new Throttle(MIB)));

      await task.run(never);

      expect(source.asked).toHaveLength(1);
      expect(await isWhole()).toBe(true);
    },
    LONG,
  );

  it(
    'grows under a limit it does not reach',
    async (context) => {
      const { expect } = context;
      const { source, task, isWhole } = await aDownload(
        context,
        40,
        { bytesPerSecond: MIB },
        under(new Throttle(8 * MIB)),
      );

      await task.run(never);

      expect(source.most).toBe(8);
      expect(await isWhole()).toBe(true);
    },
    LONG,
  );

  it(
    'grows once the limit is lifted while it runs',
    async (context) => {
      const { expect } = context;
      const throttle = new Throttle(MIB / 2);
      const { source, task, isWhole } = await aDownload(
        context,
        24,
        { bytesPerSecond: 2 * MIB },
        under(throttle),
      );
      const running = task.run(never);
      await until(() => source.asked.length > 0);
      const from = performance.now();
      await until(() => performance.now() - from > 3500);
      expect(source.asked).toHaveLength(1);

      throttle.limit(null);
      await running;

      expect(source.most).toBeGreaterThan(1);
      expect(await isWhole()).toBe(true);
    },
    LONG,
  );

  it(
    'stays on one under a limit of its own',
    async (context) => {
      const { expect } = context;
      const { downloads, source, folder } = await aManager(context);
      const body = bytes.subarray(0, 10 * MIB);
      const { url } = await aHost(context, body);
      const [added] = await downloads.offer([new URL('own.iso', url).href]);
      downloads.limitSpeed(added!.id, MIB);

      downloads.start(added!.id);
      await until(() => downloads.find(added!.id).status === DownloadStatus.Completed, LONG);

      expect(source.asked).toHaveLength(1);
      expect(Buffer.compare(await readFile(join(folder, 'downloads', 'own.iso')), body)).toBe(0);
    },
    LONG,
  );
});

async function aManager(context: Context, overrides: Partial<ManagerDeps> = {}) {
  const folder = await aFolder(context);
  const source = countingSource(new HttpSource('scia-test'));
  const downloads = await DownloadManager.open({
    source,
    store: new JsonStateStore(join(folder, 'data', 'state.json')),
    defaultDirectory: join(folder, 'downloads'),
    logger: silentLogger,
    retryDelayMs: () => 1,
    ...overrides,
  });
  // Clean-ups run last first: before the folder it writes to is removed.
  context.onTestFinished(() => downloads.close());
  return { downloads, source, folder };
}

describe.concurrent('each start of a download begins again with one', () => {
  it(
    'after a pause with several ranges begun, from the bytes it kept',
    async (context) => {
      const { expect } = context;
      const { downloads, source, folder } = await aManager(context);
      const body = bytes.subarray(0, 24 * MIB);
      const { url } = await aHost(context, body, { bytesPerSecond: 2 * MIB, fileName: 'a.bin' });
      const [added] = downloads.add({ urls: [url] });
      const now = () => downloads.find(added!.id);
      await until(() => now().segments.filter(({ downloaded }) => downloaded > 0).length === 2);
      await downloads.pause(added!.id);
      const [kept, before] = [now().downloadedBytes, source.asked.length];

      downloads.resume(added!.id);
      await until(() => source.asked.length > before);
      expect(now().downloadedBytes).toBeGreaterThanOrEqual(kept);
      await until(() => now().status === DownloadStatus.Completed, LONG);

      const after = source.asked.slice(before);
      expect(after[0]!.start).toBeGreaterThan(0);
      expect(stepsOf(after)).toEqual([1, 2]);
      expect(Buffer.compare(await readFile(join(folder, 'downloads', 'a.bin')), body)).toBe(0);
    },
    LONG,
  );

  it(
    'for a second file of a host where others helped',
    async (context) => {
      const { expect } = context;
      const { downloads, source } = await aManager(context);
      const { url } = await aHost(context, bytes.subarray(0, 24 * MIB), {
        bytesPerSecond: 2 * MIB,
      });
      const [first] = downloads.add({ urls: [url] });
      await until(() => downloads.find(first!.id).status === DownloadStatus.Completed, LONG);
      expect(source.most).toBe(2);
      const before = source.asked.length;

      downloads.add({ urls: [`${url}?second`] });
      await until(() => source.asked.length > before + 1);

      expect(stepsOf(source.asked.slice(before))).toEqual([1, 2]);
    },
    LONG,
  );

  it(
    'for a link its service gives again in the same run, and may grow though the last had stopped',
    async (context) => {
      const { expect } = context;
      const body = bytes.subarray(0, 40 * MIB);
      const shared = await aHost(context, body, { totalBytesPerSecond: 3 * MIB });
      const held = await aHost(context, body, { bytesPerSecond: MIB });
      const links = [shared.url, held.url];
      const resolver: LinkResolver = {
        hasService: () => true,
        serviceFor: () => Promise.resolve('alldebrid'),
        unlock: () => Promise.resolve({ url: links.shift() ?? '', fileName: 'Film.mkv' }),
        nameOf: () => Promise.resolve(undefined),
        open: () => Promise.resolve(BundleFailure.Empty),
      };
      const { downloads, source } = await aManager(context, { resolver });
      downloads.add({ urls: ['https://hoster.example/film'] });
      await until(() => source.asked.length > 1);
      const second = source.asked[1]!.at;
      await until(() => performance.now() - second > 3500);
      expect(source.asked).toHaveLength(2);

      shared.expireLinks(410);
      const again = () => stepsOf(source.asked.filter(({ url }) => url === held.url));
      await until(() => again().length > 1);

      expect(again()).toEqual([1, 2]);
      expect(links).toEqual([]);
    },
    LONG,
  );

  it(
    'for the sound of a picture that had stopped at two',
    async (context) => {
      const { expect } = context;
      const [picture, sound] = [bytes.subarray(0, 24 * MIB), bytes.subarray(0, 16 * MIB)];
      const shared = await aHost(context, picture, { totalBytesPerSecond: 3 * MIB });
      const held = await aHost(context, sound, { bytesPerSecond: MIB });
      const source = countingSource(new HttpSource('scia-test'));
      const fileOf = (url: string, totalBytes: number) => ({
        url,
        headers: {},
        totalBytes,
        resumable: true,
        requestBytes: null,
      });
      const both = picture.length + sound.length;
      const stop = new AbortController();
      const running = new PairTask({
        source,
        picture: fileOf(shared.url, picture.length),
        sound: fileOf(held.url, sound.length),
        partPath: join(await aFolder(context), 'Made.mp4.scia'),
        join: () => Promise.resolve(),
        connections: 8,
        segments: [{ start: 0, end: both, downloaded: 0 }],
        onBytes: () => undefined,
      }).run(stop.signal);
      const ended = running.catch(() => undefined);
      const stepsFrom = (host: { readonly url: string }) =>
        stepsOf(source.asked.filter(({ url }) => url === host.url));
      await until(() => stepsFrom(held).length > 1, LONG);
      stop.abort();
      await ended;

      expect(stepsFrom(shared)).toEqual([1, 2]);
      expect(stepsFrom(held)).toEqual([1, 2]);
    },
    LONG,
  );
});
