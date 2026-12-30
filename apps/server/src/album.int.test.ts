import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { IntegrationId } from '@scia/contracts';
import { AlbumFailure, DownloadFailure, DownloadStatus, PageFailure, WaitCause } from '@scia/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type Album, Bunkr } from './bunkr.ts';
import { DownloadManager, type ManagerDeps } from './download-manager.ts';
import { HttpSource } from './http-source.ts';
import type { LinkResolver } from './link-resolver.ts';
import type { Logger } from './logger.ts';
import { JsonStateStore } from './state-store.ts';
import {
  type BunkrServer,
  type BunkrServerOptions,
  type SimulatedFile,
  albumPageOf,
  filePageOf,
  isSigned,
  startBunkrServer,
} from './testing/bunkr-server.ts';
import {
  type RangeServer,
  type RangeServerOptions,
  startRangeServer,
} from './testing/range-server.ts';
import { scratchFolder, until } from './testing/scratch.ts';

const MIB = 1024 * 1024;
// The page of Bunkr's that offers a file's download, which every file's page links to (#398).
const DOWNLOAD_PAGE = 'https://dl.bunkr.cr';

// An album pasted, from the paste to its files on disk: the manager, Bunkr's reader and the
// downloader, against a local host that answers as Bunkr does and local hosts of the files.
describe('a Bunkr album', () => {
  const source = new HttpSource('scia-test');
  const film = randomBytes(MIB + 11);
  // Half a MiB of the film sent, the rest held until the spec lets its host go on: one that sent
  // 64 KiB every 5 ms ended before a loaded spec paused it or cut its link (#311).
  const HELD = { holdAfterBytes: 512 * 1024 } as const;
  const notes = randomBytes(5000);
  const photo = randomBytes(70_000);
  let folder: Awaited<ReturnType<typeof scratchFolder>>;
  let hosts: RangeServer[];
  let site: BunkrServer | undefined;
  let manager: DownloadManager | undefined;
  let logged: string[];
  let logger: Logger;

  beforeEach(async () => {
    folder = await scratchFolder();
    hosts = [];
    logged = [];
    const log = (event: string, details?: object) => {
      logged.push(JSON.stringify({ event, ...details }));
    };
    logger = { info: log, warn: log, error: log };
  });
  afterEach(async () => {
    await manager?.close();
    manager = undefined;
    await site?.close();
    site = undefined;
    await Promise.all(hosts.map((host) => host.close()));
    await folder.remove();
  });

  async function host(body: Buffer, options: Partial<RangeServerOptions> = {}): Promise<string> {
    const started = await startRangeServer({ body, ...options });
    hosts.push(started);
    return started.url;
  }

  // A file server of Bunkr's: it refuses a link its signing service did not sign (#398).
  const fileServer = (body: Buffer, options: Partial<RangeServerOptions> = {}) =>
    host(body, { accepts: isSigned, ...options });

  // Three files, each on a server of its own. The notes are named otherwise by their server and
  // by their own page: the album's name wins.
  async function holiday(options: Partial<RangeServerOptions> = {}): Promise<SimulatedFile[]> {
    return [
      {
        id: '101',
        slug: 'Day-1-AbCd',
        original: 'Day 1.mp4',
        link: await fileServer(film, options),
      },
      {
        id: '102',
        slug: 'notes-EfGh',
        original: "Ada's notes.txt",
        heading: 'Notes of the trip.txt',
        link: await fileServer(notes, { fileName: '5f2c-0123456789ab.txt' }),
      },
      { id: '103', slug: 'photo-IjKl', name: 'photo-IjKl.jpg', link: await fileServer(photo) },
    ];
  }

  async function bunkr(options: Partial<BunkrServerOptions> = {}): Promise<BunkrServer> {
    site = await startBunkrServer({
      albums: { AbCd12: { title: 'Holiday 2026', files: await holiday() } },
      ...options,
    });
    return site;
  }

  async function open(
    on: BunkrServer,
    overrides: Partial<ManagerDeps> & { readonly timeoutMs?: number } = {},
  ): Promise<DownloadManager> {
    const { timeoutMs, ...deps } = overrides;
    manager = await DownloadManager.open({
      source,
      store: new JsonStateStore(join(folder.path, 'data', 'state.json')),
      defaultDirectory: join(folder.path, 'downloads'),
      logger,
      retryDelayMs: () => 1,
      bunkr: new Bunkr({
        userAgent: 'Scia/spec',
        site: on.url,
        retryDelayMs: () => 1,
        ...(timeoutMs === undefined ? {} : { timeoutMs }),
      }),
      ...deps,
    });
    return manager;
  }

  const inDownloads = (...names: string[]) => join(folder.path, 'downloads', ...names);
  const allDone = (downloads: DownloadManager, count: number) => {
    const { downloads: list } = downloads.snapshot();
    return list.length === count && list.every(({ status }) => status === DownloadStatus.Completed);
  };
  const failureOf = async (downloads: DownloadManager, id: string) => {
    await until(() => downloads.find(id).status === DownloadStatus.Failed);
    return downloads.find(id).failure;
  };

  it('gives each file of the album the limit its link was given (#42)', async () => {
    const on = await bunkr();
    const downloads = await open(on);

    const [album] = downloads.add({ urls: [`${on.url}/a/AbCd12`] });
    downloads.limitSpeed(album!.id, 50 * 1024 * 1024);
    await until(() => allDone(downloads, 3));

    expect(downloads.snapshot().downloads.map((file) => file.speedLimitBytesPerSecond)).toEqual([
      50 * 1024 * 1024,
      50 * 1024 * 1024,
      50 * 1024 * 1024,
    ]);
  });

  it('downloads every file of the album into a folder named after it, byte for byte', async () => {
    const on = await bunkr();
    const downloads = await open(on);

    const [album] = downloads.add({ urls: [`${on.url}/a/AbCd12`] });
    await until(() => allDone(downloads, 3));

    expect(await readdir(inDownloads())).toEqual(['Holiday 2026']);
    expect((await readdir(inDownloads('Holiday 2026'))).sort()).toEqual(
      ["Ada's notes.txt", 'Day 1.mp4', 'photo-IjKl.jpg'].sort(),
    );
    expect(Buffer.compare(await readFile(inDownloads('Holiday 2026', 'Day 1.mp4')), film)).toBe(0);
    expect(
      Buffer.compare(await readFile(inDownloads('Holiday 2026', "Ada's notes.txt")), notes),
    ).toBe(0);
    expect(
      Buffer.compare(await readFile(inDownloads('Holiday 2026', 'photo-IjKl.jpg')), photo),
    ).toBe(0);
    // The album's row left the list; its files took its place, in its order, each its own.
    const { downloads: list } = downloads.snapshot();
    expect(list.map(({ id }) => id)).not.toContain(album!.id);
    expect(list.map(({ fileName }) => fileName)).toEqual([
      'Day 1.mp4',
      "Ada's notes.txt",
      'photo-IjKl.jpg',
    ]);
    expect(list.map(({ url }) => url)).toEqual([
      `${on.url}/f/Day-1-AbCd`,
      `${on.url}/f/notes-EfGh`,
      `${on.url}/f/photo-IjKl`,
    ]);
    expect(list.every(({ via }) => via === null)).toBe(true);
  });

  // A title's dot begins no extension (#780).
  it('puts an album in the first free folder beside a file of its title, whatever dot it has', async () => {
    const on = await bunkr({
      albums: { AbCd12: { title: 'Golden hour. Day 3', files: await holiday() } },
    });
    await mkdir(inDownloads(), { recursive: true });
    await writeFile(inDownloads('Golden hour. Day 3'), 'a file of that name');
    const downloads = await open(on);

    downloads.add({ urls: [`${on.url}/a/AbCd12`] });
    await until(() => allDone(downloads, 3));

    expect((await readdir(inDownloads())).sort()).toEqual([
      'Golden hour. Day 3',
      'Golden hour. Day 3 (1)',
    ]);
  });

  it('goes on with every file of an album resumed by hand while everything is paused (#648)', async () => {
    const on = await bunkr();
    const downloads = await open(on);
    await downloads.pauseAll();
    const [album] = downloads.add({ urls: [`${on.url}/a/AbCd12`] });
    expect(album!.status).toBe(DownloadStatus.Paused);

    downloads.resume(album!.id);

    await until(() => allDone(downloads, 3));
    expect(downloads.snapshot().paused).toBe(true);
  });

  it("asks Bunkr's pages, its API and its signing service as its own pages do, and fetches each file with its download page as referrer", async () => {
    const on = await bunkr();
    const downloads = await open(on);

    downloads.add({ urls: [`${on.url}/a/AbCd12`] });
    await until(() => allDone(downloads, 3));

    // The page that lists every file, as gallery-dl asks it.
    expect(on.asked.filter(({ path }) => path === '/a/AbCd12').map(({ query }) => query)).toEqual([
      '?advanced=1',
    ]);
    // The API of the download page, asked from that page.
    const api = on.asked.filter(({ path }) => path === '/api/_001_v2');
    expect(api.map(({ method }) => method)).toEqual(['POST', 'POST', 'POST']);
    const ids = api.map(({ body }) => (JSON.parse(body) as { id: string }).id);
    expect(ids.sort()).toEqual(['101', '102', '103']);
    for (const { body, referer, origin } of api) {
      const { id } = JSON.parse(body) as { id: string };
      expect(JSON.parse(body)).toEqual({ id });
      expect(referer).toBe(`${DOWNLOAD_PAGE}/file/${id}`);
      expect(origin).toBe(DOWNLOAD_PAGE);
    }
    // The signing service, asked from the download page for each file's path, as it asks it.
    const signs = on.asked.filter(({ path }) => path === '/sign');
    expect(signs.map(({ method, query }) => [method, query])).toEqual(
      Array.from({ length: 3 }, () => ['GET', '?path=%2Ffiles%2Fsample.bin']),
    );
    for (const { referer, origin, body } of signs) {
      expect([referer, origin, body]).toEqual([`${DOWNLOAD_PAGE}/`, DOWNLOAD_PAGE, '']);
    }
    // Scia's own user agent, never a browser's.
    expect(new Set(on.asked.map(({ userAgent }) => userAgent))).toEqual(new Set(['Scia/spec']));
    for (const server of hosts) {
      expect(new Set(server.asked.map(({ referer }) => referer))).toEqual(
        new Set([`${DOWNLOAD_PAGE}/`]),
      );
    }
  });

  it('fetches each file at the link its download page signs, which its server refuses unsigned (#398)', async () => {
    const files: SimulatedFile[] = [
      { id: '1', slug: 'a', original: 'a.bin', link: await fileServer(notes) },
    ];
    // A path with a space: the signing service signs it decoded, as the download page sends it.
    const server = new URL(files[0]!.link).origin;
    const on = await bunkr({
      albums: { x: { title: 'Signed', files } },
      apiAnswer: JSON.stringify({ mediafiles: server, original: 'a.bin', path: '/files/a b.bin' }),
    });
    const downloads = await open(on);
    // What Bunkr's file servers do since November 2026, made here: a link not signed is refused.
    expect((await fetch(`${server}/files/a%20b.bin`)).status).toBe(403);

    downloads.add({ urls: [`${on.url}/a/x`] });
    await until(() => allDone(downloads, 1));

    expect(Buffer.compare(await readFile(inDownloads('Signed', 'a.bin')), notes)).toBe(0);
    expect(on.asked.filter(({ path }) => path === '/sign').map(({ query }) => query)).toEqual([
      '?path=%2Ffiles%2Fa%20b.bin',
    ]);
    const asked = hosts[0]?.asked.slice(1) ?? [];
    expect(asked.length).toBeGreaterThan(0);
    for (const { link } of asked) {
      const address = new URL(link ?? '', on.url);
      // The file's server and path, as the API gave them, and the signature for that path alone:
      // nothing more of the page's link (`n`, the name it was uploaded with).
      expect(address.pathname).toBe('/files/a%20b.bin');
      expect([...address.searchParams.keys()]).toEqual(['token', 'ex']);
      expect(isSigned(link ?? '')).toBe(true);
    }
  });

  it('never has the page reader asked about a file its server refuses (#869)', async () => {
    const refused = {
      id: '1',
      slug: 'a',
      original: 'a.bin',
      link: await host(notes, { status: 403 }),
    };
    const on = await bunkr({ albums: { x: { title: 'Refused', files: [refused] } } });
    let reads = 0;
    const read = () => {
      reads += 1;
      return Promise.resolve(undefined);
    };
    const downloads = await open(on, { pageReader: { read, readTitle: read } });

    downloads.add({ urls: [`${on.url}/a/x`] });
    await until(() => downloads.snapshot().downloads[0]?.status === DownloadStatus.Failed);

    expect(downloads.snapshot().downloads[0]).toMatchObject({
      failure: AlbumFailure.LinkFailed,
    });
    expect(hosts[0]?.asked.length).toBeGreaterThan(0);
    expect(reads).toBe(0);
  });

  it('says in the log how many files an album gave, never the album or a link', async () => {
    const on = await bunkr();
    const downloads = await open(on);

    downloads.add({ urls: [`${on.url}/a/AbCd12`] });
    await until(() => allDone(downloads, 3));

    expect(logged).toContain(JSON.stringify({ event: 'album_read', files: 3 }));
    for (const line of logged) {
      expect(line).not.toContain('AbCd12');
      expect(line).not.toContain('127.0.0.1');
    }
  });

  it('keeps every name inside the album folder, and the folder inside the download folder', async () => {
    const files: SimulatedFile[] = [
      { id: '1', slug: 'a', original: '..\\..\\evil.exe', link: await fileServer(notes) },
      { id: '2', slug: 'b', original: '../../../escape.txt', link: await fileServer(notes) },
      { id: '3', slug: 'c', original: 'CON.txt', link: await fileServer(notes) },
    ];
    const live: SimulatedFile = {
      id: '4',
      slug: 'd',
      original: 'set.mp3',
      link: await fileServer(notes),
    };
    const on = await bunkr({
      albums: { x: { title: '..', files }, y: { title: '../AC/DC: live', files: [live] } },
    });
    const downloads = await open(on);

    downloads.add({ urls: [`${on.url}/a/x`, `${on.url}/a/y`] });
    await until(() => allDone(downloads, 4));

    // A title is no path: its slashes are characters. One that says nothing is `download`, as
    // a magnet's.
    expect((await readdir(inDownloads())).sort()).toEqual(['.._AC_DC_ live', 'download'].sort());
    expect((await readdir(inDownloads('download'))).sort()).toEqual(
      ['_CON.txt', 'escape.txt', 'evil.exe'].sort(),
    );
    expect(await readdir(inDownloads('.._AC_DC_ live'))).toEqual(['set.mp3']);
    expect((await readdir(folder.path)).sort()).toEqual(['data', 'downloads']);
  });

  it('names the folder after the album id when the album has no title, and a file by its stored name when it has no other', async () => {
    const files: SimulatedFile[] = [
      { id: '1', slug: 'a', name: 'a-0123456789ab.bin', link: await fileServer(notes) },
    ];
    const on = await bunkr({ albums: { Qz9: { files } } });
    const downloads = await open(on);

    downloads.add({ urls: [`${on.url}/a/Qz9`] });
    await until(() => allDone(downloads, 1));

    expect(await readdir(inDownloads('Qz9'))).toEqual(['a-0123456789ab.bin']);
  });

  it('never overwrites: two files of one name, a file where the folder would be, a file already in the folder', async () => {
    const same = randomBytes(3000);
    const files: SimulatedFile[] = [
      { id: '1', slug: 'a', original: 'clip.mp4', link: await fileServer(notes) },
      { id: '2', slug: 'b', original: 'clip.mp4', link: await fileServer(same) },
    ];
    const on = await bunkr({
      albums: { a1: { title: 'Trip', files }, a2: { title: 'Mix', files } },
    });
    await mkdir(inDownloads('Mix'), { recursive: true });
    await writeFile(inDownloads('Trip'), 'a file, not a folder');
    await writeFile(inDownloads('Mix', 'clip.mp4'), 'already here');
    const downloads = await open(on);

    downloads.add({ urls: [`${on.url}/a/a1`] });
    await until(() => allDone(downloads, 2));
    downloads.add({ urls: [`${on.url}/a/a2`] });
    await until(() => allDone(downloads, 4));

    expect(await readFile(inDownloads('Trip'), 'utf8')).toBe('a file, not a folder');
    expect((await readdir(inDownloads('Trip (1)'))).sort()).toEqual(['clip (1).mp4', 'clip.mp4']);
    const trip = [
      await readFile(inDownloads('Trip (1)', 'clip.mp4')),
      await readFile(inDownloads('Trip (1)', 'clip (1).mp4')),
    ];
    expect(trip.map((bytes) => bytes.length).sort()).toEqual([notes.length, same.length].sort());
    // A folder of the album's name is shared, and its files take free names inside it.
    expect(await readFile(inDownloads('Mix', 'clip.mp4'), 'utf8')).toBe('already here');
    expect((await readdir(inDownloads('Mix'))).sort()).toEqual(
      ['clip (1).mp4', 'clip (2).mp4', 'clip.mp4'].sort(),
    );
  });

  it('gives its folder no name that a download on its way has (#794)', async () => {
    const trip = await startRangeServer({ body: film, ...HELD });
    hosts.push(trip);
    const files: SimulatedFile[] = [
      { id: '1', slug: 'a', original: 'clip.mp4', link: await fileServer(notes) },
      { id: '2', slug: 'b', original: 'map.png', link: await fileServer(photo) },
    ];
    const on = await bunkr({ albums: { a1: { title: 'Trip', files } } });
    const downloads = await open(on);
    const [file] = downloads.add({ urls: [trip.url.replace('sample.bin', 'trip')] });
    await until(() => downloads.find(file!.id).downloadedBytes > 0);

    downloads.add({ urls: [`${on.url}/a/a1`] });
    await until(() => downloads.snapshot().groups.length === 1);
    trip.release();
    await until(() => allDone(downloads, 3));

    expect(await readFile(inDownloads('trip'))).toEqual(film);
    expect((await readdir(inDownloads('Trip (1)'))).sort()).toEqual(['clip.mp4', 'map.png']);
  });

  it('keeps the name of a folder not made yet from a download that comes after (#794)', async () => {
    const files: SimulatedFile[] = [
      { id: '1', slug: 'a', original: 'clip.mp4', link: await fileServer(notes) },
      { id: '2', slug: 'b', original: 'map.png', link: await fileServer(photo) },
    ];
    const on = await bunkr({ albums: { a1: { title: 'Trip', files } }, delayMs: 200 });
    const downloads = await open(on);
    downloads.add({ urls: [`${on.url}/a/a1`] });
    await until(() => downloads.snapshot().groups.length === 1);
    const ids = downloads.snapshot().downloads.map(({ id }) => id);
    await downloads.pauseMany(ids);
    expect(existsSync(inDownloads('Trip'))).toBe(false);

    const [late] = downloads.add({ urls: [(await host(notes)).replace('sample.bin', 'trip')] });
    await until(() => downloads.find(late!.id).status === DownloadStatus.Completed);
    downloads.resumeMany(ids);
    await until(() => allDone(downloads, 3));

    expect(await readFile(inDownloads('trip (1)'))).toEqual(notes);
    expect((await readdir(inDownloads('Trip'))).sort()).toEqual(['clip.mp4', 'map.png']);
  });

  it('leaves a name free once what had it ended and left the disk (#794)', async () => {
    const files: SimulatedFile[] = [
      { id: '1', slug: 'a', original: 'clip.mp4', link: await fileServer(notes) },
      { id: '2', slug: 'b', original: 'map.png', link: await fileServer(photo) },
    ];
    const on = await bunkr({ albums: { a1: { title: 'Trip', files } } });
    const downloads = await open(on);
    const file = (await host(notes)).replace('sample.bin', 'Trip');
    const [first] = downloads.add({ urls: [file] });
    await until(() => allDone(downloads, 1));
    await rm(inDownloads('Trip'));

    downloads.add({ urls: [`${on.url}/a/a1`] });
    await until(() => allDone(downloads, 3));
    expect((await readdir(inDownloads('Trip'))).sort()).toEqual(['clip.mp4', 'map.png']);
    await rm(inDownloads('Trip'), { recursive: true });
    await downloads.remove(first!.id);

    downloads.add({ urls: [file] });
    await until(() => allDone(downloads, 3));
    expect(await readFile(inDownloads('Trip'))).toEqual(notes);
  });

  it('holds the files of an album under the speed limit', async () => {
    const files: SimulatedFile[] = [
      { id: '1', slug: 'a', original: 'a.bin', link: await fileServer(randomBytes(MIB / 2)) },
      { id: '2', slug: 'b', original: 'b.bin', link: await fileServer(randomBytes(MIB / 2)) },
    ];
    const on = await bunkr({ albums: { x: { title: 'Limited', files } } });
    const downloads = await open(on);
    downloads.updateSettings({ speedLimitBytesPerSecond: MIB / 2 });

    const startedAt = performance.now();
    downloads.add({ urls: [`${on.url}/a/x`] });
    await until(() => allDone(downloads, 2));

    // A megabyte in all at half a megabyte a second: two seconds, less the first bytes, which
    // wait for nothing.
    expect(performance.now() - startedAt).toBeGreaterThan(1500);
  });

  it('pauses a file of the album and resumes it from its bytes, reading its page and the API again', async () => {
    const files: SimulatedFile[] = [
      {
        id: '101',
        slug: 'Day-1-AbCd',
        original: 'Day 1.mp4',
        link: await fileServer(film, HELD),
      },
    ];
    const on = await bunkr({ albums: { x: { title: 'Slow', files } } });
    const downloads = await open(on);
    downloads.add({ urls: [`${on.url}/a/x`] });
    await until(() => downloads.snapshot().downloads[0]?.fileName === 'Day 1.mp4');
    const [file] = downloads.snapshot().downloads;
    await until(() => downloads.find(file!.id).downloadedBytes > 0);

    await downloads.pause(file!.id);
    const kept = downloads.find(file!.id).downloadedBytes;
    expect(existsSync(inDownloads('Slow', 'Day 1.mp4.scia'))).toBe(true);
    const [filmHost] = hosts;
    const askedBefore = filmHost?.ranges.length ?? 0;
    filmHost?.release();
    downloads.resume(file!.id);
    await until(() => downloads.find(file!.id).status === DownloadStatus.Completed);

    expect(Buffer.compare(await readFile(inDownloads('Slow', 'Day 1.mp4')), film)).toBe(0);
    expect(on.asked.filter(({ path }) => path === '/f/Day-1-AbCd')).toHaveLength(2);
    expect(on.asked.filter(({ path }) => path === '/api/_001_v2')).toHaveLength(2);
    // Resumed: past what was asked of the file at its start, its host was asked only from the
    // bytes kept on.
    const resumed = (filmHost?.ranges.slice(askedBefore) ?? []).filter(
      (range) => range !== 'bytes=0-0',
    );
    expect(resumed.length).toBeGreaterThan(0);
    for (const range of resumed) {
      expect(Number(/^bytes=(\d+)-/.exec(range ?? '')?.[1])).toBeGreaterThanOrEqual(kept);
    }
  });

  describe('a link that expires on the way (#646)', () => {
    // One file on a server that holds it halfway, and refuses every link while `refusing`.
    async function halfway() {
      const server = { refusing: false };
      const link = await fileServer(film, {
        ...HELD,
        accepts: (asked) => !server.refusing && isSigned(asked),
      });
      const fileHost = hosts[0]!;
      const status: Record<string, number> = {};
      const files: SimulatedFile[] = [{ id: '1', slug: 'a', original: 'a.bin', link }];
      const on = await bunkr({ albums: { x: { title: 'Expiring', files } }, status });
      const downloads = await open(on);
      downloads.add({ urls: [`${on.url}/a/x`] });
      await until(() => (downloads.snapshot().downloads[0]?.downloadedBytes ?? 0) > 0);
      const { id } = downloads.snapshot().downloads[0]!;
      const signed = () => on.asked.filter(({ path }) => path === '/sign').length;
      return { server, fileHost, status, on, downloads, id, signed };
    }
    const saved = () => readFile(inDownloads('Expiring', 'a.bin'));

    it('is asked for again, and the file goes on from its bytes', async () => {
      const { fileHost, on, downloads, id, signed } = await halfway();
      const first = fileHost.asked[0]?.link ?? '';

      fileHost.expireLinks(403);
      fileHost.release();
      await until(() => downloads.find(id).status !== DownloadStatus.Downloading);

      expect(downloads.find(id).status).toBe(DownloadStatus.Completed);
      expect(Buffer.compare(await saved(), film)).toBe(0);
      expect(on.asked.filter(({ path }) => path === '/api/_001_v2')).toHaveLength(2);
      expect(signed()).toBe(2);
      // Only what was missing came on the new link.
      const again = new Set(
        fileHost.asked.map(({ link }) => link ?? '').filter((l) => l !== first),
      );
      expect(again.size).toBe(1);
      const [renewed = ''] = again;
      expect(isSigned(renewed)).toBe(true);
      expect(fileHost.sentOn(renewed)).toBeGreaterThan(0);
      expect(fileHost.sentOn(renewed)).toBeLessThan(film.length);
      // The log says it happened, never which link.
      expect(logged).toContain(JSON.stringify({ event: 'link_signed_again', id }));
      expect(logged.join('\n')).not.toContain('token=');
    });

    it('fails the file when the new one is refused too, asking no more, and goes on from the bytes at a retry', async () => {
      const { server, fileHost, downloads, id, signed } = await halfway();

      server.refusing = true;
      fileHost.expireLinks(403);

      expect(await failureOf(downloads, id)).toBe(AlbumFailure.LinkFailed);
      expect(downloads.find(id).failureStatus).toBe(403);
      expect(signed()).toBe(2);
      const kept = downloads.find(id).downloadedBytes;
      expect(kept).toBeGreaterThan(0);
      server.refusing = false;
      const askedBefore = fileHost.asked.length;
      fileHost.release();
      downloads.resume(id);
      await until(() => downloads.find(id).status === DownloadStatus.Completed);
      expect(Buffer.compare(await saved(), film)).toBe(0);
      const resumed = fileHost.asked
        .slice(askedBefore)
        .filter(({ range }) => range !== 'bytes=0-0');
      expect(resumed.length).toBeGreaterThan(0);
      for (const { range } of resumed) {
        expect(Number(/^bytes=(\d+)-/.exec(range ?? '')?.[1])).toBeGreaterThanOrEqual(kept);
      }
    });

    it('fails the file with what Bunkr answers when it gives no new one', async () => {
      const { fileHost, status, downloads, id } = await halfway();

      status['/sign'] = 400;
      fileHost.expireLinks(403);

      expect(await failureOf(downloads, id)).toBe(DownloadFailure.HttpStatus);
      expect(downloads.find(id).failureStatus).toBe(400);
      expect(downloads.find(id).downloadedBytes).toBeGreaterThan(0);
    });
  });

  it('goes on with the files of an album after the engine stops and starts again', async () => {
    const files: SimulatedFile[] = [
      { id: '1', slug: 'a', original: 'a.bin', link: await fileServer(film, HELD) },
    ];
    const on = await bunkr({ albums: { x: { title: 'Again', files } } });
    const first = await open(on);
    first.add({ urls: [`${on.url}/a/x`] });
    await until(() => (first.snapshot().downloads[0]?.downloadedBytes ?? 0) > 0);
    await first.close();
    hosts[0]?.release();

    const second = await open(on);

    await until(() => allDone(second, 1));
    expect(Buffer.compare(await readFile(inDownloads('Again', 'a.bin')), film)).toBe(0);
  });

  it('reads an album added before a restart at the next start', async () => {
    const on = await bunkr();
    const letGo = on.hold();
    const first = await open(on);
    first.add({ urls: [`${on.url}/a/AbCd12`] });
    await until(() => on.asked.length > 0);
    await first.close();
    letGo();

    const second = await open(on);

    await until(() => allDone(second, 3));
    expect(await readdir(inDownloads('Holiday 2026'))).toHaveLength(3);
  });

  it('pauses an album while its page is read, and adds nothing until it is resumed', async () => {
    const on = await bunkr();
    const letGo = on.hold();
    const downloads = await open(on);
    const [album] = downloads.add({ urls: [`${on.url}/a/AbCd12`] });
    await until(() => on.asked.length > 0);

    // Its run has ended when the pause answers: nothing it read can add a file afterwards.
    await downloads.pause(album!.id);

    expect(downloads.snapshot().downloads.map(({ id }) => id)).toEqual([album!.id]);
    expect(downloads.find(album!.id).status).toBe(DownloadStatus.Paused);
    letGo();
    downloads.resume(album!.id);
    await until(() => allDone(downloads, 3));
  });

  it('removes an album while its page is read, and adds none of its files', async () => {
    const on = await bunkr();
    on.hold();
    const downloads = await open(on);
    const [album] = downloads.add({ urls: [`${on.url}/a/AbCd12`] });
    await until(() => on.asked.length > 0);

    await downloads.remove(album!.id);

    expect(downloads.snapshot().downloads).toEqual([]);
    expect(existsSync(inDownloads('Holiday 2026'))).toBe(false);
  });

  // A reader that answers the album only once its read was stopped: its last bytes may arrive as
  // the stop does.
  class AnswersAfterItsStop extends Bunkr {
    reading = false;

    override async readAlbum(url: string, signal: AbortSignal): Promise<Album> {
      const album = await super.readAlbum(url, new AbortController().signal);
      const stopped = once(signal, 'abort');
      this.reading = true;
      await stopped;
      return album;
    }
  }

  it.each(['pause', 'remove'] as const)(
    'adds nothing of an album whose page was read as a %s came, and leaves the rest of the list',
    async (stop) => {
      const on = await bunkr();
      const reader = new AnswersAfterItsStop({ userAgent: 'Scia/spec', site: on.url });
      const downloads = await open(on, { bunkr: reader });
      const [album] = downloads.add({ urls: [`${on.url}/a/AbCd12`] });
      const [other] = downloads.add({ urls: [await host(notes)] });
      await until(
        () => reader.reading && downloads.find(other!.id).status === DownloadStatus.Completed,
      );

      await downloads[stop](album!.id);

      expect(downloads.snapshot().downloads.map(({ id }) => id)).toEqual(
        stop === 'pause' ? [album!.id, other!.id] : [other!.id],
      );
      expect(downloads.snapshot().groups).toEqual([]);
    },
  );

  it('names a file page pasted by itself after its page, and fetches it the same way', async () => {
    const on = await bunkr();
    const downloads = await open(on);

    const [file] = downloads.add({ urls: [`${on.url}/f/notes-EfGh`] });
    await until(() => downloads.find(file!.id).status === DownloadStatus.Completed);

    // Its page's heading, not what its server calls it.
    expect(downloads.find(file!.id).fileName).toBe('Notes of the trip.txt');
    expect(Buffer.compare(await readFile(inDownloads('Notes of the trip.txt')), notes)).toBe(0);
  });

  it('waits for a site that does not answer, instead of failing its file (#724)', async () => {
    const on = await bunkr();
    const downloads = await open(on);
    await on.close();

    const [file] = downloads.add({ urls: [`${on.url}/f/notes-EfGh`] });
    await until(() => downloads.find(file!.id).waiting === WaitCause.Host);
    expect(downloads.find(file!.id).failure).toBeNull();
  });

  it('keeps a file pasted by itself in the download folder, whatever its page calls it', async () => {
    const files: SimulatedFile[] = [
      { id: '7', slug: 'esc', heading: '..\\..\\escape.txt', link: await fileServer(notes) },
    ];
    const on = await bunkr({ albums: { x: { files } } });
    const downloads = await open(on);

    const [file] = downloads.add({ urls: [`${on.url}/f/esc`] });
    await until(() => downloads.find(file!.id).status === DownloadStatus.Completed);

    expect(await readdir(inDownloads())).toEqual(['escape.txt']);
    expect((await readdir(folder.path)).sort()).toEqual(['data', 'downloads']);
  });

  it('puts the files of an album in its place in the list, between what was added with it', async () => {
    const before = await host(notes, { fileName: 'before.bin' });
    const after = await host(notes, { fileName: 'after.bin' });
    const on = await bunkr();
    const downloads = await open(on);

    downloads.add({ urls: [before, `${on.url}/a/AbCd12`, after] });
    await until(() => allDone(downloads, 5));

    expect(downloads.snapshot().downloads.map(({ fileName }) => fileName)).toEqual([
      'before.bin',
      'Day 1.mp4',
      "Ada's notes.txt",
      'photo-IjKl.jpg',
      'after.bin',
    ]);
  });

  describe('its files as one group (#214)', () => {
    const groupsOf = (downloads: DownloadManager) => downloads.snapshot().groups;
    const groupOfEach = (downloads: DownloadManager) =>
      downloads.snapshot().downloads.map(({ group }) => group);
    async function twoFiles(): Promise<SimulatedFile[]> {
      return [
        { id: '1', slug: 'a', original: 'a.bin', link: await fileServer(notes) },
        { id: '2', slug: 'b', original: 'b.bin', link: await fileServer(photo) },
      ];
    }

    it('makes the files of an album of two one group, named as its folder', async () => {
      const on = await bunkr({ albums: { x: { title: 'Two', files: await twoFiles() } } });
      const downloads = await open(on);

      downloads.add({ urls: [`${on.url}/a/x`] });
      await until(() => allDone(downloads, 2));

      const [group] = groupsOf(downloads);
      expect(groupsOf(downloads)).toEqual([{ id: group?.id, name: 'Two' }]);
      expect(group?.id).toEqual(expect.any(String));
      expect(groupOfEach(downloads)).toEqual([group?.id, group?.id]);
    });

    it('gives its files the time the album was added, of one file too', async () => {
      const alone: SimulatedFile[] = [
        { id: '3', slug: 'c', original: 'c.bin', link: await fileServer(notes) },
      ];
      const on = await bunkr({
        albums: { x: { title: 'Two', files: await twoFiles() }, y: { title: 'One', files: alone } },
      });
      let later = 0;
      const downloads = await open(on, { now: () => Date.now() + later });

      const [two, one] = downloads.add({ urls: [`${on.url}/a/x`, `${on.url}/a/y`] });
      later = 60_000;
      await until(() => allDone(downloads, 3));

      expect(downloads.snapshot().downloads.map(({ createdAt }) => createdAt)).toEqual([
        two?.createdAt,
        two?.createdAt,
        one?.createdAt,
      ]);
    });

    it('makes no group of an album of one file, and still puts its file in the album folder', async () => {
      const files: SimulatedFile[] = [
        { id: '1', slug: 'a', original: 'a.bin', link: await fileServer(notes) },
      ];
      const on = await bunkr({ albums: { x: { title: 'Alone', files } } });
      const downloads = await open(on);

      downloads.add({ urls: [`${on.url}/a/x`] });
      await until(() => allDone(downloads, 1));

      expect(groupOfEach(downloads)).toEqual([null]);
      expect(groupsOf(downloads)).toEqual([]);
      expect(Buffer.compare(await readFile(inDownloads('Alone', 'a.bin')), notes)).toBe(0);
    });

    it('makes a group of each paste of one album, of one name', async () => {
      const on = await bunkr({ albums: { x: { title: 'Two', files: await twoFiles() } } });
      const downloads = await open(on);

      downloads.add({ urls: [`${on.url}/a/x`, `${on.url}/a/x`] });
      await until(() => allDone(downloads, 4));

      const groups = groupsOf(downloads);
      expect(groups.map(({ name }) => name)).toEqual(['Two', 'Two']);
      // The two albums are read side by side: either may be made first.
      const [first, , second] = groupOfEach(downloads);
      expect(first).not.toBe(second);
      expect(groupOfEach(downloads)).toEqual([first, first, second, second]);
      expect(new Set(groups.map(({ id }) => id))).toEqual(new Set([first, second]));
    });
  });

  it('writes a slug into the address of its page, and reads an album id out of its own', async () => {
    const files: SimulatedFile[] = [
      { id: '1', slug: 'Day 1#x?y', original: 'x.bin', link: await fileServer(notes) },
    ];
    const on = await bunkr({ albums: { 'My album': { files } } });
    const downloads = await open(on);

    downloads.add({ urls: [`${on.url}/a/My%20album`] });
    await until(() => allDone(downloads, 1));

    expect(await readdir(inDownloads('My album'))).toEqual(['x.bin']);
    expect(downloads.snapshot().downloads[0]?.url).toBe(`${on.url}/f/Day%201%23x%3Fy`);
  });

  it('reads a page or an answer up to its bound, and none past it', async () => {
    const KIB = 1024;
    const page = (bytes: number) => filePageOf({ id: '102', name: 'notes.txt' }).padEnd(bytes);
    const on = await bunkr({
      pages: { '/f/within': page(2 * MIB), '/f/past': page(2 * MIB + 1) },
    });
    const downloads = await open(on);
    const [within, past] = downloads.add({ urls: [`${on.url}/f/within`, `${on.url}/f/past`] });
    await until(() => downloads.find(within!.id).status === DownloadStatus.Completed);
    expect(await failureOf(downloads, past!.id)).toBe(AlbumFailure.Unrecognised);
    await manager?.close();
    manager = undefined;

    // The API's answer and the signing service's, each 64 KiB at most; the file on a server that
    // takes any signature, the spec's made-up one too.
    for (const [answered, bytes, completes] of [
      ['api', 64 * KIB, true],
      ['api', 64 * KIB + 1, false],
      ['sign', 64 * KIB, true],
      ['sign', 64 * KIB + 1, false],
    ] as const) {
      await site?.close();
      const link = new URL(await host(notes));
      const where = { mediafiles: link.origin, path: link.pathname };
      const padded = (answer: object, by: 'api' | 'sign') =>
        JSON.stringify(answer).padEnd(answered === by ? bytes : 0);
      const api = await bunkr({
        apiAnswer: padded(where, 'api'),
        signAnswer: padded({ ex: 1_795_766_400, token: 'a-token' }, 'sign'),
      });
      const again = await open(api);
      const [file] = again.add({ urls: [`${api.url}/f/notes-EfGh`] });
      if (completes) {
        await until(() => again.find(file!.id).status === DownloadStatus.Completed);
      } else {
        expect(await failureOf(again, file!.id), `${answered} ${String(bytes)}`).toBe(
          AlbumFailure.Unrecognised,
        );
      }
      await again.close();
    }
  });

  it('follows a redirect to a host of the list, and never one off it', async () => {
    const other = await startBunkrServer({
      albums: { AbCd12: { title: 'Moved', files: await holiday() } },
    });
    try {
      const on = await bunkr({
        redirects: {
          '/a/old': `${other.url}/a/AbCd12`,
          '/a/away': 'http://localhost:9/a/x',
          '/a/loop': '/a/loop',
          // A host of the list, by another scheme than the web's.
          '/a/ftp': `ftp://127.0.0.1/a/AbCd12`,
        },
      });
      const downloads = await open(on);

      downloads.add({ urls: [`${on.url}/a/old`] });
      await until(() => allDone(downloads, 3));
      expect(await readdir(inDownloads('Moved'))).toHaveLength(3);
      // The files' pages are on the host the album was read at.
      expect(downloads.snapshot().downloads[0]?.url).toBe(`${other.url}/f/Day-1-AbCd`);

      const [away] = downloads.add({ urls: [`${on.url}/a/away`] });
      expect(await failureOf(downloads, away!.id)).toBe(AlbumFailure.Unrecognised);
      // A host that sends Scia round in a circle: five redirects, then no more.
      const [loop] = downloads.add({ urls: [`${on.url}/a/loop`] });
      expect(await failureOf(downloads, loop!.id)).toBe(AlbumFailure.Unrecognised);
      expect(on.asked.filter(({ path }) => path === '/a/loop')).toHaveLength(6);
      const [ftp] = downloads.add({ urls: [`${on.url}/a/ftp`] });
      expect(await failureOf(downloads, ftp!.id)).toBe(AlbumFailure.Unrecognised);
    } finally {
      await other.close();
    }
  });

  it('says why an album gave no file, and reads it again at a retry', async () => {
    const status: Record<string, number> = {
      '/a/gone': 404,
      '/a/refused': 403,
      '/a/busy': 503,
      '/a/many': 429,
      '/a/unknown': 401,
      // A redirect that says nowhere to go: a status like any other.
      '/a/nowhere': 302,
    };
    const on = await bunkr({
      status,
      // A host that asks for longer than Scia waits is not waited for, and not asked again.
      troubles: {
        '/a/later': [{ status: 503, retryAfter: '3600' }],
        '/a/tomorrow': [{ status: 429, retryAfter: 'Wed, 01 Jan 2100 00:00:00 GMT' }],
      },
      albums: {
        AbCd12: { title: 'Holiday 2026', files: await holiday() },
        empty: { title: 'Nothing', files: [] },
        // Slugs the address parser makes into another path: `/f/..` is `/`, `/f/.` is `/f/`.
        dot: { title: 'Dot', files: [{ id: '1', slug: '.', original: 'a.bin', link: '' }] },
        dots: { title: 'Dots', files: [{ id: '2', slug: '..', original: 'b.bin', link: '' }] },
        none: { title: 'None', files: [{ id: '3', slug: '', original: 'c.bin', link: '' }] },
      },
      pages: {
        '/a/strange': '<html><body>A page of another shape</body></html>',
        // An album Scia would read, but for its size.
        '/a/huge': `${albumPageOf({ title: 'Huge', files: [{ id: '1', slug: 'a', link: '' }] })}${' '.repeat(17 * MIB)}`,
      },
    });
    const downloads = await open(on);

    const failures = await Promise.all(
      [
        'gone',
        'refused',
        'unknown',
        'nowhere',
        'busy',
        'many',
        'later',
        'tomorrow',
        'strange',
        'huge',
        'empty',
        'dot',
        'dots',
        'none',
      ].map(async (id) => {
        const [added] = downloads.add({ urls: [`${on.url}/a/${id}`] });
        return [id, await failureOf(downloads, added!.id)] as const;
      }),
    );

    expect(Object.fromEntries(failures)).toEqual({
      gone: AlbumFailure.Gone,
      refused: AlbumFailure.Refused,
      unknown: AlbumFailure.Refused,
      nowhere: DownloadFailure.HttpStatus,
      busy: PageFailure.SiteBusy,
      many: PageFailure.SiteBusy,
      later: PageFailure.SiteBusy,
      tomorrow: PageFailure.SiteBusy,
      strange: AlbumFailure.Unrecognised,
      huge: AlbumFailure.Unrecognised,
      empty: AlbumFailure.Empty,
      dot: AlbumFailure.Unrecognised,
      dots: AlbumFailure.Unrecognised,
      none: AlbumFailure.Unrecognised,
    });
    expect(existsSync(inDownloads())).toBe(false);
    const askedOf = (path: string) => on.asked.filter((each) => each.path === path).length;
    // What cannot heal is asked once; what can, four times in all; a wait longer than Scia's,
    // once.
    expect(['gone', 'refused', 'unknown'].map((id) => askedOf(`/a/${id}`))).toEqual([1, 1, 1]);
    expect(['busy', 'many'].map((id) => askedOf(`/a/${id}`))).toEqual([4, 4]);
    expect(['later', 'tomorrow'].map((id) => askedOf(`/a/${id}`))).toEqual([1, 1]);
    const nowhere = downloads.snapshot().downloads.find(({ url }) => url.endsWith('/a/nowhere'));
    expect(nowhere?.failureStatus).toBe(302);

    // The site mended, a retry reads the album again: there is no album of that id, the site says.
    const busy = downloads.snapshot().downloads.find(({ url }) => url.endsWith('/a/busy'));
    delete status['/a/busy'];
    const before = on.asked.length;
    downloads.resume(busy!.id);
    expect(await failureOf(downloads, busy!.id)).toBe(AlbumFailure.Gone);
    expect(on.asked.slice(before).map(({ path }) => path)).toEqual(['/a/busy']);
  });

  it('asks again, after a wait, what can heal: a busy page, a dropped connection, a 429 and its Retry-After', async () => {
    const on = await bunkr({
      troubles: {
        '/a/AbCd12': [{ status: 503 }, 'drop'],
        '/f/notes-EfGh': [{ status: 502 }],
        '/api/_001_v2': [{ status: 429, retryAfter: '1' }],
        '/sign': ['drop', { status: 500 }],
      },
    });
    const downloads = await open(on);

    downloads.add({ urls: [`${on.url}/a/AbCd12`] });
    await until(() => allDone(downloads, 3));

    expect(await readdir(inDownloads('Holiday 2026'))).toHaveLength(3);
    expect(on.asked.filter(({ path }) => path === '/a/AbCd12')).toHaveLength(3);
    expect(on.asked.filter(({ path }) => path === '/f/notes-EfGh')).toHaveLength(2);
    expect(on.asked.filter(({ path }) => path === '/sign')).toHaveLength(5);
    // The file the 429 was for was asked again no sooner than the host said, not after Scia's
    // own wait (a millisecond here).
    const api = on.asked.filter(({ path }) => path === '/api/_001_v2');
    expect(api).toHaveLength(4);
    const [refused] = api;
    const again = api.slice(1).find(({ body }) => body === refused?.body);
    expect((again?.atMs ?? 0) - (refused?.atMs ?? 0)).toBeGreaterThanOrEqual(950);
  });

  it('says of a file server that stopped serving ranges what it says of any, not that the link stopped working', async () => {
    const files: SimulatedFile[] = [
      {
        id: '1',
        slug: 'norange',
        original: 'norange.bin',
        link: await fileServer(notes, { ignoresRangesAfterProbe: true }),
      },
    ];
    const on = await bunkr({ albums: { x: { files } } });
    const downloads = await open(on);

    const [file] = downloads.add({ urls: [`${on.url}/f/norange`] });

    expect(await failureOf(downloads, file!.id)).toBe(DownloadFailure.HttpStatus);
    expect(downloads.find(file!.id).failureStatus).toBe(200);
  });

  // A site that asks for a wait of 30 s: the reader is waiting once it has asked for Scia's own
  // delay, the step just before the wait.
  async function waitingOn429(): Promise<{ on: BunkrServer; downloads: DownloadManager }> {
    const on = await bunkr({ troubles: { '/a/AbCd12': [{ status: 429, retryAfter: '30' }] } });
    let waiting = false;
    const downloads = await open(on, {
      bunkr: new Bunkr({
        userAgent: 'Scia/spec',
        site: on.url,
        retryDelayMs: () => {
          waiting = true;
          return 1;
        },
      }),
    });
    downloads.add({ urls: [`${on.url}/a/AbCd12`] });
    await until(() => waiting);
    return { on, downloads };
  }

  it("pauses an album while the reader waits out a site's Retry-After, at once and asking nothing more", async () => {
    const { on, downloads } = await waitingOn429();
    const [album] = downloads.snapshot().downloads;

    const startedAt = performance.now();
    await downloads.pause(album!.id);

    expect(performance.now() - startedAt).toBeLessThan(1000);
    expect(downloads.find(album!.id).status).toBe(DownloadStatus.Paused);
    expect(on.asked.filter(({ path }) => path === '/a/AbCd12')).toHaveLength(1);
  });

  it("closes the engine while the reader waits out a site's Retry-After, at once and asking nothing more", async () => {
    const { on, downloads } = await waitingOn429();

    const startedAt = performance.now();
    await downloads.close();
    manager = undefined;

    expect(performance.now() - startedAt).toBeLessThan(1000);
    expect(on.asked.filter(({ path }) => path === '/a/AbCd12')).toHaveLength(1);
  });

  it('says that a site that does not answer in time is busy', async () => {
    const on = await bunkr();
    on.hold();
    const downloads = await open(on, { timeoutMs: 100 });

    const [album] = downloads.add({ urls: [`${on.url}/a/AbCd12`] });

    expect(await failureOf(downloads, album!.id)).toBe(PageFailure.SiteBusy);
    // Asked again three times, each given the same time.
    expect(on.asked.filter(({ path }) => path === '/a/AbCd12')).toHaveLength(4);
  });

  it("says why a file of the album gave no file, and saves nothing in that file's place", async () => {
    // A file server in maintenance: the file's link lands on its video that says so.
    const video = new URL(await host(randomBytes(2000))).origin;
    const server = await startBunkrServer({
      albums: {},
      redirects: { '/cdn/maint': `${video}/maint.mp4` },
    });
    const page = await host(Buffer.from('<!doctype html><title>Not here</title>'), {
      contentType: 'text/html',
    });
    const files: SimulatedFile[] = [
      { id: '1', slug: 'gone', original: 'gone.bin', link: await fileServer(notes) },
      { id: '2', slug: 'refused', original: 'refused.bin', link: await fileServer(notes) },
      { id: '3', slug: 'noid', original: 'noid.bin', link: await fileServer(notes) },
      { id: '4', slug: 'maint', original: 'maint.bin', link: `${server.url}/cdn/maint` },
      { id: '5', slug: 'html', original: 'html.bin', link: page },
      // The link the API gives is refused at its first byte.
      {
        id: '8',
        slug: 'nolink',
        original: 'nolink.bin',
        link: await fileServer(notes, { status: 404 }),
      },
      // A busy file server is not a link that stopped working: the row says what a busy server is.
      {
        id: '9',
        slug: 'busy',
        original: 'busy.bin',
        link: await fileServer(notes, { status: 503 }),
      },
      // The API knows no file of this id: it names no file server, as Bunkr's did for an id of no
      // file on 27 November 2026.
      { id: '6', slug: 'unknown', original: 'unknown.bin', link: await fileServer(notes) },
    ];
    const on = await bunkr({
      albums: { x: { title: 'Broken', files } },
      status: { '/f/gone': 410, '/f/refused': 403 },
      pages: {
        '/f/noid': '<html><h1>noid.bin</h1></html>',
        '/f/unknown': '<html><h1>unknown.bin</h1><a data-file-id="999">Download</a></html>',
      },
    });
    const downloads = await open(on);

    try {
      downloads.add({ urls: [`${on.url}/a/x`] });
      await until(() => downloads.snapshot().downloads.length === files.length);
      const failed = await Promise.all(
        downloads
          .snapshot()
          .downloads.map(async ({ id, fileName }) => [fileName, await failureOf(downloads, id)]),
      );

      expect(Object.fromEntries(failed)).toEqual({
        'gone.bin': AlbumFailure.Gone,
        'refused.bin': AlbumFailure.Refused,
        'noid.bin': AlbumFailure.Unrecognised,
        'maint.bin': PageFailure.SiteBusy,
        'html.bin': AlbumFailure.LinkFailed,
        'nolink.bin': AlbumFailure.LinkFailed,
        'busy.bin': DownloadFailure.HttpStatus,
        'unknown.bin': AlbumFailure.Gone,
      });
      const statusOf = (name: string) =>
        downloads.snapshot().downloads.find(({ fileName }) => fileName === name)?.failureStatus;
      expect([statusOf('html.bin'), statusOf('nolink.bin'), statusOf('busy.bin')]).toEqual([
        null,
        404,
        503,
      ]);
      // Nothing written: not the maintenance video, not the page, not a part file.
      expect(existsSync(inDownloads())).toBe(false);
    } finally {
      await server.close();
    }
  });

  it('saves a file that is itself called as the video of a maintenance is, by its server or by its link (#794)', async () => {
    const link = await fileServer(notes, { fileName: 'maint.mp4' });
    const files: SimulatedFile[] = [
      { id: '1', slug: 'a', original: 'a.mp4', link },
      { id: '2', slug: 'b', original: 'b.mp4', link: link.replace('sample.bin', 'maint.mp4') },
    ];
    const on = await bunkr({ albums: { x: { title: 'Two', files } } });
    const downloads = await open(on);

    downloads.add({ urls: [`${on.url}/a/x`] });
    await until(() => allDone(downloads, 2));

    expect(await readFile(inDownloads('Two', 'a.mp4'))).toEqual(notes);
    expect(await readFile(inDownloads('Two', 'b.mp4'))).toEqual(notes);
  });

  it('keeps the bytes of a film whose file server goes into maintenance on the way (#628)', async () => {
    const video = new URL(await host(randomBytes(2000))).origin;
    const films = await startRangeServer({
      body: film,
      ...HELD,
      drops: 1,
      dropAfterBytes: MIB / 2,
    });
    hosts.push(films);
    const redirects = { '/cdn/film': `${new URL(films.url).origin}/film.mp4` };
    const server = await startBunkrServer({ albums: {}, redirects });
    const link = `${server.url}/cdn/film`;
    const files: SimulatedFile[] = [{ id: '1', slug: 'film', original: 'film.mp4', link }];
    const on = await bunkr({ albums: { x: { title: 'One', files } } });
    const downloads = await open(on);

    try {
      downloads.add({ urls: [`${on.url}/f/film`] });
      const { id } = downloads.snapshot().downloads[0]!;
      await until(() => downloads.find(id).downloadedBytes > 0);
      redirects['/cdn/film'] = `${video}/maint.mp4`;
      films.release();

      expect(await failureOf(downloads, id)).toBe(PageFailure.SiteBusy);
      expect(downloads.find(id).downloadedBytes).toBeGreaterThan(0);
      expect(existsSync(inDownloads('film.mp4'))).toBe(false);
    } finally {
      await server.close();
    }
  });

  it("says what the API's and the signing service's refusals mean", async () => {
    for (const path of ['/api/_001_v2', '/sign']) {
      for (const [status, failure] of [
        [403, AlbumFailure.Refused],
        [503, PageFailure.SiteBusy],
        [429, PageFailure.SiteBusy],
        // The API's 400 says that it was sent no id, not that the file is gone.
        [400, DownloadFailure.HttpStatus],
        [418, DownloadFailure.HttpStatus],
        // A success that is not the answer: no body to read as one.
        [204, DownloadFailure.HttpStatus],
      ] as const) {
        await site?.close();
        const on = await bunkr({ status: { [path]: status } });
        const downloads = await open(on);

        const [file] = downloads.add({ urls: [`${on.url}/f/notes-EfGh`] });

        expect(await failureOf(downloads, file!.id), `${path} ${String(status)}`).toBe(failure);
        if (failure === DownloadFailure.HttpStatus) {
          expect(downloads.find(file!.id).failureStatus).toBe(status);
        }
        await manager?.close();
        manager = undefined;
      }
    }
  });

  it("says what Scia cannot read of the API's and the signing service's answers, and follows none of their redirects", async () => {
    for (const options of [
      { apiAnswer: JSON.stringify({ mediafiles: 'file:///C:', path: '/x' }) },
      // A path the download page could not decode to have it signed.
      { apiAnswer: JSON.stringify({ mediafiles: 'http://127.0.0.1:9', path: '/a%zz.bin' }) },
      // The answer of the API the download page asked until November 2026: a link no longer read.
      { apiAnswer: JSON.stringify({ encrypted: false, url: 'http://127.0.0.1:9/a.mp4' }) },
      { apiAnswer: 'not JSON' },
      { redirects: { '/api/_001_v2': '/api/elsewhere' } },
      { signAnswer: JSON.stringify({ ex: 1_795_766_400 }) },
      { signAnswer: 'not JSON' },
      { redirects: { '/sign': '/api/elsewhere' } },
    ]) {
      await site?.close();
      const on = await bunkr(options);
      const downloads = await open(on);

      const [file] = downloads.add({ urls: [`${on.url}/f/notes-EfGh`] });

      expect(await failureOf(downloads, file!.id), JSON.stringify(options)).toBe(
        AlbumFailure.Unrecognised,
      );
      expect(on.asked.map(({ path }) => path)).not.toContain('/api/elsewhere');
      await manager?.close();
      manager = undefined;
    }
  });

  it('never asks a connected service about an album or its files', async () => {
    const asked: string[] = [];
    const resolver: LinkResolver = {
      serviceFor: (url) => {
        asked.push(url);
        return Promise.resolve(IntegrationId.AllDebrid);
      },
      unlock: () => Promise.reject(new Error('Not a link of the service.')),
      hasService: () => true,
      nameOf: () => Promise.resolve(undefined),
      open: () => Promise.reject(new Error('Not a link of the service.')),
    };
    const on = await bunkr();
    const downloads = await open(on, { resolver });

    downloads.add({ urls: [`${on.url}/a/AbCd12`, `${on.url}/f/photo-IjKl`] });
    await until(() => allDone(downloads, 4));

    expect(asked).toEqual([]);
  });
});
