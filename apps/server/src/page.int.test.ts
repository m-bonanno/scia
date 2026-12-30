import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DownloadFailure, DownloadStatus, DownloadWork, PageFailure, WaitCause } from '@scia/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DownloadManager, type ManagerDeps } from './download-manager.ts';
import { HttpSource } from './http-source.ts';
import { PageError, type PageFormat } from './media-choice.ts';
import type { PageMedia, PagePost, PageReader } from './page-reader.ts';
import { JsonStateStore } from './state-store.ts';
import { EVERY_STEP } from './testing/growth.ts';
import {
  type RangeServer,
  type RangeServerOptions,
  startRangeServer,
} from './testing/range-server.ts';
import { lasting } from './testing/lasting.ts';
import { type FolderServer, startFolderServer } from './testing/folder-server.ts';
import { recordingLogger, scratchFolder, silentLogger, until } from './testing/scratch.ts';
import { YtDlp } from './yt-dlp.ts';

const MIB = 1024 * 1024;
const FAKE_YT_DLP = join(import.meta.dirname, 'testing', 'fake-yt-dlp.mjs');
const page = Buffer.from('<!doctype html><title>A video</title><video src="/x"></video>');
const video = randomBytes(3 * MIB + 11);
// A body its host sends half a MiB of on each connection, then holds until the spec lets it go: one
// that sent 64 KiB every 5 ms ended before a loaded spec paused it (#311).
const HELD = { holdAfterBytes: 512 * 1024 } as const;

// A reader of sites that answers as it is told, and counts what it was asked.
function aReader(answer: (url: string) => Promise<PageMedia | PagePost | undefined>) {
  const asked: string[] = [];
  const reader: PageReader = {
    read: (url) => {
      asked.push(url);
      return answer(url);
    },
    readTitle: () => Promise.resolve(undefined),
  };
  return { reader, asked };
}

const formatAt = (url: string, overrides: Partial<PageFormat> = {}): PageFormat => ({
  url,
  protocol: 'http',
  ext: 'mp4',
  vcodec: 'avc1',
  acodec: 'mp4a',
  height: 1080,
  hasDrm: false,
  headers: { 'User-Agent': 'SiteAgent/1', Referer: 'https://site.example/watch' },
  bitrate: null,
  languagePreference: null,
  requestBytes: null,
  ...overrides,
});

// Each range a host was asked, as [start, end).
function rangesOf(server: RangeServer): [number, number][] {
  return server.ranges.flatMap((header) => {
    const match = /^bytes=(\d+)-(\d+)$/.exec(header ?? '');
    return match === null ? [] : [[Number(match[1]), Number(match[2]) + 1] as [number, number]];
  });
}

// How many bytes of the file the ranges cover, once each.
function covered(ranges: readonly (readonly [number, number])[]): number {
  let total = 0;
  let reached = 0;
  for (const [start, end] of [...ranges].sort((a, b) => a[0] - b[0])) {
    total += Math.max(0, end - Math.max(start, reached));
    reached = Math.max(reached, end);
  }
  return total;
}

describe('DownloadManager and a link that is a page', () => {
  const source = new HttpSource('scia-test');
  let folder: Awaited<ReturnType<typeof scratchFolder>>;
  let servers: RangeServer[];
  let manager: DownloadManager | undefined;

  beforeEach(async () => {
    folder = await scratchFolder();
    servers = [];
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
  async function open(overrides: Partial<ManagerDeps> = {}) {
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

  it('says that the page is being read, until it is (#817)', async () => {
    const site = await host({ body: page, contentType: 'text/html' });
    const file = await host({ body: randomBytes(1000), chunkBytes: 100, holdAfterBytes: 100 });
    const answer = Promise.withResolvers<PageMedia>();
    const { reader, asked } = aReader(() => answer.promise);
    const downloads = await open({ pageReader: reader });
    const [added] = downloads.add({ urls: [site.url] });
    await until(() => asked.length === 1);
    expect(downloads.find(added!.id).work).toBe(DownloadWork.ReadingPage);

    answer.resolve({ title: 'Read', formats: [formatAt(file.url)] });
    await until(() => file.ranges.length > 1);
    expect(downloads.find(added!.id).work).toBeNull();

    file.release();
    await until(() => statusOf(downloads, added!.id) === DownloadStatus.Completed);
    expect(downloads.find(added!.id).work).toBeNull();
  });

  it('downloads the video a page plays, under what the site calls it, with the headers the site asks for', async () => {
    const site = await host({ body: page, contentType: 'text/html; charset=utf-8' });
    const files = await host({ body: video, fileName: 'videoplayback.mp4' });
    const { reader, asked } = aReader(async () => ({
      title: 'A video: the trip',
      formats: [formatAt(files.url, { height: 360 }), formatAt(files.url)],
    }));
    const downloads = await open({ pageReader: reader });

    const [added] = downloads.add({ urls: [site.url] });
    await until(() => statusOf(downloads, added!.id) === DownloadStatus.Completed);

    expect(asked).toEqual([site.url]);
    expect(await readdir(join(folder.path, 'downloads'))).toEqual(['A video_ the trip.mp4']);
    expect(Buffer.compare(await readFile(inDownloads('A video_ the trip.mp4')), video)).toBe(0);
    expect(downloads.find(added!.id).media).toEqual({ ext: 'mp4', height: 1080 });
    expect(files.asked.every((request) => request.userAgent === 'SiteAgent/1')).toBe(true);
    expect(files.asked.every((request) => request.referer === 'https://site.example/watch')).toBe(
      true,
    );
  });

  it('downloads the picture of a post into a file named after the post, never its server’s file (#451)', async () => {
    const site = await host({ body: page, contentType: 'text/html; charset=utf-8' });
    const photo = randomBytes(MIB + 7);
    const files = await host({ body: photo, contentType: 'image/jpeg', fileName: 'photo_n.jpg' });
    const { reader } = aReader(async () => ({
      title: 'Sunset over the bay',
      formats: [
        formatAt(files.url, {
          ext: 'jpg',
          vcodec: undefined,
          acodec: undefined,
          height: null,
          headers: { Referer: 'https://www.instagram.com/' },
        }),
      ],
    }));
    const downloads = await open({ pageReader: reader });

    const [added] = downloads.add({ urls: [site.url] });
    await until(() => statusOf(downloads, added!.id) === DownloadStatus.Completed);

    expect(await readdir(join(folder.path, 'downloads'))).toEqual(['Sunset over the bay.jpg']);
    expect(Buffer.compare(await readFile(inDownloads('Sunset over the bay.jpg')), photo)).toBe(0);
    expect(downloads.find(added!.id).media).toEqual({ ext: 'jpg', height: null });
    expect(files.asked.every((request) => request.referer === 'https://www.instagram.com/')).toBe(
      true,
    );
  });

  describe('a post of several items (#208)', () => {
    const picture = randomBytes(MIB + 3);
    const clip = randomBytes(2 * MIB + 5);
    const asImage = (url: string) =>
      formatAt(url, { ext: 'jpg', vcodec: undefined, acodec: undefined, height: null });

    it('downloads each item into a folder named after the post, in one group, each named by its place', async () => {
      const site = await host({ body: page, contentType: 'text/html' });
      const photos = await host({ body: picture, contentType: 'image/jpeg' });
      const videos = await host({ body: clip });
      const { reader, asked } = aReader(async () => ({
        title: 'Golden hour',
        items: [
          { id: 'one', place: 1, media: { title: undefined, formats: [asImage(photos.url)] } },
          { id: 'two', place: 2, media: { title: undefined, formats: [formatAt(videos.url)] } },
        ],
      }));
      const downloads = await open({ pageReader: reader });

      const [post] = downloads.add({ urls: [site.url] });
      downloads.limitSpeed(post!.id, 50 * 1024 * 1024);
      await until(
        () =>
          downloads.snapshot().downloads.length === 2 &&
          downloads.snapshot().downloads.every((row) => row.status === DownloadStatus.Completed),
      );

      const folder = inDownloads('Golden hour');
      expect((await readdir(folder)).sort()).toEqual(['01 Golden hour.jpg', '02 Golden hour.mp4']);
      expect(Buffer.compare(await readFile(join(folder, '01 Golden hour.jpg')), picture)).toBe(0);
      expect(Buffer.compare(await readFile(join(folder, '02 Golden hour.mp4')), clip)).toBe(0);
      const { downloads: rows, groups } = downloads.snapshot();
      expect(groups).toEqual([{ id: rows[0]!.group, name: 'Golden hour' }]);
      expect(rows.map((row) => row.group)).toEqual([rows[0]!.group, rows[0]!.group]);
      expect(rows.map((row) => row.media)).toEqual([
        { ext: 'jpg', height: null },
        { ext: 'mp4', height: 1080 },
      ]);
      // The limit its link was given (#42).
      expect(rows.map((row) => row.speedLimitBytesPerSecond)).toEqual([
        50 * 1024 * 1024,
        50 * 1024 * 1024,
      ]);
      // Read once: each item keeps what that read chose.
      expect(asked).toEqual([site.url]);
    });

    it('says in the log how many items a post gave, and never which', async () => {
      const site = await host({ body: page, contentType: 'text/html' });
      const photos = await host({ body: picture, contentType: 'image/jpeg' });
      const { reader } = aReader(async () => twoPictures(photos.url));
      const said: [string, object | undefined][] = [];
      const downloads = await open({
        pageReader: reader,
        logger: { ...silentLogger, info: (event, details) => said.push([event, details]) },
      });

      downloads.add({ urls: [site.url] });
      await until(() => downloads.snapshot().downloads.length === 2);

      expect(said.filter(([event]) => event === 'post_read')).toEqual([
        ['post_read', { items: 2 }],
      ]);
    });

    it('names "video" the folder of a post whose title is spaces alone', async () => {
      const site = await host({ body: page, contentType: 'text/html' });
      const photos = await host({ body: picture, contentType: 'image/jpeg' });
      const { reader } = aReader(async () => ({ ...twoPictures(photos.url), title: '   ' }));
      const downloads = await open({ pageReader: reader });

      downloads.add({ urls: [site.url] });
      await until(() => downloads.snapshot().downloads.length === 2);

      expect(downloads.snapshot().groups.map((group) => group.name)).toEqual(['video']);
    });

    it('gives each of two items that share an id its own file when they are read again', async () => {
      const site = await host({ body: page, contentType: 'text/html' });
      const photos = await host({ body: picture, contentType: 'image/jpeg' });
      const others = await host({ body: clip, contentType: 'image/jpeg' });
      let given = false;
      const { reader } = aReader(async () => ({
        title: 'Golden hour',
        items: [photos.url, others.url].map((url, at) =>
          given
            ? {
                id: 'same',
                place: at + 1,
                media: { title: undefined, formats: [asImage(url)] },
              }
            : { id: 'same', place: at + 1, failure: PageFailure.VideoUnavailable },
        ),
      }));
      const downloads = await open({ pageReader: reader });
      downloads.add({ urls: [site.url] });
      const rows = () => downloads.snapshot().downloads;
      await until(
        () => rows().length === 2 && rows().every((row) => row.status === DownloadStatus.Failed),
      );

      given = true;
      for (const row of rows()) downloads.resume(row.id);
      await until(() => rows().every((row) => row.status === DownloadStatus.Completed));

      const file = (name: string) => readFile(join(inDownloads('Golden hour'), name));
      expect(Buffer.compare(await file('01 Golden hour.jpg'), picture)).toBe(0);
      expect(Buffer.compare(await file('02 Golden hour.jpg'), clip)).toBe(0);
    });

    it('goes on with every item of a post resumed by hand while everything is paused (#648)', async () => {
      const site = await host({ body: page, contentType: 'text/html' });
      const photos = await host({ body: picture, contentType: 'image/jpeg' });
      const { reader } = aReader(async () => ({
        title: 'Golden hour',
        items: [1, 2].map((place) => ({
          id: String(place),
          place,
          media: { title: undefined, formats: [asImage(photos.url)] },
        })),
      }));
      const downloads = await open({ pageReader: reader });
      await downloads.pauseAll();
      const [post] = downloads.add({ urls: [site.url] });
      expect(post!.status).toBe(DownloadStatus.Paused);

      downloads.resume(post!.id);

      await until(
        () =>
          downloads.snapshot().downloads.length === 2 &&
          downloads.snapshot().downloads.every((row) => row.status === DownloadStatus.Completed),
      );
      expect(downloads.snapshot().paused).toBe(true);
    });

    it('fails an item that cannot be taken alone, and reads the post again for it, keeping its item and its name', async () => {
      const site = await host({ body: page, contentType: 'text/html' });
      const photos = await host({ body: picture, contentType: 'image/jpeg' });
      const videos = await host({ body: clip });
      let protectedVideo = true;
      const { reader, asked } = aReader(async () => ({
        title: 'Golden hour',
        items: [
          { id: 'one', place: 1, media: { title: undefined, formats: [asImage(photos.url)] } },
          protectedVideo
            ? { id: 'two', place: 2, failure: PageFailure.Drm }
            : { id: 'two', place: 2, media: { title: undefined, formats: [formatAt(videos.url)] } },
        ],
      }));
      const downloads = await open({ pageReader: reader });

      downloads.add({ urls: [site.url] });
      await until(() => downloads.snapshot().downloads[0]?.status === DownloadStatus.Completed);
      const [, second] = downloads.snapshot().downloads;
      expect(second).toMatchObject({ status: DownloadStatus.Failed, failure: PageFailure.Drm });

      protectedVideo = false;
      downloads.resume(second!.id);
      await until(() => statusOf(downloads, second!.id) === DownloadStatus.Completed);

      expect(asked).toEqual([site.url, site.url]);
      const folder = inDownloads('Golden hour');
      expect(Buffer.compare(await readFile(join(folder, '02 Golden hour.mp4')), clip)).toBe(0);
    });

    it('makes a post of one item a row of its own, in the post’s folder, the first free name beside a file of it; and names a post with no title', async () => {
      const site = await host({ body: page, contentType: 'text/html' });
      const photos = await host({ body: picture, contentType: 'image/jpeg' });
      let title: string | undefined = 'Golden hour. Day 3';
      const { reader } = aReader(async () => ({
        title,
        items: [
          { id: 'one', place: 1, media: { title: undefined, formats: [asImage(photos.url)] } },
        ],
      }));
      await mkdir(inDownloads(''), { recursive: true });
      await writeFile(inDownloads('Golden hour. Day 3'), 'a file of that name');
      const downloads = await open({ pageReader: reader });

      const [first] = downloads.add({ urls: [site.url] });
      await until(() => downloads.snapshot().downloads[0]?.status === DownloadStatus.Completed);
      expect(downloads.snapshot().downloads[0]?.group).toBeNull();
      expect(downloads.snapshot().groups).toEqual([]);
      expect(await readdir(inDownloads('Golden hour. Day 3 (1)'))).toEqual([
        '01 Golden hour. Day 3.jpg',
      ]);
      await downloads.remove(downloads.snapshot().downloads[0]!.id);
      expect(first).toBeDefined();

      title = undefined;
      downloads.add({ urls: [`${site.url}?again`] });
      await until(() => downloads.snapshot().downloads[0]?.status === DownloadStatus.Completed);
      expect(await readdir(inDownloads('video'))).toEqual(['01 video.jpg']);
    });

    it('names the folder of a post beside a file on its way of that name (#794)', async () => {
      const site = await host({ body: page, contentType: 'text/html' });
      const photos = await host({ body: picture, contentType: 'image/jpeg' });
      const going = await host({ body: video, ...HELD });
      const { reader } = aReader(async () => ({
        title: 'Trip',
        items: [
          { id: 'one', place: 1, media: { title: undefined, formats: [asImage(photos.url)] } },
        ],
      }));
      const downloads = await open({ pageReader: reader });
      const [file] = downloads.add({ urls: [going.url.replace('sample.bin', 'Trip')] });
      await until(() => downloads.find(file!.id).downloadedBytes > 0);

      downloads.add({ urls: [site.url] });
      await until(() => existsSync(join(inDownloads('Trip (1)'), '01 Trip.jpg')));
      going.release();
      await until(() => statusOf(downloads, file!.id) === DownloadStatus.Completed);

      expect(await readdir(inDownloads('Trip (1)'))).toEqual(['01 Trip.jpg']);
      expect(await readFile(inDownloads('Trip'))).toEqual(video);
    });

    it('fails an item still refused when it is read again with its own code', async () => {
      const site = await host({ body: page, contentType: 'text/html' });
      const photos = await host({ body: picture, contentType: 'image/jpeg' });
      const { reader, asked } = aReader(async () => ({
        title: 'Golden hour',
        items: [
          { id: 'one', place: 1, media: { title: undefined, formats: [asImage(photos.url)] } },
          { id: 'two', place: 2, failure: PageFailure.Drm },
        ],
      }));
      const downloads = await open({ pageReader: reader });

      downloads.add({ urls: [site.url] });
      await until(() => downloads.snapshot().downloads[1]?.status === DownloadStatus.Failed);
      const second = downloads.snapshot().downloads[1]!;
      downloads.resume(second.id);
      await until(
        () => asked.length === 2 && statusOf(downloads, second.id) === DownloadStatus.Failed,
      );

      expect(downloads.find(second.id).failure).toBe(PageFailure.Drm);
    });

    it('finds an item that moved in its post, which lost the one before it', async () => {
      const site = await host({ body: page, contentType: 'text/html' });
      const photos = await host({ body: picture, contentType: 'image/jpeg' });
      let items: PagePost['items'] = [
        { id: 'one', place: 1, failure: PageFailure.Drm },
        { id: 'two', place: 2, failure: PageFailure.Drm },
      ];
      const { reader } = aReader(async () => ({ title: 'Golden hour', items }));
      const downloads = await open({ pageReader: reader });
      downloads.add({ urls: [site.url] });
      await until(() => downloads.snapshot().downloads[1]?.status === DownloadStatus.Failed);
      const second = downloads.snapshot().downloads[1]!;

      items = [
        { id: 'two', place: 1, media: { title: undefined, formats: [asImage(photos.url)] } },
      ];
      downloads.resume(second.id);

      await until(() => statusOf(downloads, second.id) === DownloadStatus.Completed);
    });

    it('fails an item no longer in the post alone', async () => {
      const site = await host({ body: page, contentType: 'text/html' });
      const photos = await host({ body: picture, contentType: 'image/jpeg' });
      let items: PagePost['items'] = [
        { id: 'one', place: 1, media: { title: undefined, formats: [asImage(photos.url)] } },
        { id: 'two', place: 2, failure: PageFailure.Drm },
      ];
      const { reader } = aReader(async () => ({ title: 'Golden hour', items }));
      const downloads = await open({ pageReader: reader });

      downloads.add({ urls: [site.url] });
      await until(() => downloads.snapshot().downloads[1]?.status === DownloadStatus.Failed);
      const second = downloads.snapshot().downloads[1]!;

      items = items.slice(0, 1);
      downloads.resume(second.id);
      await until(
        () =>
          statusOf(downloads, second.id) === DownloadStatus.Failed &&
          downloads.find(second.id).failure === PageFailure.VideoUnavailable,
      );
    });

    it('reads a busy post once for an item: each reads the whole of it (#837)', async () => {
      const site = await host({ body: page, contentType: 'text/html' });
      const photos = await host({ body: picture, contentType: 'image/jpeg' });
      const { reader, asked } = aReader(async () => {
        if (asked.length > 1) throw new PageError(PageFailure.SiteBusy, 'busy');
        return {
          title: 'Golden hour',
          items: [
            { id: 'one', place: 1, media: { title: undefined, formats: [asImage(photos.url)] } },
            { id: 'two', place: 2, failure: PageFailure.Drm },
          ],
        };
      });
      const downloads = await open({ pageReader: reader });
      downloads.add({ urls: [site.url] });
      await until(() => downloads.snapshot().downloads[1]?.status === DownloadStatus.Failed);
      const second = downloads.snapshot().downloads[1]!;

      downloads.resume(second.id);
      await until(() => downloads.find(second.id).failure === PageFailure.SiteBusy);

      expect(asked).toHaveLength(2);
    });

    // A reader that answers the post only once its read was stopped: yt-dlp keeps its answer while
    // its run's folder is removed, which a stop does not end.
    function answersAfterItsStop(post: PagePost) {
      let reading = false;
      const reader: PageReader = {
        read: (_url, signal) =>
          new Promise((resolve) => {
            reading = true;
            signal.addEventListener(
              'abort',
              () => {
                resolve(post);
              },
              { once: true },
            );
          }),
        readTitle: () => Promise.resolve(undefined),
      };
      return { reader, reading: () => reading };
    }
    const twoPictures = (url: string): PagePost => ({
      title: 'Golden hour',
      items: [
        { id: 'one', place: 1, media: { title: undefined, formats: [asImage(url)] } },
        { id: 'two', place: 2, media: { title: undefined, formats: [asImage(url)] } },
      ],
    });

    it('opens nothing of a post removed while it is read', async () => {
      const site = await host({ body: page, contentType: 'text/html' });
      const photos = await host({ body: picture, contentType: 'image/jpeg' });
      const { reader, reading } = answersAfterItsStop(twoPictures(photos.url));
      const downloads = await open({ pageReader: reader });

      const [added] = downloads.add({ urls: [site.url] });
      await until(reading);
      await downloads.remove(added!.id);

      expect(downloads.snapshot().downloads).toEqual([]);
      expect(photos.asked).toEqual([]);
    });

    it('opens nothing of a post paused while it is read, and keeps its row', async () => {
      const site = await host({ body: page, contentType: 'text/html' });
      const photos = await host({ body: picture, contentType: 'image/jpeg' });
      const { reader, reading } = answersAfterItsStop(twoPictures(photos.url));
      const downloads = await open({ pageReader: reader });

      const [added] = downloads.add({ urls: [site.url] });
      await until(reading);
      await downloads.pause(added!.id);

      expect(downloads.snapshot().downloads.map((row) => [row.id, row.status])).toEqual([
        [added!.id, DownloadStatus.Paused],
      ]);
      expect(photos.asked).toEqual([]);
    });

    it('keeps which item a download is across a restart', async () => {
      const stateFile = join(folder.path, 'data', 'state.json');
      const site = await host({ body: page, contentType: 'text/html' });
      const photos = await host({ body: picture, contentType: 'image/jpeg' });
      const { reader } = aReader(async () => ({
        title: 'Golden hour',
        items: [
          { id: 'one', place: 1, failure: PageFailure.Drm },
          { id: 'two', place: 2, media: { title: undefined, formats: [asImage(photos.url)] } },
        ],
      }));
      const first = await open({ pageReader: reader });
      first.add({ urls: [site.url] });
      await until(() => first.snapshot().downloads[1]?.status === DownloadStatus.Completed);
      await first.close();
      manager = undefined;

      const loaded = await new JsonStateStore(stateFile).load();

      expect(loaded?.downloads.map((record) => record.postItem)).toEqual([
        { id: 'one', place: 1 },
        { id: 'two', place: 2 },
      ]);
    });

    it('loads a state written before posts: no download is an item of one', async () => {
      const stateFile = join(folder.path, 'data', 'state.json');
      const downloads = await open();
      downloads.add({ urls: ['http://127.0.0.1:9/never.html'] });
      await downloads.pause(downloads.snapshot().downloads[0]!.id);
      await downloads.close();
      manager = undefined;
      const state = JSON.parse(await readFile(stateFile, 'utf8')) as {
        downloads: Record<string, unknown>[];
      };
      delete state.downloads[0]!.postItem;
      await writeFile(stateFile, JSON.stringify(state));

      const loaded = await new JsonStateStore(stateFile).load();

      expect(loaded?.downloads[0]?.postItem).toBeNull();
    });
  });

  // googlevideo holds a range longer than about 11 MiB to about twice the video's bitrate; yt-dlp
  // names the size it asks in (#421).
  it('asks the video in ranges no longer than the request size its reader names, and gets it whole (#421)', async () => {
    const site = await host({ body: page, contentType: 'text/html; charset=utf-8' });
    const files = await host({ body: video });
    const { reader } = aReader(async () => ({
      title: 'A video',
      formats: [formatAt(files.url, { requestBytes: MIB })],
    }));
    const downloads = await open({ pageReader: reader });

    const [added] = downloads.add({ urls: [site.url] });
    await until(() => statusOf(downloads, added!.id) === DownloadStatus.Completed);

    expect(Buffer.compare(await readFile(inDownloads('A video.mp4')), video)).toBe(0);
    const asked = rangesOf(files).filter(([start, end]) => !(start === 0 && end === 1));
    expect(asked.length).toBeGreaterThan(3);
    expect(asked.every(([start, end]) => end - start <= MIB)).toBe(true);
    expect(covered(asked)).toBe(video.length);
  });

  it('holds a video asked in ranges of a size to the speed limit, from a host that does not pause (#421)', async () => {
    const site = await host({ body: page, contentType: 'text/html; charset=utf-8' });
    const files = await host({ body: randomBytes(8 * MIB) });
    const { reader } = aReader(async () => ({
      title: 'Limited',
      formats: [formatAt(files.url, { requestBytes: MIB })],
    }));
    const downloads = await open({ pageReader: reader });
    const limit = 256 * 1024;
    downloads.updateSettings({ speedLimitBytesPerSecond: limit });

    const startedAt = performance.now();
    const [added] = downloads.add({ urls: [site.url] });
    await until(() => performance.now() - startedAt >= 2000);
    const read = downloads.find(added!.id).downloadedBytes;
    const given = (limit * (performance.now() - startedAt)) / 1000;

    // What the limit gives, to within a read.
    expect(read).toBeLessThanOrEqual(given + 64 * 1024);
    expect(read).toBeGreaterThan(0);
  });

  it('does not ask a file that is no page’s video in ranges of a size (#421)', async () => {
    const files = await host({ body: video, fileName: 'plain.bin' });
    const downloads = await open();
    downloads.updateSettings({ connectionsPerDownload: 1 });

    const [added] = downloads.add({ urls: [files.url] });
    await until(() => statusOf(downloads, added!.id) === DownloadStatus.Completed);

    const asked = rangesOf(files).filter(([start, end]) => !(start === 0 && end === 1));
    expect(asked).toEqual([[0, video.length]]);
  });

  it('fetches a page of a site the reader does not know as it stands, as before', async () => {
    const site = await host({ body: page, contentType: 'text/html' });
    const { reader, asked } = aReader(async () => undefined);
    const downloads = await open({ pageReader: reader });

    const [added] = downloads.add({ urls: [site.url] });
    await until(() => statusOf(downloads, added!.id) === DownloadStatus.Completed);

    expect(asked).toEqual([site.url]);
    expect(Buffer.compare(await readFile(inDownloads('sample.bin')), page)).toBe(0);
    expect(downloads.find(added!.id).media).toBeNull();
  });

  describe('with a host that shows a page to browsers (#867)', () => {
    const asBrowser = new HttpSource('Mozilla/5.0 (compatible; scia-test)');
    afterEach(() => {
      asBrowser.close();
    });

    it('asks it once more by the name of a program, and downloads the file it gives', async () => {
      const site = await host({ body: video, fileName: 'setup.zip', pageForBrowsers: true });
      const { reader, asked } = aReader(() => Promise.resolve(undefined));
      const downloads = await open({
        source: asBrowser,
        programName: 'scia-test',
        pageReader: reader,
      });
      const [added] = downloads.add({ urls: [site.url] });
      await until(() => statusOf(downloads, added!.id) === DownloadStatus.Completed);

      expect(asked).toEqual([site.url]);
      expect((await readFile(inDownloads('setup.zip'))).equals(video)).toBe(true);
    });

    it('goes on with that file after a pause, and fetches no byte twice', async () => {
      const site = await host({ ...HELD, body: video, fileName: 'a.zip', pageForBrowsers: true });
      const { reader, asked } = aReader(() => Promise.resolve(undefined));
      const downloads = await open({
        source: asBrowser,
        programName: 'scia-test',
        pageReader: reader,
      });
      // A host sends some past where a range is cut for another connection, which nobody reads.
      downloads.updateSettings({ connectionsPerDownload: 1 });
      const [added] = downloads.add({ urls: [site.url] });
      await until(() => downloads.find(added!.id).downloadedBytes > 0);
      await downloads.pause(added!.id);
      await until(() => statusOf(downloads, added!.id) === DownloadStatus.Paused);
      const kept = downloads.find(added!.id).downloadedBytes;
      expect(kept).toBeGreaterThan(0);
      site.release();
      downloads.resume(added!.id);
      await until(() => statusOf(downloads, added!.id) === DownloadStatus.Completed);

      expect(asked).toHaveLength(1);
      expect((await readFile(inDownloads('a.zip'))).equals(video)).toBe(true);
      expect(site.sentOn(site.asked[0]!.link!)).toBeLessThan(video.length + kept);
    });

    it('asks again a host that is busy for a moment, and never saves the page in its place', async () => {
      const site = await host({
        body: video,
        fileName: 'busy.zip',
        pageForBrowsers: true,
        busyForMs: 10,
      });
      const downloads = await open({
        source: asBrowser,
        programName: 'scia-test',
        retryDelayMs: () => 20,
      });
      const [added] = downloads.add({ urls: [site.url] });
      await until(() => statusOf(downloads, added!.id) === DownloadStatus.Completed);

      expect((await readFile(inDownloads('busy.zip'))).equals(video)).toBe(true);
    });

    it('fails, and keeps the bytes it has, when the host refuses the program later on', async () => {
      const site = await host({ ...HELD, body: video, fileName: 'b.zip', pageForBrowsers: true });
      const downloads = await open({ source: asBrowser, programName: 'scia-test' });
      const [added] = downloads.add({ urls: [site.url] });
      await until(() => downloads.find(added!.id).downloadedBytes > 0);
      await downloads.pause(added!.id);
      await until(() => statusOf(downloads, added!.id) === DownloadStatus.Paused);
      const kept = downloads.find(added!.id).downloadedBytes;
      site.expireLinks(403);
      downloads.resume(added!.id);
      await until(() => statusOf(downloads, added!.id) === DownloadStatus.Failed);

      expect(downloads.find(added!.id)).toMatchObject({
        failure: DownloadFailure.HttpStatus,
        downloadedBytes: kept,
      });
    });

    it('saves the page when it refuses a program', async () => {
      const site = await host({ body: video, pageForBrowsers: true, status: 403 });
      const downloads = await open({ source: asBrowser, programName: 'scia-test' });
      const [added] = downloads.add({ urls: [site.url] });
      await until(() => statusOf(downloads, added!.id) === DownloadStatus.Completed);

      expect(site.asked.filter(({ userAgent }) => userAgent === 'scia-test')).toHaveLength(1);
    });

    it('saves the page when it gives a page to a program too', async () => {
      const site = await host({ body: page, contentType: 'text/html' });
      const downloads = await open({ source: asBrowser, programName: 'scia-test' });
      const [added] = downloads.add({ urls: [site.url] });
      await until(() => statusOf(downloads, added!.id) === DownloadStatus.Completed);

      expect(site.asked.filter(({ userAgent }) => userAgent === 'scia-test')).toHaveLength(1);
      expect(downloads.find(added!.id).totalBytes).toBe(page.length);
    });
  });

  it('never asks the reader about a link that is a file', async () => {
    const files = await host({ body: video, contentType: 'video/mp4' });
    const { reader, asked } = aReader(async () => undefined);
    const downloads = await open({ pageReader: reader });

    const [added] = downloads.add({ urls: [files.url] });
    await until(() => statusOf(downloads, added!.id) === DownloadStatus.Completed);

    expect(asked).toEqual([]);
  });

  it('says why a video was not downloaded, and reads the page again when it is tried again', async () => {
    const site = await host({ body: page, contentType: 'text/html' });
    const files = await host({ body: video });
    let protectedVideo = true;
    const { reader, asked } = aReader(async () => {
      if (protectedVideo) throw new PageError(PageFailure.Drm, 'protected');
      return { title: 'Now open', formats: [formatAt(files.url)] };
    });
    const downloads = await open({ pageReader: reader });

    const [added] = downloads.add({ urls: [site.url] });
    await until(() => statusOf(downloads, added!.id) === DownloadStatus.Failed);
    expect(downloads.find(added!.id).failure).toBe(PageFailure.Drm);

    protectedVideo = false;
    downloads.resume(added!.id);
    await until(() => statusOf(downloads, added!.id) === DownloadStatus.Completed);
    expect(asked).toHaveLength(2);
    expect(Buffer.compare(await readFile(inDownloads('Now open.mp4')), video)).toBe(0);
  });

  it('reads the page of a busy site once more by itself, still reading for its row (#837)', async () => {
    const site = await host({ body: page, contentType: 'text/html' });
    const files = await host({ body: video });
    const waits: number[] = [];
    const { reader, asked } = aReader(async () => {
      if (asked.length === 1) throw new PageError(PageFailure.SiteBusy, 'busy');
      expect(downloads.find(added!.id).work).toBe(DownloadWork.ReadingPage);
      return { title: 'Busy once', formats: [formatAt(files.url)] };
    });
    const retryDelayMs = (attempt: number) => {
      waits.push(attempt);
      return 1;
    };
    const downloads = await open({ pageReader: reader, retryDelayMs });

    const [added] = downloads.add({ urls: [site.url] });
    await until(() => statusOf(downloads, added!.id) === DownloadStatus.Completed);

    expect(asked).toHaveLength(2);
    expect(waits).toEqual([1]);
    expect(Buffer.compare(await readFile(inDownloads('Busy once.mp4')), video)).toBe(0);
  });

  it('fails when the site is still busy, and asks no third time (#837)', async () => {
    const site = await host({ body: page, contentType: 'text/html' });
    const { reader, asked } = aReader(async () => {
      throw new PageError(PageFailure.SiteBusy, 'busy');
    });
    const downloads = await open({ pageReader: reader });

    const [added] = downloads.add({ urls: [site.url] });
    await until(() => statusOf(downloads, added!.id) === DownloadStatus.Failed);

    expect(downloads.find(added!.id).failure).toBe(PageFailure.SiteBusy);
    expect(asked).toHaveLength(2);
  });

  it('asks once a page whose site keeps anonymous readers out for a while: a session opens it, not a wait (#837)', async () => {
    const site = await host({ body: page, contentType: 'text/html' });
    const { reader, asked } = aReader(async () => {
      throw Object.assign(new PageError(PageFailure.SiteBusy, 'limit'), { mendable: true });
    });
    const downloads = await open({ pageReader: reader });

    const [added] = downloads.add({ urls: [site.url] });
    await until(() => statusOf(downloads, added!.id) === DownloadStatus.Failed);

    expect(asked).toHaveLength(1);
  });

  it('ends the wait before a second read at a pause, and asks nothing after (#837)', async () => {
    const site = await host({ body: page, contentType: 'text/html' });
    const { reader, asked } = aReader(async () => {
      throw new PageError(PageFailure.SiteBusy, 'busy');
    });
    const waiting = Promise.withResolvers<undefined>();
    const retryDelayMs = () => {
      waiting.resolve(undefined);
      return 60_000;
    };
    const downloads = await open({ pageReader: reader, retryDelayMs });
    const [added] = downloads.add({ urls: [site.url] });
    await waiting.promise;

    await downloads.pause(added!.id);

    expect(statusOf(downloads, added!.id)).toBe(DownloadStatus.Paused);
    expect(asked).toHaveLength(1);
  });

  it.each([403, 410])(
    'reads the page again by itself, once, when the address of its video is refused with a %i',
    async (status) => {
      const site = await host({ body: page, contentType: 'text/html' });
      const refusing = await host({ body: video, status });
      const files = await host({ body: video });
      const { reader, asked } = aReader(async () => ({
        title: 'Signed',
        formats: [formatAt(asked.length === 1 ? refusing.url : files.url)],
      }));
      const downloads = await open({ pageReader: reader });

      const [added] = downloads.add({ urls: [site.url] });
      await until(() => statusOf(downloads, added!.id) === DownloadStatus.Completed);

      expect(asked).toEqual([site.url, site.url]);
      expect(Buffer.compare(await readFile(inDownloads('Signed.mp4')), video)).toBe(0);
    },
  );

  it('fails when the new address is refused too, and reads the page anew when it is tried again', async () => {
    const site = await host({ body: page, contentType: 'text/html' });
    const refusing = await host({ body: video, status: 403 });
    const files = await host({ body: video });
    let address = refusing.url;
    const { reader, asked } = aReader(async () => ({
      title: 'Signed',
      formats: [formatAt(address)],
    }));
    const downloads = await open({ pageReader: reader });

    const [added] = downloads.add({ urls: [site.url] });
    await until(() => statusOf(downloads, added!.id) === DownloadStatus.Failed);
    expect(asked).toHaveLength(2);
    expect(downloads.find(added!.id)).toMatchObject({
      failure: DownloadFailure.HttpStatus,
      failureStatus: 403,
    });

    address = files.url;
    downloads.resume(added!.id);
    await until(() => statusOf(downloads, added!.id) === DownloadStatus.Completed);
    expect(asked).toHaveLength(3);
    expect(Buffer.compare(await readFile(inDownloads('Signed.mp4')), video)).toBe(0);
  });

  it('does not read the page again for a video its host fails in another way', async () => {
    const site = await host({ body: page, contentType: 'text/html' });
    const missing = await host({ body: video, status: 404 });
    const { reader, asked } = aReader(async () => ({
      title: 'Gone',
      formats: [formatAt(missing.url)],
    }));
    const downloads = await open({ pageReader: reader });

    const [added] = downloads.add({ urls: [site.url] });
    await until(() => statusOf(downloads, added!.id) === DownloadStatus.Failed);

    expect(asked).toHaveLength(1);
  });

  it('says a video offered only as DASH is not one it can fetch yet', async () => {
    const site = await host({ body: page, contentType: 'text/html' });
    const { reader } = aReader(async () => ({
      title: 'Stream',
      formats: [formatAt('https://cdn.example/manifest.mpd', { protocol: 'http_dash_segments' })],
    }));
    const downloads = await open({ pageReader: reader });

    const [added] = downloads.add({ urls: [site.url] });
    await until(() => statusOf(downloads, added!.id) === DownloadStatus.Failed);

    expect(downloads.find(added!.id).failure).toBe(PageFailure.FormatUnsupported);
  });

  it('says the title of a page whose video it cannot take, when the site gave one (#205)', async () => {
    const site = await host({ body: page, contentType: 'text/html' });
    const files = await host({ body: video });
    const { reader } = aReader(async () => ({ title, formats }));
    const dash = formatAt('https://cdn.example/a.mpd', { protocol: 'http_dash_segments' });
    let title: string | undefined = ' Two / three ';
    let formats = [dash];
    const downloads = await open({ pageReader: reader });
    const [added] = downloads.add({ urls: [site.url] });
    await until(() => statusOf(downloads, added!.id) === DownloadStatus.Failed);

    expect(downloads.find(added!.id).title).toBe('Two / three');
    // Read again, the page has a video Scia can take: its file's name says it all.
    formats = [formatAt(files.url)];
    downloads.resume(added!.id);
    await until(() => statusOf(downloads, added!.id) === DownloadStatus.Completed);
    expect(downloads.find(added!.id)).toMatchObject({ fileName: 'Two _ three.mp4', title: null });

    title = '  ';
    formats = [dash];
    const [nameless] = downloads.add({ urls: [`${site.url}?untitled`] });
    await until(() => statusOf(downloads, nameless!.id) === DownloadStatus.Failed);
    expect(downloads.find(nameless!.id).title).toBeNull();
  });

  it('says the title of a page its reader refused after reading it, and logs it nowhere (#652)', async () => {
    const site = await host({ body: page, contentType: 'text/html' });
    let title: string | undefined = ' A private\nlist ';
    const { reader } = aReader(async () => {
      throw Object.assign(new PageError(PageFailure.Playlist, 'The page is not one video.'), {
        title,
      });
    });
    const logger = recordingLogger();
    const downloads = await open({ pageReader: reader, logger });
    const [list] = downloads.add({ urls: [site.url] });
    await until(() => statusOf(downloads, list!.id) === DownloadStatus.Failed);

    expect(downloads.find(list!.id)).toMatchObject({
      title: 'A private list',
      failure: PageFailure.Playlist,
    });
    expect(JSON.stringify(logger.lines)).not.toContain('private');

    title = undefined;
    const [nameless] = downloads.add({ urls: [`${site.url}?untitled`] });
    await until(() => statusOf(downloads, nameless!.id) === DownloadStatus.Failed);
    expect(downloads.find(nameless!.id).title).toBeNull();
  });

  it('keeps the video it chose across a pause and a restart, and does not read the page again', async () => {
    const site = await host({ body: page, contentType: 'text/html' });
    const files = await host({ body: video, ...HELD });
    const { reader, asked } = aReader(async () => ({
      title: 'Kept',
      formats: [formatAt(files.url)],
    }));
    const downloads = await open({ pageReader: reader });
    const [added] = downloads.add({ urls: [site.url] });
    await until(() => downloads.find(added!.id).downloadedBytes > 0);
    await downloads.pause(added!.id);
    await downloads.close();
    files.release();

    const again = await open({ pageReader: reader });
    expect(again.find(added!.id).media).toEqual({ ext: 'mp4', height: 1080 });
    again.resume(added!.id);
    await until(() => statusOf(again, added!.id) === DownloadStatus.Completed);

    expect(asked).toEqual([site.url]);
    expect(Buffer.compare(await readFile(inDownloads('Kept.mp4')), video)).toBe(0);
  });

  it('goes on with a page it fetches as it stands after a pause, without asking the reader again', async () => {
    const bigPage = Buffer.concat([page, randomBytes(2 * MIB)]);
    const site = await host({ body: bigPage, contentType: 'text/html', ...HELD });
    const files = await host({ body: video });
    let known = false;
    const { reader, asked } = aReader(async () =>
      known ? { title: 'Late', formats: [formatAt(files.url)] } : undefined,
    );
    const downloads = await open({ pageReader: reader });
    const [added] = downloads.add({ urls: [site.url] });
    await until(() => downloads.find(added!.id).downloadedBytes > 0);
    await downloads.pause(added!.id);

    known = true;
    site.release();
    downloads.resume(added!.id);
    await until(() => statusOf(downloads, added!.id) === DownloadStatus.Completed);

    expect(asked).toEqual([site.url]);
    expect(downloads.find(added!.id).media).toBeNull();
    expect(Buffer.compare(await readFile(inDownloads('sample.bin')), bigPage)).toBe(0);
  });

  it('never reads a page a connected service sent it to: the service said what the link is', async () => {
    const site = await host({ body: page, contentType: 'text/html' });
    const { reader, asked } = aReader(async () => ({ title: 'No', formats: [] }));
    const downloads = await open({
      pageReader: reader,
      resolver: {
        serviceFor: async () => 'alldebrid',
        unlock: async () => ({ url: site.url, fileName: 'from-the-service.html' }),
        hasService: () => true,
        nameOf: () => Promise.resolve(undefined),
        open: () => Promise.reject(new Error('Nothing opens here.')),
      },
    });

    const [added] = downloads.add({ urls: ['https://host.example/file/1'] });
    await until(() => statusOf(downloads, added!.id) === DownloadStatus.Completed);

    expect(asked).toEqual([]);
    expect(Buffer.compare(await readFile(inDownloads('from-the-service.html')), page)).toBe(0);
  });

  it('says to the video’s host only what its site asked for, never the page the link was on', async () => {
    const site = await host({ body: page, contentType: 'text/html' });
    const files = await host({ body: video });
    const { reader } = aReader(async () => ({
      title: 'Plain',
      formats: [formatAt(files.url, { headers: {} })],
    }));
    const downloads = await open({ pageReader: reader });

    const [added] = downloads.add({ urls: [site.url], referrer: 'https://elsewhere.example/list' });
    await until(() => statusOf(downloads, added!.id) === DownloadStatus.Completed);

    expect(files.asked.map((request) => request.referer)).not.toContain(
      'https://elsewhere.example/list',
    );
    expect(files.asked.every((request) => request.referer === undefined)).toBe(true);
  });

  it('never says the video’s address in an answer or in the log, also when its host refuses it', async () => {
    const site = await host({ body: page, contentType: 'text/html' });
    const refusing = await host({ body: video, status: 403 });
    const secret = `${refusing.url}?token=video-secret-0000`;
    const lines: string[] = [];
    const record = (event: string, details?: object) => {
      lines.push(JSON.stringify({ event, ...details }));
    };
    const { reader } = aReader(async () => ({ title: 'Secret', formats: [formatAt(secret)] }));
    const downloads = await open({
      pageReader: reader,
      logger: { info: record, warn: record, error: record },
    });

    const [added] = downloads.add({ urls: [site.url] });
    await until(() => statusOf(downloads, added!.id) === DownloadStatus.Failed);

    expect(lines.length).toBeGreaterThan(0);
    expect(lines.join('\n')).not.toContain('video-secret-0000');
    expect(JSON.stringify(downloads.snapshot())).not.toContain('video-secret-0000');
  });

  it('waits for a page to read again after a restart with the line down, and never asks its reader (#725)', async () => {
    const site = await startRangeServer({ body: page, contentType: 'text/html' });
    const going = await startRangeServer({ body: video, ...HELD });
    const { reader, asked } = aReader(async () => ({
      title: 'Clip',
      formats: [formatAt(going.url)],
    }));
    let tries = 0;
    const first = await open({ pageReader: reader, waitMs: () => ((tries += 1), 1) });
    const [added] = first.add({ urls: [site.url] });
    await until(() => first.find(added!.id).downloadedBytes > 0);
    const read = asked.length;
    await Promise.all([site.close(), going.close()]);
    // The address is given up by then, and the page is to be read for another.
    await until(() => tries >= 4);
    await first.close();

    const again = await open({ pageReader: reader });
    await until(() => again.find(added!.id).waiting === WaitCause.Host);
    expect(asked).toHaveLength(read);
  });

  it('goes on with the container its name carries when the page is read again, or says it cannot', async () => {
    const site = await host({ body: page, contentType: 'text/html' });
    // The first address stops answering in the middle: the download has a name and bytes.
    const going = await startRangeServer({ body: video, ...HELD });
    const smaller = randomBytes(MIB + 5);
    const files = await host({ body: smaller });
    let offered: PageFormat[] = [formatAt(going.url)];
    const { reader } = aReader(async () => ({ title: 'Clip', formats: offered }));
    const downloads = await open({ pageReader: reader, waitMs: () => 1 });
    const [added] = downloads.add({ urls: [site.url] });
    await until(() => downloads.find(added!.id).downloadedBytes > 0);

    // Only another container now: the name says mp4, and nothing of a webm is fetched into it. The
    // address waited for in vain, the page is read for another (#724).
    offered = [formatAt(files.url, { ext: 'webm', height: 2160 })];
    await going.close();
    await until(() => statusOf(downloads, added!.id) === DownloadStatus.Failed);
    expect(downloads.find(added!.id).failure).toBe(PageFailure.FormatUnsupported);

    offered = [
      formatAt(files.url, { ext: 'webm', height: 2160 }),
      formatAt(files.url, { height: 480 }),
    ];
    downloads.resume(added!.id);
    await until(() => statusOf(downloads, added!.id) === DownloadStatus.Completed);
    expect(downloads.find(added!.id).fileName).toBe('Clip.mp4');
    expect(downloads.find(added!.id).media).toEqual({ ext: 'mp4', height: 480 });
    expect(Buffer.compare(await readFile(inDownloads('Clip.mp4')), smaller)).toBe(0);
  });

  it('names a video whose site gives it no title, or one of spaces, as a video', async () => {
    const site = await host({ body: page, contentType: 'text/html' });
    const files = await host({ body: video });
    const { reader } = aReader(async () => ({ title: '   ', formats: [formatAt(files.url)] }));
    const downloads = await open({ pageReader: reader });

    const [added] = downloads.add({ urls: [site.url] });
    await until(() => statusOf(downloads, added!.id) === DownloadStatus.Completed);

    expect(downloads.find(added!.id).fileName).toBe('video.mp4');
  });

  it('reads a stored video whole or not at all: one whose description is refused keeps no address either', async () => {
    const stateFile = join(folder.path, 'data', 'state.json');
    const downloads = await open();
    downloads.add({ urls: ['http://127.0.0.1:9/never.html'] });
    await downloads.pause(downloads.snapshot().downloads[0]!.id);
    await downloads.close();
    manager = undefined;
    const state = JSON.parse(await readFile(stateFile, 'utf8')) as {
      downloads: Record<string, unknown>[];
    };
    state.downloads[0]!.video = {
      media: { ext: 'mp4', height: -1 },
      source: { url: 'https://cdn.example/v.mp4', headers: {} },
    };
    await writeFile(stateFile, JSON.stringify(state));

    const loaded = await new JsonStateStore(stateFile).load();

    expect(loaded?.downloads[0]?.video).toBeNull();
  });

  it('reads the page again for a video whose stored description is refused, and never fetches the page into its file', async () => {
    const stateFile = join(folder.path, 'data', 'state.json');
    const site = await host({ body: page, contentType: 'text/html' });
    const files = await host({ body: video, ...HELD });
    const { reader, asked } = aReader(async () => ({
      title: 'Clip',
      formats: [formatAt(files.url)],
    }));
    const first = await open({ pageReader: reader });
    const [added] = first.add({ urls: [site.url] });
    await until(() => first.find(added!.id).downloadedBytes > 0);
    await first.pause(added!.id);
    await first.close();
    manager = undefined;
    // What a later version that no longer takes this container would read.
    const state = JSON.parse(await readFile(stateFile, 'utf8')) as {
      downloads: { video: { media: { ext: string } } }[];
    };
    state.downloads[0]!.video.media.ext = 'exe';
    await writeFile(stateFile, JSON.stringify(state));
    files.release();

    const again = await open({ pageReader: reader });
    again.resume(added!.id);
    await until(() => statusOf(again, added!.id) === DownloadStatus.Completed);

    expect(asked).toEqual([site.url, site.url]);
    expect(again.find(added!.id).media).toEqual({ ext: 'mp4', height: 1080 });
    expect(Buffer.compare(await readFile(inDownloads('Clip.mp4')), video)).toBe(0);
  });

  it('loads a state written before streams: no timeline, a source with no kind', async () => {
    const stateFile = join(folder.path, 'data', 'state.json');
    const downloads = await open();
    downloads.add({ urls: ['http://127.0.0.1:9/old.html'] });
    await downloads.pause(downloads.snapshot().downloads[0]!.id);
    await downloads.close();
    manager = undefined;
    const state = JSON.parse(await readFile(stateFile, 'utf8')) as {
      downloads: Record<string, unknown>[];
    };
    const record = state.downloads[0]!;
    delete record.timeline;
    record.video = {
      media: { ext: 'mp4', height: 720 },
      source: { url: 'https://cdn.example/v.mp4', headers: {} },
    };
    await writeFile(stateFile, JSON.stringify(state));

    const loaded = await new JsonStateStore(stateFile).load();

    expect(loaded?.downloads[0]?.timeline).toBeNull();
    expect(loaded?.downloads[0]?.video?.source?.kind).toBe('file');
    // Before pairs: no sound.
    expect(loaded?.downloads[0]?.video?.source?.sound).toBeNull();
  });

  it('reads a stored pair whole or not at all: a picture whose sound is missing is no video kept', async () => {
    const stateFile = join(folder.path, 'data', 'state.json');
    const downloads = await open();
    downloads.add({ urls: ['http://127.0.0.1:9/pair.html'] });
    await downloads.pause(downloads.snapshot().downloads[0]!.id);
    await downloads.close();
    manager = undefined;
    const state = JSON.parse(await readFile(stateFile, 'utf8')) as {
      downloads: Record<string, unknown>[];
    };
    const record = state.downloads[0]!;
    const picture = { url: 'https://cdn.example/picture.mp4', headers: {}, kind: 'pair' };
    record.fromPage = true;
    record.video = { media: { ext: 'mp4', height: 1080 }, source: picture };
    await writeFile(stateFile, JSON.stringify(state));
    expect((await new JsonStateStore(stateFile).load())?.downloads[0]?.video).toBeNull();
    expect((await new JsonStateStore(stateFile).load())?.downloads[0]?.fromPage).toBe(true);

    record.video = {
      media: { ext: 'mp4', height: 1080 },
      source: { ...picture, sound: { url: 'https://cdn.example/sound.m4a', headers: {} } },
    };
    await writeFile(stateFile, JSON.stringify(state));
    expect(
      (await new JsonStateStore(stateFile).load())?.downloads[0]?.video?.source?.sound,
    ).toEqual({
      url: 'https://cdn.example/sound.m4a',
      headers: {},
      cookies: [],
      requestBytes: null,
      streamQueries: null,
      formatId: null,
    });

    // A stream may have its sound apart (#877), and one whose sound cannot be read is not a stream
    // with no sound.
    for (const [sound, kept] of [
      [{ url: 'https://cdn.example/sound.m3u8', headers: {} }, true],
      [undefined, true],
      [{ url: 7 }, false],
    ] as const) {
      record.video = {
        media: { ext: 'mp4', height: 1080 },
        source: { ...picture, kind: 'hls', ...(sound && { sound }) },
      };
      await writeFile(stateFile, JSON.stringify(state));
      const read = (await new JsonStateStore(stateFile).load())?.downloads[0]?.video;
      expect(read !== null && read !== undefined).toBe(kept);
    }
  });

  describe('a video offered as an HLS stream', () => {
    const FIXTURES = join(import.meta.dirname, 'testing', 'hls');
    let streams: FolderServer | undefined;
    afterEach(async () => {
      await streams?.close();
      streams = undefined;
    });
    const fragments = (bytes: Buffer) => {
      const types: string[] = [];
      for (let at = 0; at + 8 <= bytes.length; at += bytes.readUInt32BE(at)) {
        types.push(bytes.subarray(at + 4, at + 8).toString('latin1'));
        if (bytes.readUInt32BE(at) < 8) break;
      }
      return types;
    };

    it('downloads the stream as one mp4, says how far it is by its pieces, and keeps none of them', async () => {
      const site = await host({ body: page, contentType: 'text/html' });
      streams = await startFolderServer({ root: FIXTURES });
      const { reader } = aReader(async () => ({
        title: 'A stream',
        formats: [
          formatAt(`${streams!.url}/ts/index.m3u8`, { protocol: 'm3u8_native', height: 720 }),
        ],
      }));
      const downloads = await open({ pageReader: reader });

      const [added] = downloads.add({ urls: [site.url] });
      await until(() => statusOf(downloads, added!.id) === DownloadStatus.Completed);

      const done = downloads.find(added!.id);
      expect(done.fileName).toBe('A stream.mp4');
      expect(done.media).toEqual({ ext: 'mp4', height: 720 });
      expect(done.timeline?.totalMs).toBe(3000);
      expect(
        done.timeline?.segments.every((piece) => piece.downloaded === piece.end - piece.start),
      ).toBe(true);
      const mp4 = await readFile(inDownloads('A stream.mp4'));
      // The file's size, not the pieces': MPEG-TS loses its packets' weight in the mp4.
      expect(done.totalBytes).toBe(mp4.length);
      expect(done.downloadedBytes).toBe(mp4.length);
      expect(fragments(mp4).slice(0, 2)).toEqual(['ftyp', 'moov']);
      expect(await readdir(join(folder.path, 'downloads'))).toEqual(['A stream.mp4']);
    });

    it('asks for its pieces with the signature the page gave, in no answer of the API, also after a restart (#872)', async () => {
      const site = await host({ body: page, contentType: 'text/html' });
      const query = 'Signature=signed-by-the-site';
      streams = await startFolderServer({ root: FIXTURES, signature: () => query, delayMs: 50 });
      const { reader, asked } = aReader(async () => ({
        title: 'A stream',
        formats: [
          formatAt(`${streams!.url}/ts/index.m3u8?${query}`, {
            protocol: 'm3u8_native',
            streamQueries: { pieces: query, key: query },
          }),
        ],
      }));
      const first = await open({ pageReader: reader });
      const [added] = first.add({ urls: [site.url] });
      await until(() => streams!.asked.some((path) => path.endsWith('.mpegts')));
      expect(JSON.stringify(first.find(added!.id))).not.toContain('signed-by-the-site');
      await first.close();
      manager = undefined;

      const again = await open({ pageReader: reader });
      await until(() => statusOf(again, added!.id) === DownloadStatus.Completed);

      expect(asked).toHaveLength(1);
    });

    it('says the site does not show a video in whose place it plays a notice, and keeps no file (#876)', async () => {
      const site = await host({ body: page, contentType: 'text/html' });
      streams = await startFolderServer({ root: FIXTURES });
      const { reader } = aReader(async () => ({
        title: 'A film',
        formats: [
          formatAt(`${streams!.url}/ts/index.m3u8`, { protocol: 'm3u8_native', videoSeconds: 895 }),
        ],
      }));
      const downloads = await open({ pageReader: reader });

      const [added] = downloads.add({ urls: [site.url] });
      await until(() => statusOf(downloads, added!.id) === DownloadStatus.Failed);

      expect(downloads.find(added!.id).failure).toBe(PageFailure.VideoUnavailable);
      expect(await readdir(join(folder.path, 'downloads'))).toEqual([]);
    });

    it('goes on with the pieces it has after a pause and a restart', async () => {
      const site = await host({ body: page, contentType: 'text/html' });
      streams = await startFolderServer({ root: FIXTURES, delayMs: 150 });
      const { reader, asked } = aReader(async () => ({
        title: 'Paused stream',
        formats: [formatAt(`${streams!.url}/fmp4/index.m3u8`, { protocol: 'm3u8_native' })],
      }));
      const first = await open({ pageReader: reader });
      const [added] = first.add({ urls: [site.url] });
      await until(() =>
        (first.find(added!.id).timeline?.segments ?? []).some((piece) => piece.downloaded > 0),
      );
      await first.pause(added!.id);
      await first.close();
      manager = undefined;
      const piecesBefore = streams.asked.filter((path) => path.endsWith('.m4s')).length;

      const again = await open({ pageReader: reader });
      expect(again.find(added!.id).timeline?.segments.some((piece) => piece.downloaded > 0)).toBe(
        true,
      );
      again.resume(added!.id);
      await until(() => statusOf(again, added!.id) === DownloadStatus.Completed);

      expect(asked).toEqual([site.url]);
      expect(
        streams.asked.filter((path) => path.endsWith('.m4s')).length - piecesBefore,
      ).toBeLessThan(3);
      const parts = await Promise.all(
        ['init.mp4', 'segment0.m4s', 'segment1.m4s', 'segment2.m4s'].map((name) =>
          readFile(join(FIXTURES, 'fmp4', name)),
        ),
      );
      expect(
        Buffer.compare(
          await readFile(inDownloads('Paused stream.mp4')),
          lasting(Buffer.concat(parts), 3),
        ),
      ).toBe(0);
      // Its init segment counted with its pieces.
      expect(again.find(added!.id).totalBytes).toBe(Buffer.concat(parts).length);
    });

    it('keeps in its state the bytes of whole pieces alone, never of the one on its way (#794)', async () => {
      const pieces = await Promise.all(
        ['segment0.mpegts', 'segment1.mpegts'].map((name) => readFile(join(FIXTURES, 'ts', name))),
      );
      const whole = await host({ body: pieces[0]! });
      const going = await host({ body: pieces[1]!, chunkBytes: 1000, holdAfterBytes: 1000 });
      const playlist = ['#EXTM3U', '#EXT-X-TARGETDURATION:1', '#EXT-X-PLAYLIST-TYPE:VOD']
        .concat([whole, going].flatMap(({ url }) => ['#EXTINF:1.0,', url]))
        .concat('#EXT-X-ENDLIST');
      const list = await host({
        body: Buffer.from(playlist.join('\n')),
        contentType: 'application/vnd.apple.mpegurl',
      });
      const site = await host({ body: page, contentType: 'text/html' });
      const { reader } = aReader(async () => ({
        title: 'Held',
        formats: [formatAt(list.url, { protocol: 'm3u8_native' })],
      }));
      const stateFile = join(folder.path, 'data', 'state.json');
      const kept: number[] = [];
      const store = new JsonStateStore(stateFile);
      const downloads = await open({
        pageReader: reader,
        checkpointMs: 5,
        store: {
          load: () => store.load(),
          save: (state) => {
            kept.push(state.downloads[0]?.downloadedBytes ?? 0);
            return store.save(state);
          },
        },
      });
      const [added] = downloads.add({ urls: [site.url] });
      await until(() => downloads.find(added!.id).downloadedBytes > pieces[0]!.length);

      const before = kept.length;
      await until(() => kept.length > before + 1);

      expect(kept.at(-1)).toBe(pieces[0]!.length);
    });

    it('shows what it kept while a resumed stream reads its playlist again', async () => {
      const site = await host({ body: page, contentType: 'text/html' });
      streams = await startFolderServer({ root: FIXTURES, delayMs: 150 });
      const { reader } = aReader(async () => ({
        title: 'Kept',
        formats: [formatAt(`${streams!.url}/fmp4/index.m3u8`, { protocol: 'm3u8_native' })],
      }));
      const first = await open({ pageReader: reader });
      const [added] = first.add({ urls: [site.url] });
      await until(() =>
        (first.find(added!.id).timeline?.segments ?? []).some((piece) => piece.downloaded > 0),
      );
      await first.pause(added!.id);
      await first.close();
      manager = undefined;

      const again = await open({ pageReader: reader });
      const askedBefore = streams.asked.filter((path) => path.endsWith('.m3u8')).length;
      again.resume(added!.id);
      // The task has asked for its playlist again, which the host holds for 150 ms.
      await until(
        () => streams!.asked.filter((path) => path.endsWith('.m3u8')).length > askedBefore,
      );

      // The playlist is still on its way: the row says what was kept, not nothing.
      expect(again.find(added!.id).status).toBe(DownloadStatus.Downloading);
      expect(again.find(added!.id).downloadedBytes).toBeGreaterThan(0);
      expect(again.find(added!.id).timeline?.segments.some((piece) => piece.downloaded > 0)).toBe(
        true,
      );
    });

    it('removes its own pieces when a stream comes back as a file on a retry', async () => {
      const site = await host({ body: page, contentType: 'text/html' });
      streams = await startFolderServer({ root: FIXTURES, delayMs: 150 });
      const files = await host({ body: video });
      let offered: PageFormat[] = [
        formatAt(`${streams.url}/fmp4/index.m3u8`, { protocol: 'm3u8_native' }),
      ];
      const { reader } = aReader(async () => ({ title: 'Became a file', formats: offered }));
      const downloads = await open({ pageReader: reader, waitMs: () => 50 });
      const [added] = downloads.add({ urls: [site.url] });
      await until(() =>
        (downloads.find(added!.id).timeline?.segments ?? []).some((piece) => piece.downloaded > 0),
      );
      offered = [formatAt(files.url)];
      await streams.close();
      await until(() => downloads.find(added!.id).waiting === WaitCause.Host);
      const pieces = join(folder.path, 'downloads', 'Became a file.mp4.scia.pieces');
      expect((await readdir(pieces)).some((name) => name.endsWith('.piece'))).toBe(true);

      await until(() => statusOf(downloads, added!.id) === DownloadStatus.Completed);

      expect(await readdir(join(folder.path, 'downloads'))).toEqual(['Became a file.mp4']);
      expect(downloads.find(added!.id).timeline).toBeNull();
      expect(Buffer.compare(await readFile(inDownloads('Became a file.mp4')), video)).toBe(0);
    });

    it("leaves another download's pieces alone when a file of the same name is added", async () => {
      const site = await host({ body: page, contentType: 'text/html' });
      streams = await startFolderServer({ root: FIXTURES, delayMs: 150 });
      const plain = await startRangeServer({ body: video });
      servers.push(plain);
      const { reader } = aReader(async (url) =>
        url === site.url
          ? {
              title: 'sample',
              formats: [formatAt(`${streams!.url}/fmp4/index.m3u8`, { protocol: 'm3u8_native' })],
            }
          : undefined,
      );
      const downloads = await open({ pageReader: reader });
      const [stream] = downloads.add({ urls: [site.url] });
      await until(() =>
        (downloads.find(stream!.id).timeline?.segments ?? []).some((piece) => piece.downloaded > 0),
      );
      await downloads.pause(stream!.id);
      const pieces = join(folder.path, 'downloads', 'sample.mp4.scia.pieces');
      const kept = await readdir(pieces);

      // A file whose name from its address is the stream's.
      const [file] = downloads.add({ urls: [plain.url.replace('sample.bin', 'sample.mp4')] });
      await until(() => statusOf(downloads, file!.id) === DownloadStatus.Completed);

      expect(await readdir(pieces)).toEqual(kept);
    });

    it.each([
      ['a quality the page no longer offers', { height: 1080, formatId: '720p' }],
      ['another version of as many lines (#899)', { height: 720, formatId: '720p60' }],
    ])('throws away what it had of %s when it reads it again', async (_what, after) => {
      const site = await host({ body: page, contentType: 'text/html' });
      // Its playlist and one piece answered: the others wait until it is closed.
      streams = await startFolderServer({ root: FIXTURES, holdAfter: 2 });
      let offered = { height: 720, formatId: '720p' };
      const { reader } = aReader(async () => ({
        title: 'Changed',
        formats: [
          formatAt(`${streams!.url}/fmp4/index.m3u8`, { protocol: 'm3u8_native', ...offered }),
        ],
      }));
      const downloads = await open({ pageReader: reader, waitMs: () => 50 });
      const [added] = downloads.add({ urls: [site.url] });
      await until(() =>
        (downloads.find(added!.id).timeline?.segments ?? []).some((piece) => piece.downloaded > 0),
      );
      const gone = streams;
      streams = await startFolderServer({ root: FIXTURES });
      offered = after;
      await gone.close();
      await until(() => statusOf(downloads, added!.id) === DownloadStatus.Completed);

      // Every piece asked of the new host: none of the old quality was kept.
      expect(streams.asked.filter((path) => path.endsWith('.m4s'))).toHaveLength(3);
      expect(downloads.find(added!.id).media).toEqual({ ext: 'mp4', height: after.height });
    });

    it('goes on with what it had of the same version when it reads the page again', async () => {
      const site = await host({ body: page, contentType: 'text/html' });
      streams = await startFolderServer({ root: FIXTURES, holdAfter: 2 });
      const { reader, asked } = aReader(async () => ({
        title: 'The same',
        formats: [
          formatAt(`${streams!.url}/fmp4/index.m3u8`, {
            protocol: 'm3u8_native',
            formatId: '720p',
          }),
        ],
      }));
      const downloads = await open({ pageReader: reader, waitMs: () => 50 });
      const [added] = downloads.add({ urls: [site.url] });
      await until(() =>
        (downloads.find(added!.id).timeline?.segments ?? []).some((piece) => piece.downloaded > 0),
      );
      const gone = streams;
      streams = await startFolderServer({ root: FIXTURES });
      await gone.close();
      await until(() => statusOf(downloads, added!.id) === DownloadStatus.Completed);

      expect(asked).toHaveLength(2);
      expect(streams.asked.filter((path) => path.endsWith('.m4s')).length).toBeLessThan(3);
    });
  });

  it('fetches every page as it stands when there is no reader of sites', async () => {
    const site = await host({ body: page, contentType: 'text/html' });
    const downloads = await open();

    const [added] = downloads.add({ urls: [site.url] });
    await until(() => statusOf(downloads, added!.id) === DownloadStatus.Completed);

    expect(Buffer.compare(await readFile(inDownloads('sample.bin')), page)).toBe(0);
  });

  it('removes a download whose page yt-dlp is still reading, its second process holding the output (#170)', async () => {
    const site = await host({ body: page, contentType: 'text/html' });
    const givenFile = join(folder.path, 'given.json');
    const reader = new YtDlp({
      command: process.execPath,
      prefix: [FAKE_YT_DLP, givenFile],
      timeoutMs: 60_000,
      tempDir: join(folder.path, 'temp'),
      runPrefix: 'scia-yt-dlp-spec-',
      logger: silentLogger,
    });
    const downloads = await open({ pageReader: reader });

    const [added] = downloads.add({ urls: [`${site.url}?watch=/two-processes`] });
    await until(() => existsSync(`${givenFile}.holder`));
    const startedAt = Date.now();
    await downloads.remove(added!.id);

    expect(Date.now() - startedAt).toBeLessThan(5000);
    expect(downloads.snapshot().downloads).toEqual([]);
    // Read once the last save has landed: on Windows a read of the file while it is renamed into
    // place makes the save fail.
    await downloads.close();
    manager = undefined;
    expect(await readFile(join(folder.path, 'data', 'state.json'), 'utf8')).not.toContain(
      added!.id,
    );
    const holder = Number(await readFile(`${givenFile}.holder`, 'utf8'));
    await until(() => {
      try {
        process.kill(holder, 0);
        return false;
      } catch {
        return true;
      }
    });
  }, 30_000);
});
