import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { DownloadFailure, DownloadStatus, WaitCause } from '@scia/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DownloadManager, type ManagerDeps } from './download-manager.ts';
import { HttpSource } from './http-source.ts';
import type { LinkResolver } from './link-resolver.ts';
import { ServiceError } from './service-error.ts';
import { JsonStateStore } from './state-store.ts';
import { recordingLogger, scratchFolder, until } from './testing/scratch.ts';

const MIB = 1024 * 1024;
const BODY = randomBytes(2 * MIB + 5);

let folder: Awaited<ReturnType<typeof scratchFolder>>;
let hosts: Host[];
let manager: DownloadManager | undefined;
let logger: ReturnType<typeof recordingLogger>;

beforeEach(async () => {
  folder = await scratchFolder();
  hosts = [];
  logger = recordingLogger();
});
afterEach(async () => {
  await manager?.close();
  manager = undefined;
  await Promise.all(hosts.map((host) => host.goDown()));
  await folder.remove();
});

type Answer = (path: string, response: ServerResponse) => boolean;

// A host of one file that goes down, its port closed and its connections cut, and comes back on the
// same port. `holdAt` bytes of each body are sent, and the rest once `release` is called.
class Host {
  asked: string[] = [];
  // Answers in the place of the file, when it says it did.
  instead: Answer = () => false;
  holdAt: number | undefined;
  ranges = true;
  #server: Server | undefined;
  #port = 0;
  #held: (() => void)[] = [];

  async comeUp(): Promise<this> {
    this.#server = createServer((request, response) => {
      const path = request.url ?? '';
      this.asked.push(path);
      if (this.instead(path, response)) return;
      const said = this.ranges
        ? /^bytes=(\d+)-(\d+)$/.exec(request.headers.range ?? '')
        : undefined;
      const start = Number(said?.[1] ?? 0);
      const end = Math.min(Number(said?.[2] ?? BODY.length - 1), BODY.length - 1);
      const body = BODY.subarray(start, end + 1);
      response.writeHead(said ? 206 : 200, {
        'content-length': body.length,
        etag: '"v1"',
        ...(said && {
          'content-range': `bytes ${String(start)}-${String(end)}/${String(BODY.length)}`,
        }),
      });
      if (this.holdAt === undefined || body.length <= this.holdAt) {
        response.end(body);
        return;
      }
      response.write(body.subarray(0, this.holdAt));
      this.#held.push(() => response.end(body.subarray(this.holdAt)));
    });
    const server = this.#server;
    await new Promise<void>((resolve) => server.listen(this.#port, '127.0.0.1', resolve));
    this.#port = (server.address() as AddressInfo).port;
    return this;
  }

  async goDown(): Promise<void> {
    const server = this.#server;
    this.#server = undefined;
    this.#held = [];
    if (server === undefined) return;
    const closed = new Promise((resolve) => server.close(resolve));
    server.closeAllConnections();
    await closed;
  }

  release(): void {
    this.holdAt = undefined;
    for (const go of this.#held.splice(0)) go();
  }

  link(name: string): string {
    return `http://127.0.0.1:${String(this.#port)}/${name}`;
  }
}

async function aHost(): Promise<Host> {
  const host = await new Host().comeUp();
  hosts.push(host);
  return host;
}

async function open(deps: Partial<ManagerDeps> = {}): Promise<DownloadManager> {
  manager = await DownloadManager.open({
    source: new HttpSource('scia-test'),
    store: new JsonStateStore(join(folder.path, 'data', 'state.json')),
    defaultDirectory: join(folder.path, 'downloads'),
    logger,
    retryDelayMs: () => 1,
    waitMs: () => 50,
    ...deps,
  });
  return manager;
}

const all = (downloads: DownloadManager) => downloads.snapshot().downloads;
const isWaiting = (downloads: DownloadManager, cause: WaitCause = WaitCause.Host) =>
  all(downloads).every(
    ({ status, waiting }) => status === DownloadStatus.Queued && waiting === cause,
  );
const areDone = (downloads: DownloadManager) =>
  all(downloads).every(({ status }) => status === DownloadStatus.Completed);
const bytesOf = ({ directory, fileName }: { directory: string; fileName: string }) =>
  readFile(join(directory, fileName));

describe('a host that does not answer (#724)', () => {
  it('is waited for, and its download goes on by itself from the bytes it has', async () => {
    const host = await aHost();
    host.holdAt = 256 * 1024;
    const downloads = await open();
    const [added] = downloads.add({ urls: [host.link('a.bin')] });
    await until(() => downloads.find(added!.id).downloadedBytes > 0);

    await host.goDown();
    await until(() => isWaiting(downloads));
    const kept = downloads.find(added!.id);
    expect(kept.downloadedBytes).toBeGreaterThan(0);
    expect(kept).toMatchObject({ failure: null, failures: 0 });

    host.holdAt = undefined;
    await host.comeUp();
    await until(() => areDone(downloads));
    expect(downloads.find(added!.id).waiting).toBeNull();
    expect(Buffer.compare(await bytesOf(downloads.find(added!.id)), BODY)).toBe(0);
    expect(logger.lines.join('\n')).not.toContain('download_failed');
  });

  it('lets the others of a host go on, whichever of them is the one with the trouble', async () => {
    const host = await aHost();
    const dead = await aHost();
    const nowhere = dead.link('a');
    await dead.goDown();
    host.instead = (path, response) => {
      if (path !== '/a') return false;
      response.writeHead(302, { location: nowhere }).end();
      return true;
    };
    const downloads = await open();
    const [first, ...others] = downloads.add({
      urls: ['a', 'b', 'c'].map((name) => host.link(name)),
    });

    await until(() =>
      others.every(({ id }) => downloads.find(id).status === DownloadStatus.Completed),
    );
    expect(downloads.find(first!.id).status).not.toBe(DownloadStatus.Completed);
  });

  it('is waited for once, however many downloads the line drops', async () => {
    const host = await aHost();
    host.holdAt = 256 * 1024;
    const rounds: number[] = [];
    const downloads = await open({ waitMs: (round) => (rounds.push(round), 60_000) });
    downloads.updateSettings({ maxConcurrentDownloads: 5 });
    downloads.add({ urls: ['a', 'b', 'c', 'd', 'e'].map((name) => host.link(name)) });
    await until(() => all(downloads).every(({ downloadedBytes }) => downloadedBytes > 0));

    await host.goDown();
    await until(() => isWaiting(downloads));
    expect(rounds).toEqual([1]);
  });

  it('is asked once at each try after the first, to leave the place sooner', async () => {
    const host = await aHost();
    host.instead = (_path, response) => {
      response.destroy();
      return true;
    };
    const downloads = await open({ waitMs: (round) => (round < 3 ? 1 : 60_000) });
    downloads.add({ urls: [host.link('a')] });

    // Five of the first try, then one of the second and one of the third.
    await until(() => host.asked.length >= 7 && isWaiting(downloads));
    expect(host.asked).toHaveLength(7);
  });

  it('is said once in the log, however many times it is asked again', async () => {
    const host = await aHost();
    await host.goDown();
    let rounds = 0;
    const downloads = await open({ waitMs: (round) => ((rounds = round), 1) });
    downloads.add({ urls: [host.link('a.bin')] });

    await until(() => rounds >= 4);
    expect(logger.lines.filter((line) => line.includes('waiting_for_an_answer'))).toHaveLength(1);
  });

  it('is waited for by all its downloads together, and holds back none of another host', async () => {
    const down = await aHost();
    await down.goDown();
    const downloads = await open({ waitMs: () => 60_000 });
    downloads.updateSettings({ maxConcurrentDownloads: 1 });
    downloads.add({ urls: ['a', 'b', 'c'].map((name) => down.link(name)) });
    // One was tried, and none of the others takes its turn at a line that is down.
    await until(() => isWaiting(downloads));

    const up = await aHost();
    const [other] = downloads.add({ urls: [up.link('other.bin')] });
    await until(() => downloads.find(other!.id).status === DownloadStatus.Completed);
  });

  it('is asked at once when the person says so, by Start now or a pause and a resume', async () => {
    const host = await aHost();
    await host.goDown();
    const downloads = await open({ waitMs: () => 60_000 });
    const [one, two] = downloads.add({ urls: [host.link('a'), host.link('b')] });
    await until(() => isWaiting(downloads));
    await host.comeUp();

    await downloads.pause(two!.id);
    expect(downloads.find(two!.id).waiting).toBeNull();
    await downloads.startNow(one!.id);
    await until(() => downloads.find(one!.id).status === DownloadStatus.Completed);
    downloads.resume(two!.id);
    await until(() => areDone(downloads));
  });

  it('starts by itself a download whose engine began before the line was up (#725)', async () => {
    const host = await aHost();
    host.holdAt = 256 * 1024;
    const before = await open();
    before.add({ urls: [host.link('a.bin')] });
    await until(() => all(before)[0]!.downloadedBytes > 0);
    await before.close();
    await host.goDown();

    const downloads = await open();
    await until(() => isWaiting(downloads));
    host.holdAt = undefined;
    await host.comeUp();
    await until(() => areDone(downloads));
  });

  it('fails a file whose bytes never come while its host sends another, and does not try it without end', async () => {
    const host = await aHost();
    let tries = 0;
    host.instead = (path, response) => {
      if (path === '/slow') {
        response.writeHead(200);
        const more = setInterval(() => response.write('x'), 5);
        response.on('close', () => {
          clearInterval(more);
        });
        return true;
      }
      // Its first request is answered, every other is cut.
      tries += 1;
      if (tries % 100 === 1) return false;
      response.destroy();
      return true;
    };
    const downloads = await open();
    const [slow] = downloads.add({ urls: [host.link('slow')] });
    await until(() => downloads.find(slow!.id).downloadedBytes > 0);
    const [cut] = downloads.add({ urls: [host.link('cut')] });

    await until(() => downloads.find(cut!.id).status === DownloadStatus.Failed);
    expect(downloads.find(cut!.id).failure).toBe(DownloadFailure.Network);
  });

  it('is not waited for by a download whose bytes a pause loses', async () => {
    const host = await aHost();
    host.ranges = false;
    host.holdAt = 256 * 1024;
    const downloads = await open();
    downloads.add({ urls: [host.link('a.bin')] });
    await until(() => all(downloads)[0]!.downloadedBytes > 0);

    await host.goDown();
    await until(() => all(downloads)[0]!.status === DownloadStatus.Failed);
    expect(all(downloads)[0]!.failure).toBe(DownloadFailure.Network);
  });

  it('fails a file of a host that is there: another of its files comes meanwhile', async () => {
    const host = await aHost();
    host.instead = (path, response) => {
      if (path === '/broken') {
        response.destroy();
        return true;
      }
      if (path !== '/slow') return false;
      response.writeHead(200);
      const more = setInterval(() => response.write('x'), 5);
      response.on('close', () => {
        clearInterval(more);
      });
      return true;
    };
    const downloads = await open({ retryDelayMs: () => 60, hostIsThereMs: 150 });
    const [slow] = downloads.add({ urls: [host.link('slow')] });
    await until(() => downloads.find(slow!.id).downloadedBytes > 0);
    const [broken] = downloads.add({ urls: [host.link('broken')] });

    await until(() => downloads.find(broken!.id).status === DownloadStatus.Failed);
    expect(downloads.find(broken!.id).failure).toBe(DownloadFailure.Network);
  });

  it('starts nothing once the engine has stopped', async () => {
    const host = await aHost();
    await host.goDown();
    const downloads = await open({ waitMs: () => 20 });
    downloads.add({ urls: [host.link('a')] });
    await until(() => isWaiting(downloads));
    await downloads.close();
    await host.comeUp();
    const again = await open();
    await until(() => areDone(again));
    expect(host.asked.filter((path) => path === '/a').length).toBeLessThan(10);
  });
});

describe('the first request of a download (#725)', () => {
  const failsOnce = (fail: (response: ServerResponse) => void): Answer => {
    let left = 1;
    return (_path, response) => {
      if (left === 0) return false;
      left -= 1;
      fail(response);
      return true;
    };
  };

  it.each([
    ['an error of the host', (response: ServerResponse) => response.writeHead(500).end()],
    ['a dropped connection', (response: ServerResponse) => response.destroy()],
  ])('is made again after %s', async (_what, fail) => {
    const host = await aHost();
    host.instead = failsOnce(fail);
    const downloads = await open({ waitMs: () => 60_000 });
    downloads.add({ urls: [host.link('a.bin')] });

    await until(() => areDone(downloads));
  });

  it('is not made again after a refusal, and an error that lasts fails the download', async () => {
    const host = await aHost();
    host.instead = (path, response) => {
      response.writeHead(path === '/gone' ? 404 : 500).end();
      return true;
    };
    const downloads = await open();
    downloads.add({ urls: [host.link('gone'), host.link('broken')] });

    await until(() => all(downloads).every(({ status }) => status === DownloadStatus.Failed));
    expect(host.asked.filter((path) => path === '/gone')).toHaveLength(1);
    expect(host.asked.filter((path) => path === '/broken')).toHaveLength(5);
  });
});

describe('a service that does not answer (#726)', () => {
  const unlocking = (host: Host, refusal: () => ServiceError | undefined) => {
    const asked: string[] = [];
    const resolver: LinkResolver = {
      hasService: () => true,
      nameOf: () => Promise.resolve(undefined),
      open: () => Promise.reject(new Error('Opens nothing.')),
      serviceFor: () => Promise.resolve('alldebrid'),
      unlock: (_service, url) => {
        asked.push(url);
        const error = refusal();
        return error === undefined
          ? Promise.resolve({ url: host.link(new URL(url).pathname.slice(1)), fileName: undefined })
          : Promise.reject(error);
      },
    };
    return { asked, resolver };
  };
  const urls = Array.from({ length: 12 }, (_, n) => `https://hoster.test/file${String(n)}`);

  it('is waited for by the whole queue, none of which fails, and all go on', async () => {
    const host = await aHost();
    let down = true;
    const { asked, resolver } = unlocking(host, () =>
      down
        ? new ServiceError('alldebrid', 'SERVICE_UNAVAILABLE', 'Maintenance.', { passing: true })
        : undefined,
    );
    const downloads = await open({ resolver });
    const added = downloads.add({ urls });
    await until(() => asked.length >= urls.length);
    const waiting = () => added.some(({ id }) => downloads.find(id).waiting === WaitCause.Service);
    await until(waiting);
    expect(all(downloads).some(({ status }) => status === DownloadStatus.Failed)).toBe(false);

    down = false;
    await until(() => areDone(downloads));
  });

  it('gives another link when the server of the one it gave does not come back', async () => {
    const gone = await aHost();
    const host = await aHost();
    let server = gone;
    const asked: string[] = [];
    const { resolver } = unlocking(host, () => undefined);
    await gone.goDown();
    const downloads = await open({
      resolver: {
        ...resolver,
        unlock: (_service, url) => {
          asked.push(url);
          const link = { url: server.link('a.bin'), fileName: undefined };
          server = host;
          return Promise.resolve(link);
        },
      },
    });
    downloads.add({ urls: urls.slice(0, 1) });

    await until(() => areDone(downloads));
    expect(asked).toHaveLength(2);
  });

  it('gives the others their links when it never answers for the first', async () => {
    const host = await aHost();
    let down = true;
    const { resolver } = unlocking(host, () => undefined);
    const passing = () =>
      new ServiceError('alldebrid', 'SERVICE_UNAVAILABLE', 'No answer.', { passing: true });
    const downloads = await open({
      resolver: {
        ...resolver,
        unlock: (service, url, signal) =>
          down || url === urls[0]
            ? Promise.reject(passing())
            : resolver.unlock(service, url, signal),
      },
    });
    const [, ...others] = downloads.add({ urls: urls.slice(0, 6) });
    await until(() => isWaiting(downloads, WaitCause.Service));

    down = false;
    await until(() =>
      others.every(({ id }) => downloads.find(id).status === DownloadStatus.Completed),
    );
  });

  it('is not waited for when it refuses a link', async () => {
    const host = await aHost();
    const { resolver } = unlocking(
      host,
      () => new ServiceError('alldebrid', 'LINK_DOWN', 'No longer there.'),
    );
    const downloads = await open({ resolver });
    downloads.add({ urls: urls.slice(0, 2) });

    await until(() => all(downloads).every(({ status }) => status === DownloadStatus.Failed));
  });
});
