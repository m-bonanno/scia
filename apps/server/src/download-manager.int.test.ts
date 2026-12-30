import { randomBytes, randomUUID } from 'node:crypto';
import { getEventListeners } from 'node:events';
import {
  closeSync,
  existsSync,
  fstatSync,
  openSync,
  readFileSync,
  readSync,
  statSync,
} from 'node:fs';
import {
  type FileHandle,
  mkdir,
  open as openFile,
  readdir,
  readFile,
  stat,
  rm,
  writeFile,
} from 'node:fs/promises';
import { join, parse, sep } from 'node:path';
import { IntegrationId } from '@scia/contracts';
import { DownloadFailure, DownloadStatus, FileKind } from '@scia/core';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import {
  DownloadManager,
  type ManagerDeps,
  ManagerRefusal,
  PART_SUFFIX,
} from './download-manager.ts';
import { DownloadTask } from './download-task.ts';
import { HttpSource } from './http-source.ts';
import { piecesOf } from './hls-task.ts';
import { markerFor } from './origin-mark.ts';
import { FileReplaced } from './remote-source.ts';
import { runProgram, sparseMarkerFor } from './sparse-file.ts';
import { type DownloadRecord, JsonStateStore, type PersistedState } from './state-store.ts';
import type * as Throttles from './throttle.ts';
import type * as FsPromises from 'node:fs/promises';
import type { LinkResolver } from './link-resolver.ts';
import { holdFile, letFilesGo } from './testing/held-files.ts';
import { neverAnswers } from './testing/never-answers.ts';
import { countingSource, EVERY_STEP } from './testing/growth.ts';
import {
  type RangeServer,
  type RangeServerOptions,
  startRangeServer,
} from './testing/range-server.ts';
import {
  recordingLogger,
  refusingFiles,
  scratchFolder,
  silentLogger,
  sparseFlagOf,
  until,
} from './testing/scratch.ts';

// The waits the speed limit hands to the connections that ask while a spec watches it. The limit
// is the engine's own, as it is everywhere in this file; a spec only reads what it hands out.
const limit = vi.hoisted(() => ({ watching: false, waits: [] as number[] }));
vi.mock('./throttle.ts', async (original) => {
  const real = await original<typeof Throttles>();
  class WatchedThrottle extends real.Throttle {
    override allowance(expectedBytes: number | null = null): Throttles.Allowance {
      const given = super.allowance(expectedBytes);
      if (!limit.watching) return given;
      return {
        ...given,
        next: () => {
          const hold = given.next();
          limit.waits.push(hold.ms);
          return hold;
        },
      };
    }
  }
  return { ...real, Throttle: WatchedThrottle };
});

// A removal's disk work, held by a spec until it lets it go: `rm` of a path the spec names waits.
const disk = vi.hoisted(() => ({ held: new Map<string, Promise<void>>() }));
vi.mock('node:fs/promises', async (original) => {
  const { refusingHeld } = await import('./testing/held-files.ts');
  const real = refusingHeld(await original<typeof FsPromises>());
  return {
    ...real,
    rm: async (...args: Parameters<typeof real.rm>) => {
      await disk.held.get(String(args[0]));
      return real.rm(...args);
    },
  };
});

const MIB = 1024 * 1024;
const ENDED: readonly string[] = [DownloadStatus.Completed, DownloadStatus.Failed];
const body = randomBytes(4 * MIB + 7);
// A download a spec keeps unfinished while it acts: the body takes six seconds or more, over
// the two to four connections a body of 4 MiB comes to, far past the turn a busy machine takes to
// pause or clear. At 64 KiB every 5 ms it ended 80 ms after its first byte, and a pause that came late
// came after its last (#302).
const UNFINISHED = { chunkBytes: 16 * 1024, chunkDelayMs: 100, fileName: 'slow.bin' } as const;
// A download that stays unfinished until the spec lets its host go on: a host that sent 64 KiB every
// 5 ms completed before a loaded spec paused or removed it (#311). Half a MiB of each
// connection's range is sent, past the 256 KiB a task gathers before it counts them.
const HELD = { holdAfterBytes: 512 * 1024 } as const;

describe('DownloadManager', () => {
  const source = new HttpSource('scia-test');
  let folder: Awaited<ReturnType<typeof scratchFolder>>;
  let servers: RangeServer[];
  let manager: DownloadManager | undefined;

  beforeEach(async () => {
    folder = await scratchFolder();
    servers = [];
    // As Windows says it: the specs of its sparse marker run on Linux too.
    vi.stubEnv('SystemRoot', process.env.SystemRoot ?? 'C:\\Windows');
  });
  afterEach(async () => {
    await manager?.close();
    vi.unstubAllEnvs();
    manager = undefined;
    await Promise.all(servers.map((server) => server.close()));
    await folder.remove();
    letFilesGo();
  });

  async function host(options: Partial<RangeServerOptions> = {}): Promise<RangeServer> {
    const server = await startRangeServer({ body, ...options });
    servers.push(server);
    return server;
  }

  async function open(overrides: Partial<ManagerDeps> = {}): Promise<DownloadManager> {
    manager = await DownloadManager.open({
      source,
      store: new JsonStateStore(join(folder.path, 'data', 'state.json')),
      defaultDirectory: join(folder.path, 'downloads'),
      logger: silentLogger,
      retryDelayMs: () => 1,
      growthRule: EVERY_STEP,
      ...overrides,
    });
    return manager;
  }

  const statusOf = (downloads: DownloadManager, id: string) => downloads.find(id).status;
  const inDownloads = (name: string) => join(folder.path, 'downloads', name);
  const everyId = (downloads: DownloadManager) =>
    downloads.snapshot().downloads.map(({ id }) => id);

  it('adds an image of Reddit from the link of the page that shows it (#895)', async () => {
    const image = 'https://preview.redd.it/a-title-v0-fuk9e4atyiai1.jpeg?width=640&s=0a1b2c';
    const page = 'https://www.reddit.com/r/trains/comments/abc123/a_title/';
    const downloads = await open();

    const added = downloads.add({
      urls: [`https://www.reddit.com/media?url=${encodeURIComponent(image)}`, page],
      start: false,
    });

    expect(added.map(({ url }) => url)).toEqual([image, page]);
    expect(added[0]).toMatchObject({
      fileName: 'a-title-v0-fuk9e4atyiai1.jpeg',
      kind: FileKind.Image,
    });
  });

  it('reaches a file only when its host gives Scia what it gives the browser (#207)', async () => {
    const downloads = await open();
    const file = await host();
    const unsized = await host({ ranges: false, announcesLength: false });
    const refused = await host({ status: 403 });
    const reaches = (server: RangeServer, totalBytes: number, manager = downloads) =>
      manager.reaches({ url: server.url, referrer: 'https://a.test/page', totalBytes });

    expect(await reaches(file, body.length)).toBe(true);
    expect(file.asked[0]?.referer).toBe('https://a.test/page');
    // What a login shows in the file's place.
    expect(await reaches(file, body.length + 1)).toBe(false);
    expect(await reaches(unsized, body.length)).toBe(false);
    expect(await reaches(refused, body.length)).toBe(false);
  });

  it('leaves to the browser a file of a host its service would be asked for (#207)', async () => {
    const file = await host();
    const never = async () => {
      throw new Error('Never asked.');
    };
    const resolver: LinkResolver = {
      hasService: () => true,
      serviceFor: async () => IntegrationId.AllDebrid,
      unlock: never,
      nameOf: () => Promise.resolve(undefined),
      open: never,
    };
    const downloads = await open({ resolver });

    expect(await downloads.reaches({ url: file.url, totalBytes: body.length })).toBe(false);
    expect(file.asked).toEqual([]);
  });

  // The files of one group as a link that opened into several leaves them in `state.json`, one
  // download at a time: what a request does to a group, it does to every file listed.
  async function openWithGroup(
    files: readonly Partial<DownloadRecord>[],
    overrides: Partial<ManagerDeps> = {},
    groups: readonly { id: string; name: string; directory?: string }[] = [
      { id: 'course', name: 'Course' },
    ],
  ): Promise<DownloadManager> {
    const downloadsFolder = join(folder.path, 'downloads');
    const file = (patch: Partial<DownloadRecord>): DownloadRecord => ({
      id: 'x',
      url: 'https://files.example/x.bin',
      referrer: null,
      directory: downloadsFolder,
      fileName: `${patch.id ?? 'x'}.bin`,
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
      group: 'course',
      postItem: null,
      accountMagnet: null,
      createdAt: '2026-11-30T10:00:00.000Z',
      completedAt: null,
      unmarked: false,
      speedLimitBytesPerSecond: null,
      ...patch,
    });
    await new JsonStateStore(join(folder.path, 'data', 'state.json')).save({
      version: 1,
      settings: {
        maxConcurrentDownloads: 1,
        connectionsPerDownload: 8,
        downloadDirectory: downloadsFolder,
        speedLimitBytesPerSecond: null,
        theme: 'black-tie',
        font: 'oxanium',
        betaUpdates: false,
        watchClipboard: false,
        windowClose: 'ask',
      },
      downloads: files.map(file),
      magnets: [],
      bundles: [],
      groups: groups.map((group) => ({ directory: downloadsFolder, ...group })),
      paused: false,
    });
    return open(overrides);
  }

  const statusesOf = (downloads: DownloadManager) =>
    Object.fromEntries(
      downloads.snapshot().downloads.map((download) => [download.id, download.status]),
    );

  // Each save of `state.json`, as the statuses it held when it was asked for.
  function watchedStore() {
    const store = new JsonStateStore(join(folder.path, 'data', 'state.json'));
    const saved: Record<string, DownloadStatus>[] = [];
    return {
      saved,
      store: {
        load: () => store.load(),
        save: (state: PersistedState) => {
          saved.push(
            Object.fromEntries(state.downloads.map((download) => [download.id, download.status])),
          );
          return store.save(state);
        },
      },
    };
  }

  // `nextChange` answers at once while a download runs, and waits for a change otherwise.
  async function runsNothing(downloads: DownloadManager): Promise<boolean> {
    const now = await downloads.nextChange(-1);
    return (await Promise.race([downloads.nextChange(now), Promise.resolve(null)])) === null;
  }

  it('downloads a file under the name the host gives it and leaves no part file', async () => {
    const { url } = await host({ fileName: 'Film.mkv' });
    const downloads = await open();

    const [added] = downloads.add({ urls: [url] });
    await until(() => statusOf(downloads, added!.id) === DownloadStatus.Completed);

    expect(Buffer.compare(await readFile(inDownloads('Film.mkv')), body)).toBe(0);
    expect(await readdir(join(folder.path, 'downloads'))).toEqual(['Film.mkv']);
    const finished = downloads.find(added!.id);
    expect(finished.downloadedBytes).toBe(body.length);
    expect(finished.totalBytes).toBe(body.length);
    expect(finished.completedAt).not.toBeNull();
  });

  it('gives a file with no extension the one of the type its host declares (#858)', async () => {
    const { url } = await host({ contentType: 'application/pdf' });
    const downloads = await open();

    const [added] = downloads.add({ urls: [url.replace('sample.bin', '8231')] });
    await until(() => statusOf(downloads, added!.id) === DownloadStatus.Completed);

    expect(downloads.find(added!.id).fileName).toBe('8231.pdf');
    expect(await readdir(join(folder.path, 'downloads'))).toEqual(['8231.pdf']);

    const [named] = downloads.add({ urls: [url], fileName: 'Hacker Journal 293' });
    await until(() => statusOf(downloads, named!.id) === DownloadStatus.Completed);
    expect(downloads.find(named!.id).fileName).toBe('Hacker Journal 293.pdf');
  });

  it('saves a file under the name the browser gives it, over the host’s, and never over a file (#756)', async () => {
    const { url } = await host({ fileName: '2024-6f25.pdf' });
    const downloads = await open();
    await mkdir(join(folder.path, 'downloads'), { recursive: true });
    await writeFile(inDownloads('Hacker Journal_293.pdf'), 'not ours');

    const [added] = downloads.add({ urls: [url], fileName: 'Hacker Journal_293.pdf' });
    await until(() => statusOf(downloads, added!.id) === DownloadStatus.Completed);

    expect(downloads.find(added!.id).fileName).toBe('Hacker Journal_293 (1).pdf');
    expect(await readFile(inDownloads('Hacker Journal_293.pdf'), 'utf8')).toBe('not ours');
    expect(Buffer.compare(await readFile(inDownloads('Hacker Journal_293 (1).pdf')), body)).toBe(0);
  });

  it('marks a file as coming from the network before it appears under its name', async () => {
    const { url } = await host({ fileName: 'setup.exe' });
    const marked: { path: string; alreadyNamed: boolean }[] = [];
    const downloads = await open({
      markDownloaded: async (path) => {
        marked.push({ path, alreadyNamed: existsSync(inDownloads('setup.exe')) });
      },
    });

    const [added] = downloads.add({ urls: [url] });
    await until(() => statusOf(downloads, added!.id) === DownloadStatus.Completed);

    expect(marked).toEqual([{ path: inDownloads(`setup.exe${PART_SUFFIX}`), alreadyNamed: false }]);
    expect(downloads.find(added!.id).unmarked).toBe(false);
  });

  it('looks at the name only after the mark: a file that takes the name meanwhile is left alone', async () => {
    const { url } = await host({ fileName: 'setup.exe' });
    const downloads = await open({
      // While the mark is being written, someone else puts a file of that name in the folder.
      markDownloaded: async (path) => {
        await markerFor(process.platform)(path);
        await writeFile(inDownloads('setup.exe'), 'not ours');
      },
    });

    const [added] = downloads.add({ urls: [url] });
    await until(() => statusOf(downloads, added!.id) === DownloadStatus.Completed);

    expect(await readFile(inDownloads('setup.exe'), 'utf8')).toBe('not ours');
    expect(downloads.find(added!.id).fileName).toBe('setup (1).exe');
    expect(Buffer.compare(await readFile(inDownloads('setup (1).exe')), body)).toBe(0);
    if (process.platform === 'win32') {
      // The mark went with the part file to the name it found free.
      expect(await readFile(`${inDownloads('setup (1).exe')}:Zone.Identifier`, 'utf8')).toBe(
        '[ZoneTransfer]\r\nZoneId=3\r\n',
      );
    }
  });

  it('keeps a file whose disk refuses the mark, and says so in the log', async () => {
    const { url } = await host({ fileName: 'Film.mkv' });
    const warned: { event: string; details: object | undefined }[] = [];
    const downloads = await open({
      logger: {
        ...silentLogger,
        warn: (event, details) => {
          warned.push({ event, details });
        },
      },
      // The disk's own refusal, whose message names the file.
      markDownloaded: (path) => writeFile(join(path, 'a-stream'), ''),
    });

    const [added] = downloads.add({ urls: [url] });
    await until(() => statusOf(downloads, added!.id) === DownloadStatus.Completed);

    expect(Buffer.compare(await readFile(inDownloads('Film.mkv')), body)).toBe(0);
    // Named by its id, as every other event of a download: the engine adds no path of its own.
    expect(warned.map((warning) => warning.event)).toEqual(['mark_refused']);
    expect(warned[0]?.details).toMatchObject({ id: added!.id, error: { syscall: 'open' } });
    expect(JSON.stringify(warned)).not.toContain('Film.mkv');
    // Its row says it, also after a restart (#34).
    expect(downloads.find(added!.id).unmarked).toBe(true);
    await downloads.close();
    expect((await open()).find(added!.id).unmarked).toBe(true);
  });

  it.runIf(process.platform === 'win32')(
    'on Windows, leaves on a finished file the zone it came from and nothing else',
    async () => {
      const { url } = await host({ fileName: 'setup.exe' });
      const downloads = await open();

      const [added] = downloads.add({ urls: [url] });
      await until(() => statusOf(downloads, added!.id) === DownloadStatus.Completed);

      expect(await readFile(`${inDownloads('setup.exe')}:Zone.Identifier`, 'utf8')).toBe(
        '[ZoneTransfer]\r\nZoneId=3\r\n',
      );
    },
  );

  it('asks for the part file of a download to be made sparse (#182)', async () => {
    const { url } = await host({ fileName: 'Film.mkv' });
    const marked: string[] = [];
    const downloads = await open({
      markSparse: async (path) => {
        marked.push(path);
      },
    });

    const [added] = downloads.add({ urls: [url] });
    await until(() => statusOf(downloads, added!.id) === DownloadStatus.Completed);

    expect(marked).toEqual([inDownloads(`Film.mkv${PART_SUFFIX}`)]);
  });

  it('downloads all the same a file whose part file cannot be made sparse, and says so in the log', async () => {
    const { url } = await host({ fileName: 'Film.mkv' });
    const warned: { event: string; details: object | undefined }[] = [];
    const downloads = await open({
      logger: {
        ...silentLogger,
        warn: (event, details) => {
          warned.push({ event, details });
        },
      },
      // A program's own failure, whose message names its command, the file with it.
      markSparse: sparseMarkerFor('win32', {
        run: (_file, args, options) =>
          runProgram(process.execPath, ['-e', 'process.exit(3)', ...args], options),
      }),
    });

    const [added] = downloads.add({ urls: [url] });
    await until(() => statusOf(downloads, added!.id) === DownloadStatus.Completed);

    expect(Buffer.compare(await readFile(inDownloads('Film.mkv')), body)).toBe(0);
    expect(warned.map((warning) => warning.event)).toEqual(['part_file_not_sparse']);
    expect(warned[0]?.details).toMatchObject({ id: added!.id, error: { code: 3 } });
    expect(JSON.stringify(warned)).not.toContain('Film.mkv');
  });

  it('downloads all the same a file whose fsutil never answers, once its limit has passed, and says so in the log', async () => {
    const { url } = await host({ fileName: 'Film.mkv' });
    const warned: string[] = [];
    const downloads = await open({
      logger: {
        ...silentLogger,
        warn: (event) => {
          warned.push(event);
        },
      },
      markSparse: sparseMarkerFor('win32', { run: neverAnswers, limitMs: 300 }),
    });

    const [added] = downloads.add({ urls: [url] });
    await until(() => statusOf(downloads, added!.id) === DownloadStatus.Completed);

    expect(Buffer.compare(await readFile(inDownloads('Film.mkv')), body)).toBe(0);
    expect(warned).toEqual(['part_file_not_sparse']);
  });

  it('pauses at once a download whose fsutil never answers, says nothing in the log, and goes on after it (#267)', async () => {
    const { url } = await host({ fileName: 'Film.mkv' });
    const warned: string[] = [];
    let silent = true;
    let asked = false;
    const downloads = await open({
      logger: {
        ...silentLogger,
        warn: (event) => {
          warned.push(event);
        },
      },
      markSparse: async (path, signal) => {
        if (!silent) return;
        asked = true;
        await sparseMarkerFor('win32', { run: neverAnswers, limitMs: 20_000 })(path, signal);
      },
    });
    const [added] = downloads.add({ urls: [url] });
    await until(() => asked);
    const began = performance.now();

    await downloads.pause(added!.id);

    expect(performance.now() - began).toBeLessThan(10_000);
    expect(statusOf(downloads, added!.id)).toBe(DownloadStatus.Paused);
    expect(warned).toEqual([]);
    // Given its size unmarked, it would hold all of it on the disk while it waits.
    expect((await stat(inDownloads(`Film.mkv${PART_SUFFIX}`))).size).toBe(0);

    silent = false;
    downloads.resume(added!.id);
    await until(() => statusOf(downloads, added!.id) === DownloadStatus.Completed);
    expect(Buffer.compare(await readFile(inDownloads('Film.mkv')), body)).toBe(0);
  });

  it.runIf(process.platform === 'win32')(
    'on Windows, makes the part file sparse with the system’s own fsutil',
    async () => {
      const { url } = await host({ fileName: 'Film.mkv' });
      await writeFile(join(folder.path, 'dense.bin'), body);
      const downloads = await open();

      const [added] = downloads.add({ urls: [url] });
      await until(() => statusOf(downloads, added!.id) === DownloadStatus.Completed);

      // The flag goes with the part file to its name.
      expect(sparseFlagOf(inDownloads('Film.mkv'))).not.toBe(
        sparseFlagOf(join(folder.path, 'dense.bin')),
      );
    },
  );

  it('never overwrites a file already in the folder', async () => {
    const { url } = await host();
    const downloads = await open();
    const [first] = downloads.add({ urls: [url] });
    await until(() => statusOf(downloads, first!.id) === DownloadStatus.Completed);
    await writeFile(inDownloads('sample.bin'), 'mine');

    const [second] = downloads.add({ urls: [url] });
    await until(() => statusOf(downloads, second!.id) === DownloadStatus.Completed);

    expect(downloads.find(second!.id).fileName).toBe('sample (1).bin');
    expect(await readFile(inDownloads('sample.bin'), 'utf8')).toBe('mine');
  });

  it('puts a finished file in place once the program that holds it lets it go, as an antivirus does on Windows (#634)', async () => {
    const { url } = await host();
    const tries = holdFile(inDownloads('sample.bin.scia'), (count) => count < 3);
    const marked: string[] = [];
    const logger = recordingLogger();
    const downloads = await open({
      logger,
      // What holds the file refuses its mark too, and lets go of both.
      markDownloaded: async (path) => {
        if (tries() < 2) throw Object.assign(new Error('held'), { code: 'EBUSY' });
        marked.push(path);
      },
    });
    const [added] = downloads.add({ urls: [url] });
    await until(() => ENDED.includes(statusOf(downloads, added!.id)));

    expect(downloads.find(added!.id)).toMatchObject({ status: DownloadStatus.Completed });
    expect(tries()).toBeGreaterThanOrEqual(3);
    expect(marked).toEqual([inDownloads('sample.bin.scia')]);
    expect(logger.lines.filter((line) => line.includes('mark_refused'))).toEqual([]);
    expect(await readdir(join(folder.path, 'downloads'))).toEqual(['sample.bin']);
    expect(Buffer.compare(await readFile(inDownloads('sample.bin')), body)).toBe(0);
  });

  it('fails a finished file that was taken away while it was held, and leaves no empty one in its place (#634)', async () => {
    const { url } = await host();
    const part = inDownloads('sample.bin.scia');
    holdFile(part, async (count) => {
      if (count === 1) await rm(part);
      return count < 3;
    });
    const downloads = await open();
    const [added] = downloads.add({ urls: [url] });
    await until(() => ENDED.includes(statusOf(downloads, added!.id)));

    expect(downloads.find(added!.id)).toMatchObject({
      status: DownloadStatus.Failed,
      failure: DownloadFailure.Disk,
    });
    expect(await readdir(join(folder.path, 'downloads'))).toEqual([]);
  });

  it('never overwrites a file that took the name while the finished one was held (#634)', async () => {
    const { url } = await host();
    holdFile(inDownloads('sample.bin.scia'), async (count) => {
      if (count === 1) await writeFile(inDownloads('sample.bin'), 'mine');
      return count < 3;
    });
    const downloads = await open();
    const [added] = downloads.add({ urls: [url] });
    await until(() => ENDED.includes(statusOf(downloads, added!.id)));

    expect(downloads.find(added!.id)).toMatchObject({
      status: DownloadStatus.Completed,
      fileName: 'sample (1).bin',
    });
    expect(await readFile(inDownloads('sample.bin'), 'utf8')).toBe('mine');
    expect(Buffer.compare(await readFile(inDownloads('sample (1).bin')), body)).toBe(0);
  });

  it('sends what is added afterwards to a new folder, and leaves what was added before where it was going', async () => {
    const first = await host({ fileName: 'first.bin' });
    const second = await host({ fileName: 'second.bin' });
    const elsewhere = join(folder.path, 'elsewhere', 'films');
    const downloads = await open();

    const [before] = downloads.add({ urls: [first.url] });
    expect((await downloads.setDownloadDirectory(elsewhere)).downloadDirectory).toBe(elsewhere);
    const [after] = downloads.add({ urls: [second.url] });
    await until(
      () =>
        statusOf(downloads, before!.id) === DownloadStatus.Completed &&
        statusOf(downloads, after!.id) === DownloadStatus.Completed,
    );

    expect(Buffer.compare(await readFile(inDownloads('first.bin')), body)).toBe(0);
    expect(Buffer.compare(await readFile(join(elsewhere, 'second.bin')), body)).toBe(0);
  });

  // A real root: one made with `subst` does not refuse to be made again, as a drive's does (#522).
  // The account that runs it has to be able to write there, as a CI runner's does.
  it.runIf(process.platform === 'win32')(
    'takes the root of a drive, and a download lands in it',
    async () => {
      const root = parse(folder.path).root;
      const fileName = `scia-test-${randomUUID()}.bin`;
      onTestFinished(() => rm(join(root, fileName), { force: true }));
      const { url } = await host({ fileName });
      const downloads = await open();

      expect((await downloads.setDownloadDirectory(root)).downloadDirectory).toBe(root);
      const [added] = downloads.add({ urls: [url] });
      await until(
        () =>
          statusOf(downloads, added!.id) === DownloadStatus.Completed ||
          statusOf(downloads, added!.id) === DownloadStatus.Failed,
      );

      expect(downloads.find(added!.id)).toMatchObject({
        status: DownloadStatus.Completed,
        directory: root,
        fileName,
      });
      expect(Buffer.compare(await readFile(join(root, fileName)), body)).toBe(0);
    },
  );

  it('keeps the chosen folder when the engine stops and starts again', async () => {
    const elsewhere = join(folder.path, 'elsewhere');
    const downloads = await open();
    await downloads.setDownloadDirectory(elsewhere);
    await downloads.close();

    expect((await open()).settings().downloadDirectory).toBe(elsewhere);
  });

  it('adds links into a folder chosen for them, and leaves the one of the settings (#757)', async () => {
    const downloads = await open();
    const server = await host();
    const films = join(folder.path, 'films');
    const urls = [new URL('one.iso', server.url).href];

    const [one] = downloads.add({ urls, folder: await downloads.chooseFolder(films) });
    await until(() => downloads.find(one!.id).status === DownloadStatus.Completed);
    const [two] = downloads.add({ urls });

    expect(await readFile(join(films, downloads.find(one!.id).fileName))).toEqual(body);
    expect(downloads.find(two!.id).directory).toBe(downloads.settings().downloadDirectory);
    await expect(downloads.chooseFolder('films')).rejects.toThrow('absolute path');
  });

  it('keeps ready a link added without starting, until it is started (#757)', async () => {
    const downloads = await open();
    const server = await host();

    const [one] = downloads.add({ urls: [server.url], start: false });
    const [two] = downloads.add({ urls: [server.url] });
    await until(() => downloads.find(two!.id).status === DownloadStatus.Completed);
    expect(downloads.find(one!.id).status).toBe(DownloadStatus.Ready);

    downloads.start(one!.id);
    await until(() => downloads.find(one!.id).status === DownloadStatus.Completed);
  });

  it('sends one download that has not begun to a folder of its own (#39)', async () => {
    const downloads = await open();
    const server = await host();
    const films = join(folder.path, 'films');
    const [one] = await downloads.offer([new URL('one.iso', server.url).href]);
    if (one === undefined) throw new Error('Nothing was added.');

    expect((await downloads.setDirectory(one.id, films)).directory).toBe(films);
    expect(downloads.settings().downloadDirectory).not.toBe(films);

    downloads.start(one.id);
    await until(() => downloads.find(one.id).status === DownloadStatus.Completed);
    expect(await readFile(join(films, downloads.find(one.id).fileName))).toEqual(body);
    // Its file is where it is: a folder chosen now would say what is not so.
    await expect(downloads.setDirectory(one.id, folder.path)).rejects.toThrow(
      'Only a download that has not begun changes folder.',
    );
  });

  it('leaves in its folder a download that begins while another folder is tried (#39)', async () => {
    const downloads = await open();
    const server = await host({ holdAfterBytes: 0 });
    const [one] = await downloads.offer([new URL('one.iso', server.url).href]);
    if (one === undefined) throw new Error('Nothing was added.');

    const moved = downloads.setDirectory(one.id, join(folder.path, 'films'));
    downloads.start(one.id);

    await expect(moved).rejects.toThrow('Only a download that has not begun changes folder.');
    expect(downloads.find(one.id).directory).toBe(one.directory);
    server.release();
  });

  it('moves one tried and paused before any byte came, and leaves nothing behind (#39)', async () => {
    const downloads = await open({ retryDelayMs: () => 100 });
    // The host says what the file is, and gives none of it yet.
    const server = await host({ busyForMs: 60_000, firstByteWhileBusy: true });
    const [one] = await downloads.offer([new URL('one.iso', server.url).href]);
    if (one === undefined) throw new Error('Nothing was added.');
    downloads.start(one.id);
    await until(() => existsSync(join(one.directory, 'one.iso.scia')));
    await downloads.pause(one.id);
    const films = join(folder.path, 'films');

    await downloads.setDirectory(one.id, films);
    expect(await readdir(one.directory)).toEqual([]);

    downloads.resume(one.id);
    await until(() => existsSync(join(films, 'one.iso.scia')));
    expect(await readdir(one.directory)).toEqual([]);
  });

  it('keeps the folder of a download when the one chosen cannot be used (#39)', async () => {
    const downloads = await open();
    const [one] = await downloads.offer(['https://a.test/x.zip']);
    if (one === undefined) throw new Error('Nothing was added.');
    await writeFile(join(folder.path, 'a-file'), '');

    await expect(
      downloads.setDirectory(one.id, join(folder.path, 'a-file', 'inside')),
    ).rejects.toThrow('The folder cannot be made or written to.');
    expect(downloads.find(one.id).directory).toBe(one.directory);
  });

  it('refuses a folder it cannot use, and changes nothing', async () => {
    const downloads = await open();
    const before = downloads.settings().downloadDirectory;
    await writeFile(join(folder.path, 'a-file'), 'in the way');

    await expect(downloads.setDownloadDirectory('films')).rejects.toThrow(
      'The folder has to be an absolute path.',
    );
    await expect(
      downloads.setDownloadDirectory(join(folder.path, 'a-file', 'inside')),
    ).rejects.toThrow('The folder cannot be made or written to.');

    expect(downloads.settings().downloadDirectory).toBe(before);
  });

  it('refuses a folder that is there and takes no file, and leaves nothing of its own in it', async () => {
    const locked = join(folder.path, 'locked');
    await mkdir(locked);
    const unlock = await refusingFiles(locked);
    const downloads = await open();
    const before = downloads.settings().downloadDirectory;

    try {
      await expect(downloads.setDownloadDirectory(locked)).rejects.toThrow(
        'The folder cannot be made or written to.',
      );
    } finally {
      await unlock();
    }

    expect(downloads.settings().downloadDirectory).toBe(before);
    expect(await readdir(locked)).toEqual([]);
  });

  it('keeps the folder as the system names it, whatever way it was written', async () => {
    const downloads = await open();
    const elsewhere = join(folder.path, 'elsewhere');

    const kept = await downloads.setDownloadDirectory(`${elsewhere}${sep}films${sep}..${sep}`);

    expect(kept.downloadDirectory).toBe(elsewhere);
    // The path is read before anything is made: nothing is left of the detour.
    expect(await readdir(elsewhere)).toEqual([]);
  });

  it('stops waiting for a change when whoever asked has gone', async () => {
    const downloads = await open();
    const seen = await downloads.nextChange(-1);
    const gone = new AbortController();
    let answered = false;

    // Nothing changes: the wait would last until something does.
    const waiting = downloads.nextChange(seen, gone.signal).then((version) => {
      answered = true;
      return version;
    });
    await new Promise((resolve) => setImmediate(resolve));
    expect(answered).toBe(false);
    gone.abort();

    expect(await waiting).toBe(seen);
    // And asked by someone who has already gone, it does not wait at all.
    expect(await downloads.nextChange(seen, gone.signal)).toBe(seen);
  });

  // A service connected while Settings is closed — a code confirmed later (#146) — is heard by main
  // and the page in the engine's events, which wait on the manager.
  it('says which services are connected, and wakes whoever waits when that changes', async () => {
    let connected: readonly IntegrationId[] = [];
    const listeners = new Set<() => void>();
    const downloads = await open({
      services: {
        connected: () => connected,
        codeConnectFailed: () => null,
        onChange: (listener) => {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
      },
    });
    expect(downloads.snapshot().connectedServices).toEqual([]);
    const seen = await downloads.nextChange(-1);
    let answered = false;
    const waiting = downloads.nextChange(seen).then((version) => {
      answered = true;
      return version;
    });
    await new Promise((resolve) => setImmediate(resolve));
    expect(answered).toBe(false);

    connected = [IntegrationId.AllDebrid];
    for (const listener of listeners) listener();

    expect(await waiting).toBeGreaterThan(seen);
    expect(downloads.snapshot().connectedServices).toEqual([IntegrationId.AllDebrid]);
    // A manager that closed listens no more.
    await downloads.close();
    expect(listeners.size).toBe(0);
  });

  it('says no service is connected, and no code failed, when it is given none to ask', async () => {
    const { connectedServices, codeConnectFailed } = (await open()).snapshot();
    expect(connectedServices).toEqual([]);
    expect(codeConnectFailed).toBeNull();
  });

  it('says the last confirmed code that connected nothing, as the services say it', async () => {
    const failed = {
      service: IntegrationId.AllDebrid,
      failure: 'KEY_REFUSED',
      at: '2026-11-23T20:00:00.000Z',
    } as const;
    const downloads = await open({
      services: {
        connected: () => [],
        codeConnectFailed: () => failed,
        onChange: () => () => undefined,
      },
    });

    expect(downloads.snapshot().codeConnectFailed).toEqual(failed);
  });

  it('leaves nothing on the signal of whoever waits, however many changes it is told of', async () => {
    const downloads = await open();
    const listening = new AbortController();
    let version = await downloads.nextChange(-1);

    for (const connections of [2, 3, 4, 5]) {
      const waiting = downloads.nextChange(version, listening.signal);
      downloads.updateSettings({ connectionsPerDownload: connections });
      version = await waiting;
      expect(getEventListeners(listening.signal, 'abort')).toHaveLength(0);
    }
  });

  it('holds a download under the speed limit', async () => {
    const { url } = await host({ body: randomBytes(MIB) });
    const downloads = await open();
    downloads.updateSettings({ speedLimitBytesPerSecond: MIB / 2 });

    const startedAt = Date.now();
    const [added] = downloads.add({ urls: [url] });
    await until(() => statusOf(downloads, added!.id) === DownloadStatus.Completed);

    // A megabyte at half a megabyte a second: two seconds, less the first bytes, which wait
    // for nothing.
    expect(Date.now() - startedAt).toBeGreaterThan(1500);
  });

  it('holds one download under its own limit while another runs free, and lets it go at once (#42)', async () => {
    const { url } = await host({ body: randomBytes(4 * MIB) });
    const downloads = await open();
    const [held] = await downloads.offer([new URL('held.iso', url).href]);
    const [free] = await downloads.offer([new URL('free.iso', url).href]);
    downloads.limitSpeed(held!.id, 256 * 1024);

    downloads.start(held!.id);
    downloads.start(free!.id);
    await until(() => statusOf(downloads, free!.id) === DownloadStatus.Completed);

    const { downloadedBytes, speedLimitBytesPerSecond } = downloads.find(held!.id);
    expect(speedLimitBytesPerSecond).toBe(256 * 1024);
    expect(downloadedBytes).toBeLessThan(2 * MIB);
    // Sixteen seconds of its limit: far less, once there is none.
    downloads.limitSpeed(held!.id, null);
    await until(() => statusOf(downloads, held!.id) === DownloadStatus.Completed);
    expect(() => downloads.limitSpeed(held!.id, null)).toThrow('A finished download has no speed.');
  });

  it('keeps the limit of a download over a restart (#42)', async () => {
    const { url } = await host({ body });
    const downloads = await open();
    const [one] = await downloads.offer([new URL('one.iso', url).href]);
    downloads.limitSpeed(one!.id, 256 * 1024);
    await downloads.close();

    expect((await open()).find(one!.id).speedLimitBytesPerSecond).toBe(256 * 1024);
  });

  it('holds files that arrive in one read under the limit, all of them together', async () => {
    const small = randomBytes(60_000);
    const { url } = await host({ body: small });
    const downloads = await open();
    downloads.updateSettings({ speedLimitBytesPerSecond: 256 * 1024 });

    const startedAt = Date.now();
    const added = downloads.add({ urls: Array.from({ length: 12 }, () => url) });
    await until(() =>
      added.every(({ id }) => statusOf(downloads, id) === DownloadStatus.Completed),
    );

    // 720 000 bytes at 256 KB/s: 2.7 seconds, less the three files that start together and wait
    // for nothing. Without a limit shared by every download they are done in a tenth of a second.
    expect(Date.now() - startedAt).toBeGreaterThan(1500);
    const files = await readdir(join(folder.path, 'downloads'));
    expect(files).toHaveLength(12);
    for (const file of files) {
      expect(Buffer.compare(await readFile(inDownloads(file)), small), file).toBe(0);
    }
  });

  // A download that has its connections, every one waiting for its next read under the limit set
  // since: few are added under one (#870).
  async function waitingUnder(bytesPerSecond: number, connections: number, body: Buffer) {
    const film = await host({ body, fileName: 'Film.mkv', holdAfterBytes: 64 * 1024 });
    const counting = countingSource(source);
    const downloads = await open({ source: counting });
    downloads.updateSettings({
      connectionsPerDownload: connections,
      speedLimitBytesPerSecond: null,
    });
    limit.waits = [];
    limit.watching = true;
    onTestFinished(() => {
      limit.watching = false;
    });
    const [added] = downloads.add({ urls: [film.url] });
    await until(() => counting.now === connections);
    downloads.updateSettings({ speedLimitBytesPerSecond: bytesPerSecond });
    film.release();
    await until(() => limit.waits.filter((ms) => ms > 0).length >= connections);
    return { downloads, id: added!.id };
  }

  it('frees every connection at once when the limit is lifted, without stopping the download', async () => {
    const film = randomBytes(16 * MIB);
    // Four connections wait for their next read, two seconds apart, the last for eight seconds. The
    // bound is a quarter of that: it tells "at once" from "a turn of the limit", and leaves the rest
    // of the download, its last sync and its rename, room on a loaded runner, where 1.5 s of a 3 s
    // turn read 1757 (#311).
    const { downloads, id } = await waitingUnder(32 * 1024, 4, film);
    const liftedAt = performance.now();
    expect(downloads.updateSettings({ speedLimitBytesPerSecond: null })).toMatchObject({
      speedLimitBytesPerSecond: null,
    });
    await until(() => statusOf(downloads, id) === DownloadStatus.Completed);

    expect(performance.now() - liftedAt).toBeLessThan(2000);
    expect(Buffer.compare(await readFile(inDownloads('Film.mkv')), film)).toBe(0);
  });

  it('does not keep a paused download waiting on the limit, and resumes it byte for byte', async () => {
    const film = randomBytes(16 * MIB);
    // Four connections wait for their next read, two seconds apart, the last for eight seconds. The
    // bound is a quarter of that: it tells a pause that waits on none from one that waits on the
    // limit, and leaves the pause's own work — the sync of the part file, its close — room on a
    // loaded runner, where it took 634 ms against a bound of 500 (#311).
    const { downloads, id } = await waitingUnder(32 * 1024, 4, film);
    const askedAt = performance.now();
    await downloads.pause(id);

    expect(statusOf(downloads, id)).toBe(DownloadStatus.Paused);
    expect(performance.now() - askedAt).toBeLessThan(2000);

    downloads.updateSettings({ speedLimitBytesPerSecond: null });
    downloads.resume(id);
    await until(() => statusOf(downloads, id) === DownloadStatus.Completed);
    expect(Buffer.compare(await readFile(inDownloads('Film.mkv')), film)).toBe(0);
  });

  it('reaches a high limit on one connection: a wait that ends late is made up', async () => {
    const large = randomBytes(32 * MIB);
    const { url } = await host({ body: large, fileName: 'Film.mkv' });
    const downloads = await open();
    // A read every two and a half milliseconds: less than a system's timer may take to fire.
    const limit = 25 * MIB;
    downloads.updateSettings({ speedLimitBytesPerSecond: limit, connectionsPerDownload: 1 });

    const [added] = downloads.add({ urls: [url] });
    const bytes = () => downloads.find(added!.id).downloadedBytes;
    // The rate is measured in the middle of the download, in bytes the engine took, not from the
    // add to the file on the disk: the start and the last write to disk are no part of the limit,
    // and a busy machine stretched them past any bound on the whole (#43).
    await until(() => bytes() >= 2 * MIB);
    const fromBytes = bytes();
    const fromTime = performance.now();
    // The stretch that is measured: the wait is the case itself.
    await until(() => performance.now() - fromTime >= 600);
    const rate = ((bytes() - fromBytes) * 1000) / (performance.now() - fromTime);
    await until(() => statusOf(downloads, added!.id) === DownloadStatus.Completed);

    // One read a tick comes to a third of the limit; made up, the rate is the limit. The bound is
    // set between the two, against what the code does without the thing held.
    expect(rate).toBeGreaterThan(0.6 * limit);
    expect(rate).toBeLessThan(1.1 * limit);
    expect(Buffer.compare(await readFile(inDownloads('Film.mkv')), large)).toBe(0);
  });

  it('reads no more than the limit gives while the connections of a download open, from a host that does not pause', async () => {
    const { url } = await host({ body: randomBytes(8 * MIB) });
    const downloads = await open();
    const limit = 256 * 1024;
    downloads.updateSettings({ speedLimitBytesPerSecond: limit });

    const startedAt = Date.now();
    const [added] = downloads.add({ urls: [url] });
    // The two seconds in which its connections open, one after the other: four of the eight, by the
    // reads the limit gives. The wait is the stretch that is measured.
    await until(() => Date.now() - startedAt >= 2000);
    const read = downloads.find(added!.id).downloadedBytes;
    const given = (limit * (Date.now() - startedAt)) / 1000;

    // What the limit gives, to within a read: not a second read on each connection's turn.
    expect(read).toBeLessThanOrEqual(given + 64 * 1024);
    expect(read).toBeGreaterThan(given / 2);
  });

  it('lets the reads under way finish when a limit is set, one for each connection, and has them paid for', async () => {
    // Fast enough to be reading on every connection, slow enough to last: 50 MB/s over eight.
    const { url } = await host({ body: randomBytes(32 * MIB), chunkDelayMs: 10 });
    // What the engine reads, counted as it takes it: what it has written lags behind.
    let read = 0;
    const counting: ManagerDeps['source'] = {
      probe: (...asked) => source.probe(...asked),
      open: async (...asked) => {
        const answer = await source.open(...asked);
        return (async function* () {
          for await (const chunk of answer) {
            read += chunk.byteLength;
            yield chunk;
          }
        })();
      },
    };
    const connections = countingSource(counting);
    const downloads = await open({ source: connections });
    const limit = 256 * 1024;
    const aRead = 64 * 1024;

    downloads.add({ urls: [url] });
    await until(() => connections.now === 8);
    downloads.updateSettings({ speedLimitBytesPerSecond: limit });
    const setAt = Date.now();
    const readAtSet = read;
    const since = () => ({ bytes: read - readAtSet, given: (limit * (Date.now() - setAt)) / 1000 });

    // Half a second later: the eight reads that were under way, and no second one beside them.
    await until(() => Date.now() - setAt >= 500);
    const early = since();
    expect(early.bytes).toBeLessThanOrEqual(8 * aRead + early.given + aRead);

    // Each connection books the read it made with the next one, so the first round goes at half
    // the limit: four seconds, after which what was read is what the limit gives.
    await until(() => Date.now() - setAt >= 4500);
    const late = since();
    expect(late.bytes).toBeLessThanOrEqual(late.given + 2 * aRead);
    expect(late.bytes).toBeGreaterThan(late.given * 0.7);
  });

  it('leaves nothing owed by a download paused in its stride, over one connection or many', async () => {
    const film = randomBytes(16 * MIB);
    const cover = randomBytes(60_000);
    const image = await host({ body: cover, fileName: 'cover.jpg' });
    for (const connections of [1, 8]) {
      const { downloads, id } = await waitingUnder(256 * 1024, connections, film);
      // Ten reads later, the reads under way when the limit was set are paid for, and every
      // connection has booked its next and waits for its turn.
      const { downloadedBytes } = downloads.find(id);
      await until(() => downloads.find(id).downloadedBytes >= downloadedBytes + 10 * 64 * 1024);
      await downloads.pause(id);

      limit.waits = [];
      limit.watching = true;
      const [added] = downloads.add({ urls: [image.url] });
      await until(() => statusOf(downloads, added!.id) === DownloadStatus.Completed);
      limit.watching = false;

      // It waits for the read under way when the pause came, a quarter of a second at most — not
      // a turn of the paused eight, two seconds. Read on the limit's own clock as it hands the
      // waits out: the time the image took to arrive also counted the machine's load, and a loaded
      // run read a quarter of a second as two (#165). Load only shortens a wait handed out later.
      const waited = Math.round(limit.waits.reduce((sum, ms) => sum + ms, 0));
      expect(limit.waits.length, `over ${String(connections)}`).toBeGreaterThan(0);
      expect(waited, `over ${String(connections)}`).toBeLessThanOrEqual(250);
      await downloads.remove(id);
      await downloads.remove(added!.id);
      await downloads.close();
    }
    expect(Buffer.compare(await readFile(inDownloads('cover.jpg')), cover)).toBe(0);
  });

  it('goes on under the limit when the clock of the system is set back', async () => {
    const { url } = await host();
    let setBackMs = 0;
    const downloads = await open({ now: () => Date.now() - setBackMs });
    // Four megabytes at two a second: two seconds.
    downloads.updateSettings({ speedLimitBytesPerSecond: 2 * MIB });

    const [added] = downloads.add({ urls: [url] });
    await until(() => downloads.find(added!.id).downloadedBytes > 0);
    setBackMs = 3_600_000;

    await until(() => statusOf(downloads, added!.id) === DownloadStatus.Completed, 6000);
  });

  it('forgets the speed of bytes gone by when the clock of the system is set back (#821)', async () => {
    const { url } = await host(HELD);
    let setBackMs = 0;
    const downloads = await open({ now: () => Date.now() - setBackMs });

    const [added] = downloads.add({ urls: [url] });
    await until(() => downloads.find(added!.id).bytesPerSecond > 0);
    setBackMs = 3_600_000;

    // The host holds: nothing comes for the three seconds the speed is measured over.
    await until(() => downloads.find(added!.id).bytesPerSecond === 0, 6000);
  });

  it('does not ask a host again for what the limit made it wait to send', async () => {
    const patient = new HttpSource('scia-test', { idleTimeoutMs: 200 });
    try {
      const { url, ranges } = await host({ body: randomBytes(MIB) });
      const downloads = await open({ source: patient });
      // One connection, a read a second: five times what the host may stay silent for.
      downloads.updateSettings({ speedLimitBytesPerSecond: 64 * 1024, connectionsPerDownload: 1 });

      const [added] = downloads.add({ urls: [url] });
      await until(() => downloads.find(added!.id).downloadedBytes >= 3 * 64 * 1024);

      // The probe and the one range: a connection cut for its silence would have asked again.
      expect(ranges).toHaveLength(2);
      expect(statusOf(downloads, added!.id)).toBe(DownloadStatus.Downloading);
    } finally {
      await manager?.close();
      manager = undefined;
      patient.close();
    }
  });

  it('loads no download into a group the state does not know, and drops a group no download is in (#214)', async () => {
    const downloadsFolder = join(folder.path, 'downloads');
    const completed = (id: string, group: string | null): DownloadRecord => ({
      id,
      url: `https://files.example/${id}.bin`,
      referrer: null,
      directory: downloadsFolder,
      fileName: `${id}.bin`,
      title: null,
      named: true,
      status: DownloadStatus.Completed,
      totalBytes: 10,
      resumable: true,
      validator: null,
      segments: [{ start: 0, end: 10, downloaded: 10 }],
      downloadedBytes: 10,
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
      group,
      postItem: null,
      accountMagnet: null,
      createdAt: '2026-11-30T10:00:00.000Z',
      completedAt: '2026-11-30T10:01:00.000Z',
      unmarked: false,
      speedLimitBytesPerSecond: null,
    });
    const saved: PersistedState[] = [];
    const downloads = await open({
      store: {
        load: async () => ({
          version: 1,
          settings: {
            maxConcurrentDownloads: 3,
            connectionsPerDownload: 8,
            downloadDirectory: downloadsFolder,
            speedLimitBytesPerSecond: null,
            theme: 'black-tie',
            font: 'oxanium',
            betaUpdates: false,
            watchClipboard: false,
            windowClose: 'ask',
          },
          downloads: [
            completed('a', 'films'),
            completed('b', 'films'),
            completed('c', 'gone'),
            completed('d', 'tunes'),
          ],
          magnets: [],
          bundles: [],
          groups: [
            {
              id: 'films',
              name: 'Holiday films',
              directory: join(downloadsFolder, 'Holiday films'),
            },
            { id: 'empty', name: 'Nothing left', directory: join(downloadsFolder, 'Nothing left') },
            { id: 'tunes', name: 'Tunes', directory: join(downloadsFolder, 'Tunes') },
          ],
          paused: false,
        }),
        save: async (state) => {
          saved.push(structuredClone(state));
        },
      },
    });

    const snapshot = downloads.snapshot();
    expect(snapshot.downloads.map((download) => download.group)).toEqual([
      'films',
      'films',
      null,
      'tunes',
    ]);
    // Named, and no path: main asks the engine for a group's folder.
    expect(snapshot.groups).toEqual([
      { id: 'films', name: 'Holiday films' },
      { id: 'tunes', name: 'Tunes' },
    ]);

    downloads.updateSettings({ watchClipboard: true });
    await until(() => saved.length > 0);
    const last = saved.at(-1)!;
    expect(last.groups).toEqual([
      { id: 'films', name: 'Holiday films', directory: join(downloadsFolder, 'Holiday films') },
      { id: 'tunes', name: 'Tunes', directory: join(downloadsFolder, 'Tunes') },
    ]);
    expect(last.downloads.map((record) => record.group)).toEqual(['films', 'films', null, 'tunes']);

    // A group leaves with its last file, by a removal or by "Clear completed".
    await downloads.remove('a');
    expect(downloads.snapshot().groups.map((group) => group.id)).toEqual(['films', 'tunes']);
    await downloads.remove('b');
    expect(downloads.snapshot().groups.map((group) => group.id)).toEqual(['tunes']);
    downloads.clearCompleted(everyId(downloads));
    expect(downloads.snapshot().groups).toEqual([]);
    await until(() => saved.at(-1)!.downloads.length === 0);
    expect(saved.at(-1)!.groups).toEqual([]);
  });

  it('names again a file a list saved with a name too long for a disk of Linux (#780)', async () => {
    const { url } = await host();
    const long = `${'\u6620'.repeat(190)}.bin`;
    const downloads = await openWithGroup([{ id: 'long', url, fileName: long, nameKept: true }]);

    await until(() => statusOf(downloads, 'long') === DownloadStatus.Completed);

    const [name] = await readdir(join(folder.path, 'downloads'));
    expect(Buffer.byteLength(name ?? '')).toBeLessThanOrEqual(225);
    expect(name).toMatch(/\.bin$/);
  });

  it('loads a state written before the speed limit existed, with no limit', async () => {
    const statePath = join(folder.path, 'data', 'state.json');
    await mkdir(join(folder.path, 'data'), { recursive: true });
    await writeFile(
      statePath,
      JSON.stringify({
        version: 1,
        settings: {
          maxConcurrentDownloads: 2,
          connectionsPerDownload: 4,
          downloadDirectory: join(folder.path, 'downloads'),
        },
        downloads: [],
      }),
    );

    expect((await open()).settings()).toEqual({
      maxConcurrentDownloads: 2,
      connectionsPerDownload: 4,
      downloadDirectory: join(folder.path, 'downloads'),
      speedLimitBytesPerSecond: null,
      theme: 'corallo',
      font: 'oxanium',
      betaUpdates: false,
      watchClipboard: false,
      windowClose: 'ask',
    });
    expect(existsSync(`${statePath}.unreadable`)).toBe(false);
  });

  it('keeps the betas switch after a restart, and loads a state whose switch is not one with it off', async () => {
    const first = await open();
    expect(first.settings().betaUpdates).toBe(false);
    first.updateSettings({ betaUpdates: true });
    await first.close();
    const statePath = join(folder.path, 'data', 'state.json');
    const state = JSON.parse(await readFile(statePath, 'utf8')) as {
      settings: Record<string, unknown>;
    };
    expect(state.settings.betaUpdates).toBe(true);

    const second = await open();
    expect(second.settings().betaUpdates).toBe(true);
    await second.close();
    state.settings.betaUpdates = 'yes';
    await writeFile(statePath, JSON.stringify(state));

    expect((await open()).settings().betaUpdates).toBe(false);
    expect(existsSync(`${statePath}.unreadable`)).toBe(false);
  });

  it('keeps Black Tie for a state that names it, now that it is not the default', async () => {
    const first = await open();
    first.updateSettings({ theme: 'black-tie' });
    await first.close();

    expect((await open()).settings().theme).toBe('black-tie');
  });

  it('loads a state written before the font with Scia’s own, and keeps the one chosen since (#723)', async () => {
    const first = await open();
    first.updateSettings({ font: 'ibm-plex-sans' });
    await first.close();
    const kept = await open();
    expect(kept.settings().font).toBe('ibm-plex-sans');
    await kept.close();
    const statePath = join(folder.path, 'data', 'state.json');
    const state = JSON.parse(await readFile(statePath, 'utf8')) as {
      settings: Record<string, unknown>;
    };
    // None at all, and the name of one this version does not have.
    for (const font of [undefined, 'comic-sans']) {
      await writeFile(
        statePath,
        JSON.stringify({ ...state, settings: { ...state.settings, font } }),
      );
      const older = await open();
      expect(older.settings().font, String(font)).toBe('oxanium');
      await older.close();
    }
    expect(existsSync(`${statePath}.unreadable`)).toBe(false);
  });

  it('loads a state that names a theme of another time with the default one, and keeps its downloads', async () => {
    const { url } = await host();
    const first = await open();
    const [added] = first.add({ urls: [url] });
    await until(() => statusOf(first, added!.id) === DownloadStatus.Completed);
    first.updateSettings({ theme: 'ice' });
    await first.close();
    const statePath = join(folder.path, 'data', 'state.json');
    const state = JSON.parse(await readFile(statePath, 'utf8')) as {
      settings: Record<string, unknown>;
    };
    expect(state.settings.theme).toBe('ice');
    state.settings.theme = 'teal';
    await writeFile(statePath, JSON.stringify(state));

    const again = await open();

    expect(again.settings().theme).toBe('corallo');
    expect(statusOf(again, added!.id)).toBe(DownloadStatus.Completed);
    expect(existsSync(`${statePath}.unreadable`)).toBe(false);
  });

  it('loads a state whose limit is below the floor of today with no limit, and keeps its downloads', async () => {
    const { url } = await host();
    const first = await open();
    const [added] = first.add({ urls: [url] });
    await until(() => statusOf(first, added!.id) === DownloadStatus.Completed);
    await first.close();
    const statePath = join(folder.path, 'data', 'state.json');
    const state = JSON.parse(await readFile(statePath, 'utf8')) as {
      settings: Record<string, unknown>;
    };
    state.settings.speedLimitBytesPerSecond = 1000;
    await writeFile(statePath, JSON.stringify(state));

    const again = await open();

    expect(again.settings().speedLimitBytesPerSecond).toBeNull();
    expect(statusOf(again, added!.id)).toBe(DownloadStatus.Completed);
    expect(existsSync(`${statePath}.unreadable`)).toBe(false);
  });

  it('runs no more downloads at once than the setting allows', async () => {
    const { url } = await host({ chunkDelayMs: 3 });
    const downloads = await open();
    downloads.updateSettings({ maxConcurrentDownloads: 1 });

    const [first, second] = downloads.add({ urls: [url, url] });

    await until(() => downloads.find(first!.id).downloadedBytes > 0);
    expect(statusOf(downloads, second!.id)).toBe(DownloadStatus.Queued);
    await until(() => statusOf(downloads, second!.id) === DownloadStatus.Completed);
    expect(statusOf(downloads, first!.id)).toBe(DownloadStatus.Completed);
  });

  it('starts no write of its state once it has stopped: its last save wrote it (#359)', async () => {
    const store = new JsonStateStore(join(folder.path, 'data', 'state.json'));
    let saves = 0;
    const downloads = await open({
      store: {
        load: () => store.load(),
        save: (state) => {
          saves += 1;
          return store.save(state);
        },
      },
    });
    await downloads.close();
    manager = undefined;
    const savedAtTheStop = saves;

    // A change that reaches an engine that has stopped — a copy offered as it quits — would start
    // a write nobody waits for, landing after the engine, and its folder, are gone.
    downloads.add({ urls: ['http://127.0.0.1:9/after-the-stop.bin'] });

    expect(saves).toBe(savedAtTheStop);
  });

  it('starts no write of its state from a checkpoint whose sync ends after the engine stopped (#359)', async () => {
    // The checkpoint's sync is held until the engine has stopped.
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let syncsAsked = 0;
    let syncsEnded = 0;
    const sync = Reflect.get(DownloadTask.prototype, 'sync');
    const slowed = vi.spyOn(DownloadTask.prototype, 'sync').mockImplementation(async function (
      this: DownloadTask,
    ) {
      syncsAsked += 1;
      await held;
      await sync.call(this);
      syncsEnded += 1;
    });
    onTestFinished(() => {
      release();
      slowed.mockRestore();
    });
    const slow = await host(UNFINISHED);
    const store = new JsonStateStore(join(folder.path, 'data', 'state.json'));
    let saves = 0;
    const downloads = await open({
      checkpointMs: 5,
      store: {
        load: () => store.load(),
        save: (state) => {
          saves += 1;
          return store.save(state);
        },
      },
    });
    downloads.add({ urls: [slow.url] });
    await until(() => syncsAsked > 0);

    await downloads.close();
    manager = undefined;
    const savedAtTheStop = saves;
    release();
    await until(() => syncsEnded > 0);
    await new Promise((settle) => setImmediate(settle));

    expect(saves).toBe(savedAtTheStop);
  });

  it('never has the state claim a byte the part file does not hold, while changes come faster than its writes (#63)', async () => {
    // A host that does not end while the spec reads: the download is paused once it has claims.
    const slow = await host(UNFINISHED);
    const gone = await host({ status: 404 });
    const partPath = inDownloads(`slow.bin${PART_SUFFIX}`);
    const store = new JsonStateStore(join(folder.path, 'data', 'state.json'));
    const watched: { id?: string } = {};
    let claimedMost = 0;
    let claimsRead = 0;
    let saves = 0;
    let writes = 0;
    // The saves a write carried: a save no write carried was taken into a later one.
    const carried = new Set<number>();
    const wrong: string[] = [];
    // Read when the store makes the state text, which is what lands in the file: every byte it
    // claims is in the part file by then. Never by polling the file (.claude/gotchas.md, Specs).
    const readBack = (state: PersistedState) => {
      const record = state.downloads.find((download) => download.id === watched.id);
      if (record === undefined || record.segments.length === 0) return;
      if (!existsSync(partPath)) {
        if (record.segments.some(({ downloaded }) => downloaded > 0)) wrong.push('no part file');
        return;
      }
      const part = openSync(partPath, 'r');
      try {
        let claimed = 0;
        for (const { start, downloaded } of record.segments) {
          const bytes = Buffer.alloc(downloaded);
          readSync(part, bytes, 0, downloaded, start);
          if (!bytes.equals(body.subarray(start, start + downloaded))) {
            wrong.push(`${String(start)}+${String(downloaded)}`);
          }
          claimed += downloaded;
        }
        claimedMost = Math.max(claimedMost, claimed);
        claimsRead += 1;
      } finally {
        closeSync(part);
      }
    };
    const downloads = await open({
      checkpointMs: 5,
      store: {
        load: () => store.load(),
        save: (state) => {
          saves += 1;
          const save = saves;
          return store.save({
            ...state,
            toJSON: () => {
              writes += 1;
              carried.add(save);
              readBack(state);
              return state;
            },
          } as unknown as PersistedState);
        },
      },
    });
    const [added] = downloads.add({ urls: [slow.url] });
    watched.id = added!.id;
    await until(() => claimedMost > 0);

    // Once the state claims bytes, a hundred downloads that fail, ten at a time, each ten once a
    // write has begun since the ten before: their changes come faster than the writes, and each
    // write's claims are read meanwhile, however long one write lasts against the failures — on
    // Windows one write that synced the state outlasted all hundred, and no claim was read among
    // them (#348). The ten writes still end before the slow host does, in about six seconds: a
    // write slowed by 500 ms holds, one slowed by 550 ms lets the download complete first.
    const first = saves + 1;
    const claimsBefore = claimsRead;
    const failing: string[] = [];
    for (let ten = 0; ten < 10; ten += 1) {
      const begun = writes;
      const these = downloads.add({ urls: Array.from({ length: 10 }, () => gone.url) });
      failing.push(...these.map(({ id }) => id));
      await until(() => writes > begun);
    }
    await until(() => failing.every((id) => statusOf(downloads, id) === DownloadStatus.Failed));
    const last = saves;
    const claimsAmong = claimsRead - claimsBefore;

    await until(() => claimedMost >= 256 * 1024);
    await downloads.pause(added!.id);
    await downloads.close();

    // Counted once every write has landed: a store a write behind each save carries them all in
    // the end, however far behind its writes fall while the saves come.
    const stretch = last - first + 1;
    const carriedOfStretch = [...carried].filter((save) => save >= first && save <= last).length;
    expect(carriedOfStretch).toBeLessThan(stretch);
    expect(claimsAmong).toBeGreaterThan(0);
    expect(wrong).toEqual([]);
  });

  it('has the state claim only bytes a sync covered, at a checkpoint and at a pause (#347)', async () => {
    const slow = await host(UNFINISHED);
    const partPath = inDownloads(`slow.bin${PART_SUFFIX}`);
    // The part file as it was when the newest sync that has ended began: what a power cut keeps.
    let covered: Buffer | undefined;
    let coveredFrom = -1;
    let syncsBegun = 0;
    const probe = await openFile(join(folder.path, 'probe'), 'w');
    await probe.close();
    const handles = Object.getPrototypeOf(probe) as FileHandle;
    const datasync = Reflect.get(handles, 'datasync');
    const syncs = vi.spyOn(handles, 'datasync').mockImplementation(async function (
      this: FileHandle,
    ) {
      const begun = (syncsBegun += 1);
      const before = existsSync(partPath) ? readFileSync(partPath) : undefined;
      // A slow disk: the connections write on while the sync runs.
      // eslint-disable-next-line scia/no-fixed-sleep -- the case itself: a slow disk
      await new Promise((resolve) => setTimeout(resolve, 150));
      await datasync.call(this);
      if (begun > coveredFrom) {
        covered = before;
        coveredFrom = begun;
      }
    });
    onTestFinished(() => {
      syncs.mockRestore();
    });
    const store = new JsonStateStore(join(folder.path, 'data', 'state.json'));
    const watched: { id?: string } = {};
    let claimedMost = 0;
    const wrong: string[] = [];
    // Read as the store makes each state text, against what the last sync covered.
    const readBack = (state: PersistedState) => {
      const record = state.downloads.find((download) => download.id === watched.id);
      if (record === undefined) return;
      let claimed = 0;
      for (const { start, downloaded } of record.segments) {
        const kept = covered?.subarray(start, start + downloaded);
        if (downloaded > 0 && !kept?.equals(body.subarray(start, start + downloaded))) {
          wrong.push(`${String(start)}+${String(downloaded)}`);
        }
        claimed += downloaded;
      }
      claimedMost = Math.max(claimedMost, claimed);
    };
    const downloads = await open({
      checkpointMs: 5,
      store: {
        load: () => store.load(),
        save: (state) =>
          store.save({
            ...state,
            toJSON: () => {
              readBack(state);
              return state;
            },
          } as unknown as PersistedState),
      },
    });
    const [added] = downloads.add({ urls: [slow.url] });
    watched.id = added!.id;

    await until(() => claimedMost >= 256 * 1024);
    await downloads.pause(added!.id);
    await downloads.close();

    expect(wrong).toEqual([]);
  });

  it('fails as the disk a download one of whose syncs failed, and completes it whole at a retry (#347)', async () => {
    const { url } = await host({ chunkBytes: 16 * 1024, chunkDelayMs: 20, fileName: 'once.bin' });
    const partPath = inDownloads(`once.bin${PART_SUFFIX}`);
    // The first sync of the part file refused, as a write the system lost is said once; the rest
    // land. The state's own file is told apart by what it is on the disk: by its inode as a bigint,
    // since NTFS's file ids pass 2^53 and two files made one after the other read as one number
    // (#311).
    const probe = await openFile(join(folder.path, 'probe'), 'w');
    await probe.close();
    const handles = Object.getPrototypeOf(probe) as FileHandle;
    const datasync = Reflect.get(handles, 'datasync');
    let refusedOnce = false;
    const once = vi.spyOn(handles, 'datasync').mockImplementation(function (this: FileHandle) {
      const part = existsSync(partPath) ? statSync(partPath, { bigint: true }).ino : undefined;
      if (!refusedOnce && part !== undefined && fstatSync(this.fd, { bigint: true }).ino === part) {
        refusedOnce = true;
        return Promise.reject(Object.assign(new Error('EIO'), { code: 'EIO' }));
      }
      return datasync.call(this);
    });
    onTestFinished(() => {
      once.mockRestore();
    });
    const downloads = await open({ checkpointMs: 5 });
    const [added] = downloads.add({ urls: [url] });

    await until(() => statusOf(downloads, added!.id) === DownloadStatus.Failed);
    const failed = downloads.find(added!.id);
    expect(refusedOnce).toBe(true);
    expect([failed.failure, failed.downloadedBytes]).toEqual([DownloadFailure.Disk, 0]);

    downloads.resume(added!.id);
    await until(() => statusOf(downloads, added!.id) === DownloadStatus.Completed);
    expect(Buffer.compare(await readFile(inDownloads('once.bin')), body)).toBe(0);
  });

  it('counts the times a download failed, so that a second is told from the first (#55)', async () => {
    const { url } = await host({ status: 404 });
    const downloads = await open();
    const [added] = downloads.add({ urls: [url] });
    const failures = () => downloads.find(added!.id).failures;

    expect(failures()).toBe(0);
    await until(() => statusOf(downloads, added!.id) === DownloadStatus.Failed);
    expect(failures()).toBe(1);
    downloads.resume(added!.id);
    await until(() => failures() === 2);
    expect(statusOf(downloads, added!.id)).toBe(DownloadStatus.Failed);
  });

  it('keeps in the state none of what it fetched when the sync at its pause does not land (#347)', async () => {
    const slow = await host(UNFINISHED);
    const partPath = inDownloads(`slow.bin${PART_SUFFIX}`);
    // Every sync of the part file refused. No checkpoint comes before the pause: one would fail
    // the download (above).
    // The state's own file still syncs, told apart by what it is on the disk.
    const probe = await openFile(join(folder.path, 'probe'), 'w');
    await probe.close();
    const handles = Object.getPrototypeOf(probe) as FileHandle;
    const datasync = Reflect.get(handles, 'datasync');
    const refused = vi.spyOn(handles, 'datasync').mockImplementation(function (this: FileHandle) {
      const part = existsSync(partPath) ? statSync(partPath, { bigint: true }).ino : undefined;
      if (part !== undefined && fstatSync(this.fd, { bigint: true }).ino === part) {
        return Promise.reject(Object.assign(new Error('EIO'), { code: 'EIO' }));
      }
      return datasync.call(this);
    });
    onTestFinished(() => {
      refused.mockRestore();
    });
    const downloads = await open({ checkpointMs: 60_000 });
    const [added] = downloads.add({ urls: [slow.url] });
    await until(() => downloads.find(added!.id).downloadedBytes > 128 * 1024);

    await downloads.pause(added!.id);
    expect(downloads.find(added!.id).downloadedBytes).toBe(0);
    await downloads.close();

    // Read once, after the close, which waits for the last write (.claude/gotchas.md, Specs).
    const saved = JSON.parse(await readFile(join(folder.path, 'data', 'state.json'), 'utf8')) as {
      downloads: { downloadedBytes: number; segments: { downloaded: number }[] }[];
    };
    expect(
      saved.downloads.map(({ downloadedBytes, segments }) => [
        downloadedBytes,
        segments.reduce((sum, segment) => sum + segment.downloaded, 0),
      ]),
    ).toEqual([[0, 0]]);
  });

  it('keeps every byte of a download that completes while a checkpoint syncs, and while its file is put in place (#347)', async () => {
    // Only the checkpoint's sync is slow: the download completes while one is on its way.
    let syncing = 0;
    const sync = Reflect.get(DownloadTask.prototype, 'sync');
    const slowed = vi.spyOn(DownloadTask.prototype, 'sync').mockImplementation(async function (
      this: DownloadTask,
    ) {
      syncing += 1;
      try {
        // eslint-disable-next-line scia/no-fixed-sleep -- the case itself: a slow sync
        await new Promise((resolve) => setTimeout(resolve, 300));
        await sync.call(this);
      } finally {
        syncing -= 1;
      }
    });
    onTestFinished(() => {
      slowed.mockRestore();
    });
    const { url } = await host({ chunkDelayMs: 5 });
    const downloads = await open({
      checkpointMs: 5,
      // The mark and the rename that end a run, as long as Windows' stream and an antivirus may
      // make them: a checkpoint's sync ends while the file is put in place.
      // eslint-disable-next-line scia/no-fixed-sleep -- the case itself: a slow mark and rename
      markDownloaded: () => new Promise((resolve) => setTimeout(resolve, 250)),
    });
    const [added] = downloads.add({ urls: [url] });

    await until(() => statusOf(downloads, added!.id) === DownloadStatus.Completed);
    await until(() => syncing === 0);

    const completed = downloads.find(added!.id);
    expect([completed.downloadedBytes, completed.totalBytes]).toEqual([body.length, body.length]);
    await downloads.close();
    // Read once, after the close, which waits for the last write (.claude/gotchas.md, Specs).
    const saved = JSON.parse(await readFile(join(folder.path, 'data', 'state.json'), 'utf8')) as {
      downloads: { downloadedBytes: number; segments: { downloaded: number }[] }[];
    };
    expect(
      saved.downloads.map(({ downloadedBytes, segments }) => [
        downloadedBytes,
        segments.reduce((sum, segment) => sum + segment.downloaded, 0),
      ]),
    ).toEqual([[body.length, body.length]]);
  });

  it('pauses, keeps the bytes, and resumes to the same file', async () => {
    const held = await host(HELD);
    const downloads = await open();
    const [added] = downloads.add({ urls: [held.url] });
    await until(() => downloads.find(added!.id).downloadedBytes > 0);

    const paused = await downloads.pause(added!.id);

    expect(paused.status).toBe(DownloadStatus.Paused);
    expect(paused.downloadedBytes).toBeGreaterThan(0);
    expect(paused.bytesPerSecond).toBe(0);
    expect([paused.etaSeconds, paused.stalled]).toEqual([null, false]);
    expect(downloads.find(added!.id)).toMatchObject({ etaSeconds: null, stalled: false });
    expect(existsSync(inDownloads('sample.bin.scia'))).toBe(true);

    held.release();
    downloads.resume(added!.id);
    await until(() => statusOf(downloads, added!.id) === DownloadStatus.Completed);
    expect(Buffer.compare(await readFile(inDownloads('sample.bin')), body)).toBe(0);
  });

  it('goes on after the engine stops and starts again', async () => {
    const held = await host(HELD);
    const first = await open();
    const [added] = first.add({ urls: [held.url] });
    await until(() => first.find(added!.id).downloadedBytes > 0);
    await first.close();
    const keptAtTheStop = first.find(added!.id).downloadedBytes;

    held.release();
    const second = await open();

    // The stop's last save comes after the runs ended: the next start finds what they kept (#359).
    expect(second.find(added!.id).downloadedBytes).toBe(keptAtTheStop);
    await until(() => statusOf(second, added!.id) === DownloadStatus.Completed);
    expect(Buffer.compare(await readFile(inDownloads('sample.bin')), body)).toBe(0);
  });

  // An engine whose process is ended while it stops leaves the step it reached in the log: an
  // installer run during a download once ended one before it wrote its state (#428).
  it('says, before it writes its state as it stops, how many downloads it stopped and how long their last syncs took', async () => {
    const held = await host(HELD);
    const logger = recordingLogger();
    const store = new JsonStateStore(join(folder.path, 'data', 'state.json'));
    const downloads = await open({
      logger,
      store: {
        load: () => store.load(),
        save: (state) => {
          logger.info('saving');
          return store.save(state);
        },
      },
    });
    const [added] = downloads.add({ urls: [held.url] });
    await until(() => downloads.find(added!.id).downloadedBytes > 0);
    const probe = await openFile(join(folder.path, 'probe'), 'w');
    await probe.close();
    const handles = Object.getPrototypeOf(probe) as FileHandle;
    const datasync = Reflect.get(handles, 'datasync');
    const syncs = vi.spyOn(handles, 'datasync').mockImplementation(async function (
      this: FileHandle,
    ) {
      // eslint-disable-next-line scia/no-fixed-sleep -- the case itself: a disk slow to sync
      await new Promise((resolve) => setTimeout(resolve, 400));
      await datasync.call(this);
    });
    onTestFinished(() => {
      syncs.mockRestore();
    });
    const before = logger.lines.length;
    const closing = performance.now();

    await downloads.close();
    const closed = performance.now() - closing;

    const lines = logger.lines
      .slice(before)
      .map((line) => JSON.parse(line) as { event: string; count?: number; ms?: number });
    const stopped = lines.findIndex((line) => line.event === 'downloads_stopped');
    expect(stopped).toBeGreaterThanOrEqual(0);
    expect(lines[stopped]?.count).toBe(1);
    expect(lines[stopped]?.ms).toBeGreaterThanOrEqual(400);
    expect(lines[stopped]?.ms).toBeLessThanOrEqual(Math.ceil(closed));
    expect(lines.slice(stopped + 1).map((line) => line.event)).toContain('saving');
    expect(lines.slice(0, stopped).map((line) => line.event)).not.toContain('saving');
  });

  it('removes a running download with its unfinished bytes', async () => {
    const { url } = await host(HELD);
    const downloads = await open();
    const [added] = downloads.add({ urls: [url] });
    await until(() => downloads.find(added!.id).downloadedBytes > 0);

    await downloads.remove(added!.id);

    expect(downloads.snapshot().downloads).toEqual([]);
    expect(await readdir(join(folder.path, 'downloads'))).toEqual([]);
  });

  it('keeps a finished file when it is removed', async () => {
    const { url } = await host();
    const downloads = await open();
    const [one, two] = downloads.add({ urls: [url, url] });
    await until(
      () =>
        statusOf(downloads, one!.id) === DownloadStatus.Completed &&
        statusOf(downloads, two!.id) === DownloadStatus.Completed,
    );
    const names = [one, two].map((added) => downloads.find(added!.id).fileName).sort();

    await downloads.remove(one!.id);
    await downloads.remove(two!.id);

    expect(downloads.snapshot().downloads).toEqual([]);
    expect((await readdir(join(folder.path, 'downloads'))).sort()).toEqual(names);
    for (const name of names) {
      expect(Buffer.compare(await readFile(inDownloads(name)), body)).toBe(0);
    }
  });

  it('starts again what was running when the engine stopped, and leaves every other download as it was', async () => {
    const { url } = await host();
    const downloads = await openWithGroup(
      [
        { id: 'running', url, status: DownloadStatus.Downloading, group: null },
        { id: 'paused', status: DownloadStatus.Paused, group: null },
        {
          id: 'failed',
          status: DownloadStatus.Failed,
          failure: DownloadFailure.Network,
          group: null,
        },
        {
          id: 'done',
          status: DownloadStatus.Completed,
          completedAt: '2026-11-30T10:01:00.000Z',
          group: null,
        },
      ],
      {},
      [],
    );

    await until(() => statusOf(downloads, 'running') === DownloadStatus.Completed);
    expect(statusesOf(downloads)).toEqual({
      running: DownloadStatus.Completed,
      paused: DownloadStatus.Paused,
      failed: DownloadStatus.Failed,
      done: DownloadStatus.Completed,
    });
  });

  it('saves a download resumed behind a running one, which waits its turn', async () => {
    const running = await host(UNFINISHED);
    const { store, saved } = watchedStore();
    const downloads = await openWithGroup(
      [
        { id: 'running', url: running.url, group: null },
        { id: 'paused', status: DownloadStatus.Paused, group: null },
      ],
      { store },
      [],
    );
    await until(() => downloads.find('running').downloadedBytes > 0);
    const before = saved.length;

    downloads.resume('paused');

    expect(saved.slice(before)).toEqual([
      { running: DownloadStatus.Downloading, paused: DownloadStatus.Queued },
    ]);
  });

  it('throws away the pieces of a stream with its part file, removed alone or in a list', async () => {
    const downloadsFolder = join(folder.path, 'downloads');
    for (const name of ['alone', 'listed']) {
      const part = join(downloadsFolder, `${name}.bin${PART_SUFFIX}`);
      await mkdir(piecesOf(part), { recursive: true });
      await writeFile(join(piecesOf(part), '0.ts'), 'x');
      await writeFile(part, 'x');
    }
    const downloads = await openWithGroup(
      [
        { id: 'alone', named: true, status: DownloadStatus.Paused, group: null },
        { id: 'listed', named: true, status: DownloadStatus.Paused, group: null },
      ],
      {},
      [],
    );

    await downloads.remove('alone');
    expect(await downloads.removeMany(['listed'])).toEqual({ count: 1, unfinished: 1 });

    expect(downloads.snapshot().downloads).toEqual([]);
    expect(await readdir(downloadsFolder)).toEqual([]);
  });

  it('counts as paused none that completed in its stride while the pause stopped it', async () => {
    const { url } = await host();
    const marks: (() => void)[] = [];
    const downloads = await openWithGroup(
      [{ id: 'finishing', url, group: null }],
      {
        // Held at its finish, deaf to the pause's stop, until the spec lets it go.
        markDownloaded: () =>
          new Promise((resolve) => {
            marks.push(resolve);
          }),
      },
      [],
    );
    await until(() => marks.length > 0);

    const pausing = downloads.pauseMany(['finishing']);
    marks[0]!();

    expect(await pausing).toBe(0);
    expect(statusOf(downloads, 'finishing')).toBe(DownloadStatus.Completed);
  });

  describe('stops while a request stops downloads', () => {
    async function twoRunning(): Promise<DownloadManager> {
      const [alone, listed] = await Promise.all([host(HELD), host(HELD)]);
      const downloads = await openWithGroup(
        [
          { id: 'alone', url: alone.url, group: null },
          { id: 'listed', url: listed.url, group: null },
        ],
        {},
        [],
      );
      downloads.updateSettings({ maxConcurrentDownloads: 2 });
      await until(
        () =>
          downloads.find('alone').downloadedBytes > 0 &&
          downloads.find('listed').downloadedBytes > 0,
      );
      return downloads;
    }

    const keptState = () => new JsonStateStore(join(folder.path, 'data', 'state.json')).load();

    // One road at a time: a removal the stop waits for would cover the other's.
    it.each([
      ['alone', (downloads: DownloadManager) => downloads.remove('alone')],
      ['in a list', (downloads: DownloadManager) => downloads.removeMany(['alone'])],
    ])('keeps in its state no download removed meanwhile, %s', async (_, remove) => {
      const downloads = await twoRunning();

      const removing = remove(downloads);
      await downloads.close();
      await removing;

      expect((await keptState())?.downloads.map(({ id }) => id)).toEqual(['listed']);
      // The part file of the one kept, and no other.
      expect(await readdir(join(folder.path, 'downloads'))).toHaveLength(1);
    });

    // The engine answers its API until `close()` ends: a removal can come once the stop has begun.
    it.each([
      ['alone', (downloads: DownloadManager) => downloads.remove('alone')],
      ['in a list', (downloads: DownloadManager) => downloads.removeMany(['alone'])],
    ])('keeps in its state no download removed once it began to stop, %s', async (_, remove) => {
      const downloads = await twoRunning();
      // The last sync of each run, held until the spec lets it go: the stop has begun, and waits.
      const probe = await openFile(join(folder.path, 'probe'), 'w');
      await probe.close();
      const handles = Object.getPrototypeOf(probe) as FileHandle;
      const datasync = Reflect.get(handles, 'datasync');
      const held: (() => void)[] = [];
      const syncs = vi.spyOn(handles, 'datasync').mockImplementation(async function (
        this: FileHandle,
      ) {
        await new Promise<void>((resolve) => held.push(resolve));
        await datasync.call(this);
      });
      onTestFinished(() => {
        syncs.mockRestore();
      });

      const closing = downloads.close();
      await until(() => held.length >= 2);
      const removing = remove(downloads);
      syncs.mockRestore();
      for (const release of held) release();
      await closing;
      await removing;

      expect((await keptState())?.downloads.map(({ id }) => id)).toEqual(['listed']);
      // The part file of the one kept, and no other.
      expect(await readdir(join(folder.path, 'downloads'))).toHaveLength(1);
    });

    // `close()` waits for the removals on their way, and for one asked while it waits for them.
    it('keeps in its state no download removed while it waits for another removal', async () => {
      const downloadsFolder = join(folder.path, 'downloads');
      await mkdir(downloadsFolder, { recursive: true });
      for (const name of ['first', 'second']) {
        await writeFile(join(downloadsFolder, `${name}.bin${PART_SUFFIX}`), 'x');
      }
      const logger = recordingLogger();
      const downloads = await openWithGroup(
        [
          { id: 'first', named: true, status: DownloadStatus.Paused, group: null },
          { id: 'second', named: true, status: DownloadStatus.Paused, group: null },
        ],
        { logger },
        [],
      );
      const gates = new Map<string, () => void>();
      for (const name of ['first', 'second']) {
        const path = join(downloadsFolder, `${name}.bin${PART_SUFFIX}`);
        disk.held.set(
          path,
          new Promise((resolve) => {
            gates.set(name, resolve);
          }),
        );
      }
      onTestFinished(() => {
        disk.held.clear();
      });

      const removingFirst = downloads.remove('first');
      const closing = downloads.close();
      await until(() => logger.lines.some((line) => line.includes('downloads_stopped')));
      const removingSecond = downloads.remove('second');
      // The second lets go only once the first has ended, and the stop has had its turn after it.
      void removingFirst.then(() =>
        setImmediate(() => {
          gates.get('second')!();
        }),
      );
      gates.get('first')!();
      await closing;
      await Promise.all([removingFirst, removingSecond]);

      expect((await keptState())?.downloads).toEqual([]);
      expect(await readdir(downloadsFolder)).toEqual([]);
    });

    // Its last save has taken the state: a removal then would throw away the bytes of a row the
    // file keeps, and is refused, leaving both as they are.
    it.each([
      ['alone', (downloads: DownloadManager) => downloads.remove('late')],
      ['in a list', (downloads: DownloadManager) => downloads.removeMany(['late'])],
    ])('refuses a removal asked once its last save has begun, %s', async (_, remove) => {
      const downloadsFolder = join(folder.path, 'downloads');
      await mkdir(downloadsFolder, { recursive: true });
      const part = join(downloadsFolder, `late.bin${PART_SUFFIX}`);
      await writeFile(part, 'x');
      const logger = recordingLogger();
      const store = new JsonStateStore(join(folder.path, 'data', 'state.json'));
      const lastSave: (() => void)[] = [];
      const downloads = await openWithGroup(
        [{ id: 'late', named: true, status: DownloadStatus.Paused, group: null }],
        {
          logger,
          store: {
            load: () => store.load(),
            save: async (state) => {
              // The closing save alone: the one after the spec, at its last `close()`, goes on.
              if (
                lastSave.length === 0 &&
                logger.lines.some((line) => line.includes('downloads_stopped'))
              ) {
                await new Promise<void>((resolve) => lastSave.push(resolve));
              }
              return store.save(state);
            },
          },
        },
        [],
      );

      onTestFinished(() => {
        for (const release of lastSave) release();
      });

      const closing = downloads.close();
      await until(() => lastSave.length > 0);
      const removing = remove(downloads);
      await expect(removing).rejects.toMatchObject({
        refusal: ManagerRefusal.Conflict,
        message: 'Scia is stopping.',
      });
      lastSave[0]!();
      await closing;

      expect((await keptState())?.downloads.map(({ id }) => id)).toEqual(['late']);
      expect(existsSync(part)).toBe(true);
    });

    it('keeps paused a download paused meanwhile, alone or in a list (#472)', async () => {
      const downloads = await twoRunning();

      const pausing = Promise.all([downloads.pause('alone'), downloads.pauseMany(['listed'])]);
      await downloads.close();
      await pausing;

      expect((await keptState())?.downloads.map(({ id, status }) => ({ id, status }))).toEqual([
        { id: 'alone', status: DownloadStatus.Paused },
        { id: 'listed', status: DownloadStatus.Paused },
      ]);
    });
  });

  describe('everything paused (#648)', () => {
    const PAUSED = DownloadStatus.Paused;

    it('pauses every download that runs or waits, in one change, and starts none in its place', async () => {
      const [running, waiting] = await Promise.all([host(HELD), host(HELD)]);
      const { store, saved } = watchedStore();
      const downloads = await openWithGroup(
        [
          { id: 'done', status: DownloadStatus.Completed, completedAt: '2026-11-30T10:01:00.000Z' },
          { id: 'failed', status: DownloadStatus.Failed, failure: DownloadFailure.Network },
          { id: 'running', url: running.url },
          { id: 'waiting', url: waiting.url },
        ],
        { store },
      );
      await until(() => downloads.find('running').downloadedBytes > 0);
      const before = saved.length;
      expect(downloads.snapshot().paused).toBe(false);

      const asked = downloads.pauseAll();

      const allPaused = {
        done: DownloadStatus.Completed,
        failed: DownloadStatus.Failed,
        running: PAUSED,
        waiting: PAUSED,
      };
      expect(statusesOf(downloads)).toEqual(allPaused);
      expect(downloads.snapshot().paused).toBe(true);
      expect(saved.slice(before)).toEqual([allPaused]);
      expect(await asked).toBe(2);
      expect(await runsNothing(downloads)).toBe(true);
      expect(waiting.asked).toEqual([]);
    });

    it('keeps a link added meanwhile paused, also after a restart, until everything is resumed', async () => {
      const [first, added] = await Promise.all([host(HELD), host()]);
      const downloads = await openWithGroup([{ id: 'first', url: first.url }]);
      await until(() => downloads.find('first').downloadedBytes > 0);

      // Before the running one has stopped, and after.
      const pausing = downloads.pauseAll();
      const [early] = downloads.add({ urls: [added.url] });
      await pausing;
      const [late] = downloads.add({ urls: [added.url] });
      expect([early!.status, late!.status]).toEqual([PAUSED, PAUSED]);

      await downloads.close();
      const again = await open();
      expect(again.snapshot().paused).toBe(true);
      expect(Object.values(statusesOf(again))).toEqual([PAUSED, PAUSED, PAUSED]);
      expect(await runsNothing(again)).toBe(true);
      expect(added.asked).toEqual([]);

      first.release();
      expect(again.resumeAll()).toBe(3);

      expect(again.snapshot().paused).toBe(false);
      await until(() =>
        Object.values(statusesOf(again)).every((status) => status === DownloadStatus.Completed),
      );
      // Added now, it starts as it always did.
      const [after] = again.add({ urls: [added.url] });
      await until(() => statusOf(again, after!.id) === DownloadStatus.Completed);
    });

    it('resumes what was paused by hand before too, and leaves a failed one as it is', async () => {
      const [byHand, waiting] = await Promise.all([host(), host()]);
      const downloads = await openWithGroup([
        { id: 'byHand', url: byHand.url, status: PAUSED },
        { id: 'failed', status: DownloadStatus.Failed, failure: DownloadFailure.Network },
      ]);
      await downloads.pauseAll();
      const [added] = downloads.add({ urls: [waiting.url] });

      expect(downloads.resumeAll()).toBe(2);

      await until(
        () =>
          statusOf(downloads, 'byHand') === DownloadStatus.Completed &&
          statusOf(downloads, added!.id) === DownloadStatus.Completed,
      );
      expect(statusOf(downloads, 'failed')).toBe(DownloadStatus.Failed);
    });

    it('is not what a pause of every running download by name does: a link added then starts (#924)', async () => {
      const [first, second, added] = await Promise.all([host(HELD), host(HELD), host()]);
      const downloads = await openWithGroup([
        { id: 'first', url: first.url },
        { id: 'second', url: second.url },
      ]);
      await until(() => downloads.find('first').downloadedBytes > 0);

      expect(await downloads.pauseMany(['first', 'second'])).toBe(2);
      const [after] = downloads.add({ urls: [added.url] });

      expect(downloads.snapshot().paused).toBe(false);
      expect(after!.status).not.toBe(PAUSED);
      await until(() => statusOf(downloads, after!.id) === DownloadStatus.Completed);
      expect(statusesOf(downloads)).toMatchObject({ first: PAUSED, second: PAUSED });
    });

    it('stays on as some downloads are resumed by name (#924)', async () => {
      const [mine, other] = await Promise.all([host(), host()]);
      const downloads = await openWithGroup([
        { id: 'mine', url: mine.url },
        { id: 'other', url: other.url, status: PAUSED },
      ]);
      await downloads.pauseAll();

      expect(downloads.resumeMany(['mine'])).toBe(1);
      await until(() => statusOf(downloads, 'mine') === DownloadStatus.Completed);

      expect(downloads.snapshot().paused).toBe(true);
      expect(statusOf(downloads, 'other')).toBe(PAUSED);
      expect(other.asked).toEqual([]);
    });

    it('says the change with no download to act on: the next link waits, or no longer does', async () => {
      const downloads = await open();
      await new Promise((resolve) => setTimeout(resolve, 0));
      const before = await downloads.nextChange(-1);

      expect(await downloads.pauseAll()).toBe(0);
      const between = await downloads.nextChange(before);
      expect(between).toBeGreaterThan(before);
      expect(downloads.snapshot().paused).toBe(true);

      expect(downloads.resumeAll()).toBe(0);
      expect(await downloads.nextChange(between)).toBeGreaterThan(between);
      expect(downloads.snapshot().paused).toBe(false);
    });

    it.each([
      ['Resume', { status: DownloadStatus.Paused }, (on: DownloadManager) => on.resume('mine')],
      [
        'Retry',
        { status: DownloadStatus.Failed, failure: DownloadFailure.Network },
        (on: DownloadManager) => on.resume('mine'),
      ],
      ['Start', { status: DownloadStatus.Ready }, (on: DownloadManager) => on.start('mine')],
      ['Start all', { status: DownloadStatus.Ready }, (on: DownloadManager) => on.startReady()],
    ] as const)(
      'goes on with a row at its own %s, and leaves the others paused',
      async (_, state, press) => {
        const [mine, other] = await Promise.all([host(), host()]);
        const downloads = await openWithGroup([
          { id: 'other', url: other.url, status: PAUSED },
          { id: 'mine', url: mine.url, ...state },
        ]);
        await downloads.pauseAll();

        press(downloads);
        await until(() => statusOf(downloads, 'mine') === DownloadStatus.Completed);

        expect(downloads.snapshot().paused).toBe(true);
        expect(statusOf(downloads, 'other')).toBe(PAUSED);
        expect(other.asked).toEqual([]);
      },
    );
  });

  describe('acts on a list of downloads in one change (#214)', () => {
    it('pauses every listed one at once, and starts none of them while it stops the running one', async () => {
      const [running, first, second] = await Promise.all([
        host(UNFINISHED),
        host(UNFINISHED),
        host(UNFINISHED),
      ]);
      const { store, saved } = watchedStore();
      const downloads = await openWithGroup(
        [
          { id: 'done', status: DownloadStatus.Completed, completedAt: '2026-11-30T10:01:00.000Z' },
          { id: 'running', url: running.url },
          { id: 'first', url: first.url },
          { id: 'second', url: second.url },
        ],
        { store },
      );
      await until(() => downloads.find('running').downloadedBytes > 0);
      const before = saved.length;

      // None listed can pause: nothing changes, nothing is saved.
      expect(await downloads.pauseMany(['nobody', 'done'])).toBe(0);
      expect(saved.length).toBe(before);

      const asked = downloads.pauseMany(['nobody', 'done', 'running', 'first', 'second']);

      // One change: the page never sees one of them paused and the others still waiting.
      const allPaused = {
        done: DownloadStatus.Completed,
        running: DownloadStatus.Paused,
        first: DownloadStatus.Paused,
        second: DownloadStatus.Paused,
      };
      expect(statusesOf(downloads)).toEqual(allPaused);
      expect(saved.slice(before)).toEqual([allPaused]);
      expect(await asked).toBe(3);
      // The running one has stopped, not only been said Paused.
      expect(await runsNothing(downloads)).toBe(true);
      expect(statusesOf(downloads)).toEqual({
        done: DownloadStatus.Completed,
        running: DownloadStatus.Paused,
        first: DownloadStatus.Paused,
        second: DownloadStatus.Paused,
      });
      expect(first.asked).toEqual([]);
      expect(second.asked).toEqual([]);
    });

    it('resumes one asked to resume while its pause still stops it, and starts it once the pause has ended (#462)', async () => {
      const [running, other] = await Promise.all([host(UNFINISHED), host(UNFINISHED)]);
      const downloads = await openWithGroup([
        { id: 'running', url: running.url },
        { id: 'other', url: other.url },
      ]);
      await until(() => downloads.find('running').downloadedBytes > 0);

      // Paused at once, both: the resume comes while the running one has not stopped yet.
      const paused = downloads.pauseMany(['running', 'other']);
      expect(downloads.resumeMany(['running', 'other'])).toBe(2);
      await paused;

      // One at a time (`openWithGroup`): the one that ran runs again, the other waits its turn.
      expect(statusesOf(downloads)).toEqual({
        running: DownloadStatus.Downloading,
        other: DownloadStatus.Queued,
      });
    });

    it('pauses one resumed while its pause still stops it, when it is paused again before that pause has ended (#462)', async () => {
      const [running, other] = await Promise.all([host(UNFINISHED), host(UNFINISHED)]);
      const downloads = await openWithGroup([
        { id: 'running', url: running.url },
        { id: 'other', url: other.url },
      ]);
      await until(() => downloads.find('running').downloadedBytes > 0);

      const paused = downloads.pauseMany(['running', 'other']);
      downloads.resumeMany(['running', 'other']);
      // Read before and after, while a run is on: the page hears the pause when it is said.
      const before = downloads.nextChange(-1);
      const again = downloads.pause('running');
      const after = downloads.nextChange(-1);
      expect(await after).toBeGreaterThan(await before);
      await Promise.all([paused, again]);

      expect((await again).status).toBe(DownloadStatus.Paused);
      expect(statusesOf(downloads)).toEqual({
        running: DownloadStatus.Paused,
        other: DownloadStatus.Downloading,
      });
    });

    it('refuses to resume one whose own pause still stops it, however often it is paused (#462)', async () => {
      const running = await host(UNFINISHED);
      const downloads = await openWithGroup([{ id: 'running', url: running.url }]);
      await until(() => downloads.find('running').downloadedBytes > 0);

      const first = downloads.pause('running');
      const second = downloads.pause('running');
      // A second run on the same part file would start, and the first would end it unseen.
      expect(() => downloads.resume('running')).toThrow(
        'Only a paused or failed download resumes.',
      );
      await Promise.all([first, second]);

      expect(downloads.find('running').status).toBe(DownloadStatus.Paused);
    });

    it('resumes the paused ones and retries the failed ones, each passing over the other', async () => {
      const [one, two] = await Promise.all([host(UNFINISHED), host(UNFINISHED)]);
      const gone = await host({ status: 404 });
      const { store, saved } = watchedStore();
      const downloads = await openWithGroup(
        [
          { id: 'one', url: one.url, status: DownloadStatus.Paused },
          { id: 'two', url: two.url, status: DownloadStatus.Paused },
          {
            id: 'failed',
            url: gone.url,
            status: DownloadStatus.Failed,
            failure: DownloadFailure.HttpStatus,
            failureStatus: 404,
          },
        ],
        { store },
      );
      const version = await downloads.nextChange(-1);

      // None listed moves on: nothing changes, nothing is saved.
      expect(downloads.resumeMany(['failed', 'nobody'])).toBe(0);
      expect(downloads.retryMany(['one', 'two'])).toBe(0);
      expect(await downloads.nextChange(-1)).toBe(version);

      const before = saved.length;
      expect(downloads.resumeMany(['one', 'two', 'failed'])).toBe(2);
      expect(saved[before]).toEqual({
        one: DownloadStatus.Queued,
        two: DownloadStatus.Queued,
        failed: DownloadStatus.Failed,
      });
      expect(downloads.find('one').status).not.toBe(DownloadStatus.Paused);
      expect(downloads.find('two').status).not.toBe(DownloadStatus.Paused);
      expect(downloads.find('failed').status).toBe(DownloadStatus.Failed);

      expect(downloads.retryMany(['one', 'two', 'failed'])).toBe(1);
      const retried = downloads.find('failed');
      expect(retried.status).not.toBe(DownloadStatus.Failed);
      expect(retried.failure).toBeNull();
      expect(retried.failureStatus).toBeNull();
      // Requeued, they run: the first in line takes the queue's one turn.
      await until(() => one.asked.length > 0);
    });

    it('starts every listed ready one in one change, and passes over the others (#411)', async () => {
      const [first, second] = await Promise.all([host(UNFINISHED), host(UNFINISHED)]);
      const { store, saved } = watchedStore();
      const downloads = await openWithGroup(
        [
          { id: 'first', url: first.url, status: DownloadStatus.Ready, group: null },
          { id: 'second', url: second.url, status: DownloadStatus.Ready, group: null },
          { id: 'paused', status: DownloadStatus.Paused, group: null },
        ],
        { store },
        [],
      );
      const version = await downloads.nextChange(-1);
      const before = saved.length;

      // None listed is ready: nothing changes, nothing is saved.
      expect(downloads.startMany(['paused', 'nobody'])).toBe(0);
      expect(await downloads.nextChange(-1)).toBe(version);
      expect(saved.length).toBe(before);

      expect(downloads.startMany(['first', 'second', 'paused', 'nobody', 'first'])).toBe(2);
      // One change: the page never sees one started and the other still ready.
      expect(saved[before]).toEqual({
        first: DownloadStatus.Queued,
        second: DownloadStatus.Queued,
        paused: DownloadStatus.Paused,
      });
      expect(downloads.find('paused').status).toBe(DownloadStatus.Paused);
      // Queued, they run: the first in line takes the queue's one turn.
      await until(() => first.asked.length > 0);
      expect(downloads.find('second').status).toBe(DownloadStatus.Queued);
    });

    it('opens a listed ready folder into a row of its files as its own Start does, and counts it (#411)', async () => {
      const folderLink = 'https://1fichier.com/dir/Holiday%20films';
      const resolver: LinkResolver = {
        hasService: () => true,
        serviceFor: () => Promise.resolve(undefined),
        unlock: () => Promise.reject(new Error('No service here.')),
        nameOf: () => Promise.resolve(undefined),
        open: () => Promise.reject(new Error('No service here.')),
      };
      const downloads = await openWithGroup(
        [{ id: 'folder', url: folderLink, status: DownloadStatus.Ready, group: null }],
        { resolver },
        [],
      );

      expect(downloads.startMany(['folder'])).toBe(1);

      expect(downloads.snapshot().downloads).toEqual([]);
      expect(downloads.snapshot().bundles.map((bundle) => bundle.name)).toEqual(['Holiday films']);
    });

    it('lets the queue move once a pause or a removal has ended', async () => {
      const [running, next, last] = await Promise.all([
        host(UNFINISHED),
        host(UNFINISHED),
        host(UNFINISHED),
      ]);
      const downloads = await openWithGroup([
        { id: 'running', url: running.url },
        { id: 'next', url: next.url, group: null },
        { id: 'last', url: last.url, group: null },
      ]);
      await until(() => downloads.find('running').downloadedBytes > 0);

      await downloads.pauseMany(['running']);
      await until(() => statusOf(downloads, 'next') === DownloadStatus.Downloading);

      await downloads.removeMany(['next']);
      await until(() => statusOf(downloads, 'last') === DownloadStatus.Downloading);
    });

    it('takes off the list, and counts, only what is still there after its waits, in one change saved', async () => {
      const slow = await host(UNFINISHED);
      const { store, saved } = watchedStore();
      const downloads = await openWithGroup(
        [
          { id: 'running', url: slow.url },
          {
            id: 'done',
            group: null,
            status: DownloadStatus.Completed,
            completedAt: '2026-11-30T10:01:00.000Z',
          },
          { id: 'paused', status: DownloadStatus.Paused },
          { id: 'kept', status: DownloadStatus.Paused, group: null },
        ],
        { store },
      );
      await until(() => downloads.find('running').downloadedBytes > 0);

      const removing = downloads.removeMany(['running', 'done', 'paused']);
      // While it stops the running one, "Clear completed" takes the finished one, and the paused
      // one's own × takes it.
      downloads.clearCompleted(everyId(downloads));
      await downloads.remove('paused');

      expect(await removing).toEqual({ count: 1, unfinished: 1 });
      expect(downloads.snapshot().downloads.map((download) => download.id)).toEqual(['kept']);
      expect(saved.at(-1)).toEqual({ kept: DownloadStatus.Paused });
    });

    it('clears the completed downloads it is given alone, and a group only when given all of it (#329)', async () => {
      const done = { status: DownloadStatus.Completed, completedAt: '2026-11-30T10:01:00.000Z' };
      const downloads = await openWithGroup(
        [
          { id: 'counted', group: null, ...done },
          { id: 'just-ended', group: null, ...done },
          { id: 'paused', group: null, status: DownloadStatus.Paused },
          { id: 'album-1', group: 'album', ...done },
          { id: 'album-2', group: 'album', ...done },
        ],
        {},
        [{ id: 'album', name: 'Album' }],
      );

      downloads.clearCompleted(['counted', 'paused', 'album-1', 'gone']);

      expect(everyId(downloads)).toEqual(['just-ended', 'paused', 'album-1', 'album-2']);
      downloads.clearCompleted(['album-1', 'album-2']);
      expect(everyId(downloads)).toEqual(['just-ended', 'paused']);
      expect(downloads.snapshot().groups).toEqual([]);
    });

    it('clears a group only whole: the completed files of a group not yet finished stay, with their group', async () => {
      const finished = await host({ fileName: 'lesson-1.mp4' });
      const done = { status: DownloadStatus.Completed, completedAt: '2026-11-30T10:01:00.000Z' };
      const downloads = await openWithGroup(
        [
          { id: 'plain', group: null, ...done },
          { id: 'album-1', group: 'album', ...done },
          { id: 'album-2', group: 'album', ...done },
          { id: 'lesson-1', url: finished.url },
          { id: 'lesson-2', status: DownloadStatus.Paused },
        ],
        {},
        [
          { id: 'album', name: 'Album' },
          { id: 'course', name: 'Course' },
        ],
      );
      await until(() => statusOf(downloads, 'lesson-1') === DownloadStatus.Completed);

      downloads.clearCompleted(everyId(downloads));

      expect(statusesOf(downloads)).toEqual({
        'lesson-1': DownloadStatus.Completed,
        'lesson-2': DownloadStatus.Paused,
      });
      expect(downloads.snapshot().groups).toEqual([{ id: 'course', name: 'Course' }]);
      expect(Buffer.compare(await readFile(inDownloads('lesson-1.mp4')), body)).toBe(0);
    });

    it.each([
      ['paused', { status: DownloadStatus.Paused }],
      ['running', {}],
    ] as const)(
      'takes off the completed files it is given of a group whose others are %s, in one save (#924)',
      async (state, others) => {
        const [first, second, rest] = await Promise.all([
          host({ fileName: 'lesson-1.mp4' }),
          host({ fileName: 'lesson-2.mp4' }),
          host(HELD),
        ]);
        const { store, saved } = watchedStore();
        const downloads = await openWithGroup(
          [
            { id: 'lesson-1', url: first.url },
            { id: 'lesson-2', url: second.url },
            { id: 'cover', url: rest.url, ...others },
          ],
          { store },
        );
        await until(
          () =>
            statusOf(downloads, 'lesson-1') === DownloadStatus.Completed &&
            statusOf(downloads, 'lesson-2') === DownloadStatus.Completed &&
            (state === 'paused' || downloads.find('cover').downloadedBytes > 0),
        );
        const cover = statusOf(downloads, 'cover');
        const before = saved.length;

        expect(await downloads.removeMany(['lesson-1', 'lesson-2'])).toEqual({
          count: 2,
          unfinished: 0,
        });

        expect(statusesOf(downloads)).toEqual({ cover });
        expect(downloads.snapshot().groups).toEqual([{ id: 'course', name: 'Course' }]);
        // Never one gone and the other still there.
        const after = saved.slice(before).map((each) => Object.keys(each));
        expect(after.at(-1)).toEqual(['cover']);
        expect(after.filter((ids) => ids.length === 2)).toEqual([]);
        for (const name of ['lesson-1.mp4', 'lesson-2.mp4']) {
          expect(Buffer.compare(await readFile(inDownloads(name)), body)).toBe(0);
        }
      },
    );

    it('removes every listed one in one change, keeps the finished file, and starts none of them meanwhile', async () => {
      const finished = await host({ fileName: 'lesson-1.mp4' });
      const [running, waiting] = await Promise.all([host(UNFINISHED), host(UNFINISHED)]);
      const unlocks: string[] = [];
      const resolver: LinkResolver = {
        hasService: () => false,
        serviceFor: (url) => {
          unlocks.push(url);
          return Promise.resolve(undefined);
        },
        unlock: () => Promise.reject(new Error('No service here.')),
        nameOf: () => Promise.resolve(undefined),
        open: () => Promise.reject(new Error('No service here.')),
      };
      const downloads = await openWithGroup(
        [
          { id: 'done', url: finished.url },
          { id: 'running', url: running.url },
          { id: 'waiting', url: waiting.url },
        ],
        { resolver },
      );
      await until(
        () =>
          statusOf(downloads, 'done') === DownloadStatus.Completed &&
          downloads.find('running').downloadedBytes > 0,
      );
      expect(Buffer.compare(await readFile(inDownloads('lesson-1.mp4')), body)).toBe(0);

      let settled = false;
      const removing = downloads.removeMany(['done', 'running', 'waiting']).finally(() => {
        settled = true;
      });
      const hasSettled = () => settled;
      const listed: number[] = [];
      while (!hasSettled()) {
        listed.push(downloads.snapshot().downloads.length);
        await new Promise((resolve) => setImmediate(resolve));
      }

      expect(await removing).toEqual({ count: 3, unfinished: 2 });
      // All three on the list, or none: never a list that lost some of them.
      expect(listed.filter((count) => count !== 3 && count !== 0)).toEqual([]);
      expect(downloads.snapshot().downloads).toEqual([]);
      expect(downloads.snapshot().groups).toEqual([]);
      expect(await readdir(join(folder.path, 'downloads'))).toEqual(['lesson-1.mp4']);
      expect(Buffer.compare(await readFile(inDownloads('lesson-1.mp4')), body)).toBe(0);
      expect(waiting.asked).toEqual([]);
      expect(unlocks).not.toContain(waiting.url);
    });

    it('starts no listed one when another download ends while the removal waits', async () => {
      const [listed, other, waiting] = await Promise.all([host(), host(), host(UNFINISHED)]);
      const marks = new Map<string, () => void>();
      const downloads = await openWithGroup(
        [
          { id: 'listed', url: listed.url, fileName: 'listed.bin' },
          { id: 'other', url: other.url, fileName: 'other.bin', group: null },
          { id: 'waiting', url: waiting.url },
        ],
        {
          // Each held at its finish, deaf to the removal's stop, until the spec lets it go.
          markDownloaded: (path) =>
            new Promise((resolve) => {
              marks.set(path, resolve);
            }),
        },
      );
      downloads.updateSettings({ maxConcurrentDownloads: 2 });
      const markOf = (name: string) => marks.get(inDownloads(`${name}${PART_SUFFIX}`));
      await until(() => markOf('listed.bin') !== undefined && markOf('other.bin') !== undefined);

      const removing = downloads.removeMany(['listed', 'waiting']);
      markOf('other.bin')!();
      await until(() => statusOf(downloads, 'other') === DownloadStatus.Completed);
      await new Promise((resolve) => setImmediate(resolve));
      markOf('listed.bin')!();

      // The listed one finished in its stride: its file is kept, and it was not unfinished.
      expect(await removing).toEqual({ count: 2, unfinished: 1 });
      expect(downloads.snapshot().downloads.map((download) => download.id)).toEqual(['other']);
      expect(waiting.asked).toEqual([]);
    });

    it('keeps on the list one whose unfinished bytes could not be thrown away, and says so', async () => {
      const downloadsFolder = join(folder.path, 'downloads');
      await mkdir(join(downloadsFolder, `stuck.bin${PART_SUFFIX}`), { recursive: true });
      await writeFile(join(downloadsFolder, `stuck.bin${PART_SUFFIX}`, 'inside'), 'x');
      await writeFile(join(downloadsFolder, `thrown.bin${PART_SUFFIX}`), 'x');
      const downloads = await openWithGroup([
        { id: 'thrown', named: true, status: DownloadStatus.Paused },
        { id: 'stuck', named: true, status: DownloadStatus.Paused },
      ]);

      await expect(downloads.removeMany(['thrown', 'stuck'])).rejects.toThrow();

      expect(downloads.snapshot().downloads.map((download) => download.id)).toEqual(['stuck']);
      expect(downloads.snapshot().groups.map((group) => group.id)).toEqual(['course']);
      expect(existsSync(join(downloadsFolder, `thrown.bin${PART_SUFFIX}`))).toBe(false);

      // None of them could leave: nothing changes.
      const version = await downloads.nextChange(-1);
      await expect(downloads.removeMany(['stuck'])).rejects.toThrow();
      expect(await downloads.nextChange(-1)).toBe(version);
    });
  });

  it('takes every finished download off the list in one change, keeps their files, and touches nothing else (#215)', async () => {
    const finished = await host();
    const slow = await host(UNFINISHED);
    const gone = await host({ status: 404 });
    const store = new JsonStateStore(join(folder.path, 'data', 'state.json'));
    const saved: string[][] = [];
    const downloads = await open({
      store: {
        load: () => store.load(),
        save: (state) => {
          saved.push(state.downloads.map((download) => download.id));
          return store.save(state);
        },
      },
    });
    const [first, second] = downloads.add({ urls: [finished.url, finished.url] });
    const [failed] = downloads.add({ urls: [gone.url] });
    const [paused] = downloads.add({ urls: [slow.url] });
    await until(() => downloads.find(paused!.id).downloadedBytes > 0);
    await downloads.pause(paused!.id);
    await until(
      () =>
        statusOf(downloads, first!.id) === DownloadStatus.Completed &&
        statusOf(downloads, second!.id) === DownloadStatus.Completed &&
        statusOf(downloads, failed!.id) === DownloadStatus.Failed,
    );
    const names = [first, second].map((added) => downloads.find(added!.id).fileName).sort();
    const version = await downloads.nextChange(-1);
    const savesBefore = saved.length;

    downloads.clearCompleted(everyId(downloads));

    expect(downloads.snapshot().downloads.map((download) => download.id)).toEqual([
      failed!.id,
      paused!.id,
    ]);
    expect(downloads.find(paused!.id).status).toBe(DownloadStatus.Paused);
    expect(downloads.find(failed!.id).status).toBe(DownloadStatus.Failed);
    expect(await downloads.nextChange(-1)).toBe(version + 1);
    expect(saved.slice(savesBefore)).toEqual([[failed!.id, paused!.id]]);
    const left = await readdir(join(folder.path, 'downloads'));
    expect(left.filter((name) => names.includes(name)).sort()).toEqual(names);
    for (const name of names) {
      expect(Buffer.compare(await readFile(inDownloads(name)), body)).toBe(0);
    }
    expect(left).toContain('slow.bin.scia');
  });

  it('leaves a running, a waiting and a ready download as they are when it clears (#215)', async () => {
    const finished = await host();
    const slow = await host(UNFINISHED);
    const downloads = await open();
    downloads.updateSettings({ maxConcurrentDownloads: 1 });
    const [done] = downloads.add({ urls: [finished.url] });
    await until(() => statusOf(downloads, done!.id) === DownloadStatus.Completed);
    const [running, waiting] = downloads.add({ urls: [slow.url, slow.url] });
    const [ready] = await downloads.offer([new URL('ready.iso', finished.url).href]);
    await until(() => downloads.find(running!.id).downloadedBytes > 0);

    downloads.clearCompleted(everyId(downloads));

    expect(
      downloads.snapshot().downloads.map((download) => [download.id, download.status]),
    ).toEqual([
      [running!.id, DownloadStatus.Downloading],
      [waiting!.id, DownloadStatus.Queued],
      [ready!.id, DownloadStatus.Ready],
    ]);
  });

  it('takes away only its own row when the finished ones were cleared while it threw its bytes away (#215)', async () => {
    const finished = await host();
    const slow = await host(UNFINISHED);
    const store = new JsonStateStore(join(folder.path, 'data', 'state.json'));
    const saved: string[][] = [];
    const downloads = await open({
      store: {
        load: () => store.load(),
        save: (state) => {
          saved.push(state.downloads.map((download) => download.id));
          return store.save(state);
        },
      },
    });
    const [first, second] = downloads.add({ urls: [finished.url, finished.url] });
    const [paused] = downloads.add({ urls: [slow.url] });
    await until(() => downloads.find(paused!.id).downloadedBytes > 0);
    await downloads.pause(paused!.id);
    await until(
      () =>
        statusOf(downloads, first!.id) === DownloadStatus.Completed &&
        statusOf(downloads, second!.id) === DownloadStatus.Completed,
    );

    const names = [first, second].map((added) => downloads.find(added!.id).fileName).sort();

    // The removal waits on the disk for its part file; the clear lands meanwhile.
    const removing = downloads.remove(paused!.id);
    downloads.clearCompleted(everyId(downloads));
    await removing;

    expect(downloads.snapshot().downloads).toEqual([]);
    await downloads.close();
    expect(saved.at(-1)).toEqual([]);
    expect((await readdir(join(folder.path, 'downloads'))).sort()).toEqual(names);
  });

  it('changes nothing, and saves nothing, when no download is finished', async () => {
    const { url } = await host({ status: 404 });
    const store = new JsonStateStore(join(folder.path, 'data', 'state.json'));
    let saves = 0;
    const downloads = await open({
      store: {
        load: () => store.load(),
        save: (state) => {
          saves += 1;
          return store.save(state);
        },
      },
    });
    const [failed] = downloads.add({ urls: [url] });
    await until(() => statusOf(downloads, failed!.id) === DownloadStatus.Failed);
    const version = await downloads.nextChange(-1);
    const savesBefore = saves;

    downloads.clearCompleted(everyId(downloads));

    expect(downloads.snapshot().downloads.map((download) => download.id)).toEqual([failed!.id]);
    expect(await downloads.nextChange(-1)).toBe(version);
    expect(saves).toBe(savesBefore);
  });

  describe('a file its host replaces (#628)', () => {
    // Half of each connection's part comes of the first file; the next request, that of the one
    // connection the host drops, comes after the change.
    const REPLACED_HALFWAY = { ...HELD, drops: 1, dropAfterBytes: HELD.holdAfterBytes } as const;
    const other = randomBytes(3 * MIB + 11);

    it.each([
      ['smaller', other],
      ['larger', randomBytes(5 * MIB + 3)],
    ])('starts again from the first byte of a %s one, and mixes the two never', async (_, next) => {
      const logger = recordingLogger();
      const server = await host(REPLACED_HALFWAY);
      const downloads = await open({ logger });
      const [added] = downloads.add({ urls: [server.url] });
      await until(() => downloads.find(added!.id).downloadedBytes > 0);

      server.replaceWith(next, '"v2"');
      server.release();
      await until(() => statusOf(downloads, added!.id) === DownloadStatus.Completed);

      expect(Buffer.compare(await readFile(inDownloads('sample.bin')), next)).toBe(0);
      expect(downloads.find(added!.id).totalBytes).toBe(next.length);
      expect(logger.lines.filter((line) => line.includes('"file_replaced"'))).toHaveLength(1);
    });

    // News of the file, whichever connection meets it: not the failure of a trial (#870).
    it('starts again at once when an added connection is answered with the new one', async () => {
      const large = randomBytes(8 * MIB);
      const server = await host({ body: large, holdAfterBytes: 64 * 1024 });
      let asks = 0;
      let asksAtReplaced: number | undefined;
      const downloads = await open({
        logger: {
          ...silentLogger,
          // Counted here: a look from outside may come once the new run has asked too.
          info: (event) => {
            if (event === 'file_replaced') asksAtReplaced = asks;
          },
        },
        source: {
          probe: (...asked) => source.probe(...asked),
          open: (...asked) => {
            asks += 1;
            if (asks === 2) server.replaceWith(other, '"v2"');
            return source.open(...asked);
          },
        },
      });
      const [added] = downloads.add({ urls: [server.url] });

      // The first connection is still being served the old file, and held.
      await until(() => asksAtReplaced !== undefined);
      expect(asksAtReplaced).toBe(2);
      server.release();
      await until(() => statusOf(downloads, added!.id) === DownloadStatus.Completed);

      expect(Buffer.compare(await readFile(inDownloads('sample.bin')), other)).toBe(0);
    });

    it('starts again once in a run: a file that goes on changing fails, and Retry downloads it', async () => {
      const server = await host();
      let changing = true;
      const downloads = await open({
        source: {
          probe: (...asked) => source.probe(...asked),
          open: (...asked) =>
            changing ? Promise.reject(new FileReplaced()) : source.open(...asked),
        },
      });

      const [added] = downloads.add({ urls: [server.url] });
      await until(() => statusOf(downloads, added!.id) === DownloadStatus.Failed);

      expect(downloads.find(added!.id).failure).toBe(DownloadFailure.Incomplete);
      expect(server.ranges).toEqual(['bytes=0-0', 'bytes=0-0']);

      changing = false;
      downloads.resume(added!.id);
      await until(() => statusOf(downloads, added!.id) === DownloadStatus.Completed);
      expect(Buffer.compare(await readFile(inDownloads('sample.bin')), body)).toBe(0);
    });

    // The road of #106 through the manager (#109).
    it.each([
      ['smaller', other, '"v2"'],
      ['larger', randomBytes(5 * MIB + 3), '"v2"'],
      ['of the same size and another validator', randomBytes(body.length), '"v2"'],
    ])('starts again from one %s, replaced during a pause', async (_name, next, etag) => {
      const server = await host(HELD);
      const downloads = await open();
      const [added] = downloads.add({ urls: [server.url] });
      await until(() => downloads.find(added!.id).downloadedBytes > 0);
      await downloads.pause(added!.id);

      server.replaceWith(next, etag);
      server.release();
      downloads.resume(added!.id);
      await until(() => statusOf(downloads, added!.id) === DownloadStatus.Completed);

      expect(Buffer.compare(await readFile(inDownloads('sample.bin')), next)).toBe(0);
      expect(downloads.find(added!.id)).toMatchObject({
        totalBytes: next.length,
        downloadedBytes: next.length,
      });
    });
  });

  it('says why a download failed, and resumes it when asked', async () => {
    const { url } = await host({ status: 404 });
    const downloads = await open();

    const [added] = downloads.add({ urls: [url] });
    await until(() => statusOf(downloads, added!.id) === DownloadStatus.Failed);

    const failed = downloads.find(added!.id);
    expect(failed.failure).toBe(DownloadFailure.HttpStatus);
    expect(failed.failureStatus).toBe(404);
    expect(downloads.resume(added!.id).failure).toBeNull();
  });

  it('wakes whoever waits for a change', async () => {
    const downloads = await open();
    const version = await downloads.nextChange(-1);
    const next = downloads.nextChange(version);

    downloads.updateSettings({ connectionsPerDownload: 2 });

    expect(await next).toBeGreaterThan(version);
    expect(downloads.settings().connectionsPerDownload).toBe(2);
  });

  it('says when a download starts to run or wait, and when none does any more', async () => {
    const { url } = await host({ chunkBytes: 64 * 1024, chunkDelayMs: 20 });
    const downloads = await open();
    downloads.updateSettings({ maxConcurrentDownloads: 1 });
    const told: boolean[] = [];
    const stop = downloads.onBusyChange((busy) => told.push(busy));
    expect(downloads.isBusy()).toBe(false);

    const [first, second] = downloads.add({ urls: [url, url] });
    expect(downloads.isBusy()).toBe(true);
    // The second waits its turn while the first runs: still busy, and not said again.
    await downloads.pause(first!.id);
    expect(downloads.isBusy()).toBe(true);
    await downloads.pause(second!.id);
    expect(downloads.isBusy()).toBe(false);
    expect(told).toEqual([true, false]);

    stop();
    downloads.resume(first!.id);
    expect(downloads.isBusy()).toBe(true);
    expect(told).toEqual([true, false]);
  });

  describe('trashPlan (#491)', () => {
    const courseFolder = () => join(folder.path, 'downloads', 'Course');
    async function finishedInCourse(name: string): Promise<string> {
      await mkdir(courseFolder(), { recursive: true });
      await writeFile(join(courseFolder(), name), body);
      return join(courseFolder(), name);
    }

    it('answers the finished file of a download, and leaves the file and the row alone', async () => {
      const { url } = await host();
      const downloads = await open();
      const [added] = downloads.add({ urls: [url] });
      await until(() => statusOf(downloads, added!.id) === DownloadStatus.Completed);
      const path = inDownloads(downloads.find(added!.id).fileName);

      expect(await downloads.trashPlan([added!.id])).toEqual({
        files: [{ id: added!.id, path }],
        folders: [],
      });
      expect(Buffer.compare(await readFile(path), body)).toBe(0);
      expect(downloads.snapshot().downloads.map((download) => download.id)).toEqual([added!.id]);
    });

    it('stops a running download, throws its unfinished bytes away and takes its row off', async () => {
      const { url } = await host(HELD);
      const downloads = await open();
      const [added] = downloads.add({ urls: [url] });
      await until(() => downloads.find(added!.id).downloadedBytes > 0);

      expect(await downloads.trashPlan([added!.id])).toEqual({ files: [], folders: [] });
      expect(downloads.snapshot().downloads).toEqual([]);
      expect(await readdir(join(folder.path, 'downloads'))).toEqual([]);
    });

    it('offers a group folder once no row left on the list lies in it', async () => {
      const first = await finishedInCourse('one.bin');
      const second = await finishedInCourse('two.bin');
      const downloads = await openWithGroup(
        [
          {
            id: 'one',
            fileName: 'one.bin',
            status: DownloadStatus.Completed,
            directory: courseFolder(),
          },
          {
            id: 'two',
            fileName: 'two.bin',
            status: DownloadStatus.Completed,
            directory: courseFolder(),
          },
        ],
        {},
        [{ id: 'course', name: 'Course', directory: courseFolder() }],
      );

      expect(await downloads.trashPlan(['one', 'two'])).toEqual({
        files: [
          { id: 'one', path: first },
          { id: 'two', path: second },
        ],
        folders: [{ path: courseFolder(), subfolders: [] }],
      });
    });

    it("names the subfolders Scia made for a group's files, nested ones included", async () => {
      const part = join(courseFolder(), 'part');
      await mkdir(join(part, 'deep'), { recursive: true });
      await writeFile(join(part, 'deep', 'one.bin'), body);
      const downloads = await openWithGroup(
        [
          {
            id: 'one',
            fileName: 'one.bin',
            status: DownloadStatus.Completed,
            directory: join(part, 'deep'),
          },
        ],
        {},
        [{ id: 'course', name: 'Course', directory: courseFolder() }],
      );

      expect((await downloads.trashPlan(['one'])).folders).toEqual([
        { path: courseFolder(), subfolders: [join(part, 'deep'), part] },
      ]);
    });

    it('offers no group folder while a row that stays on the list lies in it', async () => {
      await finishedInCourse('one.bin');
      await finishedInCourse('kept.bin');
      const downloads = await openWithGroup(
        [
          {
            id: 'one',
            fileName: 'one.bin',
            status: DownloadStatus.Completed,
            directory: courseFolder(),
          },
          {
            id: 'kept',
            fileName: 'kept.bin',
            status: DownloadStatus.Completed,
            directory: courseFolder(),
          },
        ],
        {},
        [{ id: 'course', name: 'Course', directory: courseFolder() }],
      );

      expect((await downloads.trashPlan(['one'])).folders).toEqual([]);
    });

    it('offers no folder for a download that is not in a group, and passes over an id it does not know', async () => {
      const { url } = await host();
      const downloads = await open();
      const [added] = downloads.add({ urls: [url] });
      await until(() => statusOf(downloads, added!.id) === DownloadStatus.Completed);

      expect(await downloads.trashPlan([added!.id, 'nobody'])).toEqual({
        files: [{ id: added!.id, path: inDownloads(downloads.find(added!.id).fileName) }],
        folders: [],
      });
    });
  });
});
