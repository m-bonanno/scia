import { randomBytes } from 'node:crypto';
import { cp, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  boxHeaderOf,
  boxOf,
  childrenOf,
  DownloadFailure,
  DownloadStatus,
  DownloadWork,
  PageFailure,
  positionOf,
} from '@scia/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DownloadManager, type ManagerDeps } from './download-manager.ts';
import { HttpSource } from './http-source.ts';
import type { PageFormat } from './media-choice.ts';
import type { PageMedia, PagePost, PageReader } from './page-reader.ts';
import { JsonStateStore } from './state-store.ts';
import { writeApartStream } from './testing/apart-stream.ts';
import {
  type FolderServer,
  type FolderServerOptions,
  startFolderServer,
} from './testing/folder-server.ts';
import { holdFile, letFilesGo } from './testing/held-files.ts';
import { EVERY_STEP } from './testing/growth.ts';
import {
  type RangeServer,
  type RangeServerOptions,
  startRangeServer,
} from './testing/range-server.ts';
import { scratchFolder, silentLogger, until } from './testing/scratch.ts';

vi.mock('node:fs/promises', async (importOriginal) => {
  const { refusingHeld } = await import('./testing/held-files.ts');
  return refusingHeld(await importOriginal());
});

// A body its host sends half a MiB of on each connection, then holds until the spec lets it go: one
// that sent its pieces 5 ms apart ended before a loaded spec acted on it (#311).
const HELD = { holdAfterBytes: 512 * 1024 } as const;

// Made by testing/pair/generate.mjs: three seconds of picture and of sound, apart.
const FIXTURES = join(import.meta.dirname, 'testing', 'pair');
const fixture = (name: string) => readFile(join(FIXTURES, name));
const page = Buffer.from('<!doctype html><title>A video</title><video src="/x"></video>');

const format = (url: string, overrides: Partial<PageFormat>): PageFormat => ({
  url,
  protocol: 'http',
  ext: 'mp4',
  vcodec: 'avc1.42c00a',
  acodec: 'none',
  height: 64,
  hasDrm: false,
  headers: { 'User-Agent': 'SiteAgent/1' },
  bitrate: null,
  languagePreference: null,
  requestBytes: null,
  ...overrides,
});
const pictureAt = (url: string) => format(url, {});
const soundAt = (url: string) =>
  format(url, { ext: 'm4a', vcodec: 'none', acodec: 'mp4a.40.2', height: null, bitrate: 24 });

interface Box {
  readonly type: string;
  readonly bytes: Buffer;
}

// The boxes of a file, each with its bytes.
function boxesOf(file: Buffer): Box[] {
  const boxes: Box[] = [];
  let start = 0;
  while (start < file.byteLength) {
    const { type, size } = boxHeaderOf(file.subarray(start, start + 16), file.byteLength - start);
    boxes.push({ type, bytes: file.subarray(start, start + size) });
    start += size;
  }
  return boxes;
}

const typeOf = (box: Uint8Array) => String.fromCharCode(...box.subarray(4, 8));

// The handler of each track of the file's movie: `vide`, `soun`.
function handlersOf(file: Buffer): string[] {
  const moov = boxesOf(file).find((box) => box.type === 'moov')!.bytes;
  return childrenOf(moov)
    .filter((child) => typeOf(child) === 'trak')
    .map((trak) => {
      const mdia = childrenOf(trak).find((child) => typeOf(child) === 'mdia')!;
      const hdlr = childrenOf(mdia).find((child) => typeOf(child) === 'hdlr')!;
      return String.fromCharCode(...hdlr.subarray(16, 20));
    });
}

const payloadOf = (box: Box) =>
  box.bytes.subarray(boxHeaderOf(box.bytes, box.bytes.byteLength).headerSize);

describe('DownloadManager and a picture and a sound offered apart (docs/adr/0021)', () => {
  const source = new HttpSource('scia-test');
  let folder: Awaited<ReturnType<typeof scratchFolder>>;
  let servers: RangeServer[];
  let manager: DownloadManager | undefined;

  beforeEach(async () => {
    folder = await scratchFolder();
    servers = [];
  });
  afterEach(async () => {
    letFilesGo();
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
  function reader(answer: () => PageMedia | PagePost): PageReader {
    return { read: () => Promise.resolve(answer()), readTitle: () => Promise.resolve(undefined) };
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
  const downloadsFolder = () => join(folder.path, 'downloads');
  const statusOf = (downloads: DownloadManager, id: string) => downloads.find(id).status;

  const isUnderWay = (downloads: DownloadManager, id: string) =>
    [DownloadStatus.Queued, DownloadStatus.Downloading].some(
      (status) => status === statusOf(downloads, id),
    );

  async function pairOf(
    pictureName: string,
    soundName: string,
    extra: Partial<RangeServerOptions> = {},
  ) {
    const site = await host({ body: page, contentType: 'text/html' });
    const pictureBytes = await fixture(pictureName);
    const soundBytes = await fixture(soundName);
    const picture = await host({ body: pictureBytes, ...extra });
    const sound = await host({ body: soundBytes, ...extra });
    return { site, picture, sound, pictureBytes, soundBytes };
  }

  it('gives back to its site the places a busy host took, once it came with none refused (#579)', async () => {
    const { site, picture, sound } = await pairOf('picture.mp4', 'sound.m4a', {
      chunkBytes: 1024,
      holdAfterBytes: 1024,
    });
    const busy = await host({ body: await fixture('picture.mp4'), status: 503 });
    const link = (name: string) => `${site.url}?${name}`;
    const downloads = await open({
      pageReader: {
        read: (url) =>
          Promise.resolve({
            title: 'Pair',
            formats: [
              pictureAt(url === link('refused') ? busy.url : picture.url),
              soundAt(sound.url),
            ],
          }),
        readTitle: () => Promise.resolve(undefined),
      },
    });
    const [first] = downloads.add({ urls: [link('first')] });
    const [refused] = downloads.add({ urls: [link('refused')] });
    await until(() => statusOf(downloads, refused!.id) === DownloadStatus.Queued);

    picture.release();
    sound.release();
    await until(() => statusOf(downloads, first!.id) === DownloadStatus.Completed);
    await until(() => statusOf(downloads, refused!.id) === DownloadStatus.Failed);

    const both = downloads.add({ urls: [link('second'), link('third')] });
    expect(both.map(({ id }) => statusOf(downloads, id))).toEqual([
      DownloadStatus.Downloading,
      DownloadStatus.Downloading,
    ]);
  });

  it('starts again when the host replaces the picture on the way (#628)', async () => {
    const site = await host({ body: page, contentType: 'text/html' });
    const pictureBytes = await fixture('picture.mp4');
    const picture = await host({
      body: randomBytes(pictureBytes.byteLength + 5000),
      chunkBytes: 1024,
      holdAfterBytes: 1024,
      dropAfterBytes: 1024,
      drops: 1,
    });
    const sound = await host({ body: await fixture('sound.m4a') });
    const downloads = await open({
      pageReader: reader(() => ({
        title: 'A video',
        formats: [pictureAt(picture.url), soundAt(sound.url)],
      })),
    });
    const [added] = downloads.add({ urls: [site.url] });
    await until(() => picture.sentOn(new URL(picture.url).pathname) > 0);

    picture.replaceWith(pictureBytes, '"v2"');
    picture.release();
    await until(() => statusOf(downloads, added!.id) === DownloadStatus.Completed);

    const joined = await readFile(join(downloadsFolder(), 'A video.mp4'));
    expect(handlersOf(joined)).toEqual(['vide', 'soun']);
  });

  it('counts the bytes of the mp4 it made, also when a checkpoint comes while it is put in place (#634)', async () => {
    const { site, picture, sound } = await pairOf('picture.mp4', 'sound.m4a');
    const downloads = await open({
      checkpointMs: 5,
      // eslint-disable-next-line scia/no-fixed-sleep -- the case itself: many checkpoints' time
      markDownloaded: () => new Promise((resolve) => setTimeout(resolve, 250)),
      pageReader: reader(() => ({
        title: 'A video',
        formats: [pictureAt(picture.url), soundAt(sound.url)],
      })),
    });
    const [added] = downloads.add({ urls: [site.url] });
    await until(() => statusOf(downloads, added!.id) === DownloadStatus.Completed);

    const { size } = await stat(join(downloadsFolder(), 'A video.mp4'));
    expect(downloads.find(added!.id)).toMatchObject({ totalBytes: size, downloadedBytes: size });
  });

  it('joins a plain picture and sound into one mp4 under the title, their media as they were', async () => {
    const { site, picture, sound, pictureBytes, soundBytes } = await pairOf(
      'picture.mp4',
      'sound.m4a',
    );
    const downloads = await open({
      pageReader: reader(() => ({
        title: 'A video',
        formats: [pictureAt(picture.url), soundAt(sound.url)],
      })),
    });

    const [added] = downloads.add({ urls: [site.url] });
    await until(() => statusOf(downloads, added!.id) === DownloadStatus.Completed);

    // Nothing beside it: the picture and the sound are gone once joined.
    expect(await readdir(downloadsFolder())).toEqual(['A video.mp4']);
    const joined = await readFile(join(downloadsFolder(), 'A video.mp4'));
    expect(handlersOf(joined)).toEqual(['vide', 'soun']);
    const mediaOf = (file: Buffer) =>
      Buffer.concat(
        boxesOf(file)
          .filter((box) => box.type === 'mdat')
          .map(payloadOf),
      );
    expect(
      Buffer.compare(mediaOf(joined), Buffer.concat([mediaOf(pictureBytes), mediaOf(soundBytes)])),
    ).toBe(0);
    const done = downloads.find(added!.id);
    expect(done.media).toEqual({ ext: 'mp4', height: 64 });
    expect(done.totalBytes).toBe(joined.byteLength);
    // Both asked for with the headers the site gave.
    expect(
      [...picture.asked, ...sound.asked].every((asked) => asked.userAgent === 'SiteAgent/1'),
    ).toBe(true);
  });

  const webmPictureAt = (url: string) => format(url, { ext: 'webm', vcodec: 'vp9', height: 128 });
  const webmSoundAt = (url: string) =>
    format(url, { ext: 'webm', vcodec: 'none', acodec: 'opus', height: null });

  it('joins a picture and a sound of more lines in webm into one webm (#239)', async () => {
    const { site, picture, sound } = await pairOf('picture.webm', 'sound.webm');
    const downloads = await open({
      pageReader: reader(() => ({
        title: 'A finer video',
        formats: [
          pictureAt('http://127.0.0.1:1/unasked.mp4'),
          soundAt('http://127.0.0.1:1/unasked.m4a'),
          webmPictureAt(picture.url),
          webmSoundAt(sound.url),
        ],
      })),
    });

    const [added] = downloads.add({ urls: [site.url] });
    await until(() => statusOf(downloads, added!.id) === DownloadStatus.Completed);

    expect(await readdir(downloadsFolder())).toEqual(['A finer video.webm']);
    const joined = await readFile(join(downloadsFolder(), 'A finer video.webm'));
    expect(joined.subarray(0, 4).toString('hex')).toBe('1a45dfa3');
    const done = downloads.find(added!.id);
    expect(done.media).toEqual({ ext: 'webm', height: 128 });
    expect(done.totalBytes).toBe(joined.byteLength);
  });

  it('joins the mp4 pair in the same run after a webm it refused (#239, #806)', async () => {
    // The webm "picture" is a sound: no picture to join.
    const { site, picture, sound } = await pairOf('picture.mp4', 'sound.m4a');
    const notPicture = await host({ body: await fixture('sound.webm') });
    const pageReader = reader(() => ({
      title: 'Fallen back',
      formats: [
        pictureAt(picture.url),
        soundAt(sound.url),
        webmPictureAt(notPicture.url),
        webmSoundAt(notPicture.url),
      ],
    }));
    const [added] = (await open({ pageReader })).add({ urls: [site.url] });
    await until(() => !isUnderWay(manager!, added!.id));

    expect(manager!.find(added!.id).failure).toBeNull();
    expect(await readdir(downloadsFolder())).toEqual(['Fallen back.mp4']);
    expect(manager!.find(added!.id).media).toEqual({ ext: 'mp4', height: 64 });
  });

  it('asks for the picture and the sound to be made sparse, and joins them all the same when they cannot be (#182)', async () => {
    const { site, picture, sound } = await pairOf('picture.mp4', 'sound.m4a');
    const marked: string[] = [];
    const warned: { event: string; details: object | undefined }[] = [];
    const downloads = await open({
      pageReader: reader(() => ({
        title: 'A video',
        formats: [pictureAt(picture.url), soundAt(sound.url)],
      })),
      logger: {
        ...silentLogger,
        warn: (event, details) => {
          warned.push({ event, details });
        },
      },
      markSparse: async (path) => {
        marked.push(path);
        throw new Error('fsutil did not answer.');
      },
    });

    const [added] = downloads.add({ urls: [site.url] });
    await until(() => statusOf(downloads, added!.id) === DownloadStatus.Completed);

    expect(await readdir(downloadsFolder())).toEqual(['A video.mp4']);
    expect(marked.map((path) => path.slice(path.lastIndexOf('.')))).toEqual(['.picture', '.sound']);
    expect(warned.map((warning) => warning.event)).toEqual([
      'part_file_not_sparse',
      'part_file_not_sparse',
    ]);
    for (const warning of warned) expect(warning.details).toMatchObject({ id: added!.id });
  });

  it('joins a fragmented picture and sound, as a DASH site gives them, every fragment of both', async () => {
    const { site, picture, sound, pictureBytes, soundBytes } = await pairOf(
      'picture-fragmented.mp4',
      'sound-fragmented.m4a',
    );
    const downloads = await open({
      pageReader: reader(() => ({
        title: 'Fragments',
        formats: [pictureAt(picture.url), soundAt(sound.url)],
      })),
    });

    const [added] = downloads.add({ urls: [site.url] });
    await until(() => statusOf(downloads, added!.id) === DownloadStatus.Completed);

    const joined = await readFile(join(downloadsFolder(), 'Fragments.mp4'));
    const boxes = boxesOf(joined);
    expect(handlersOf(joined)).toEqual(['vide', 'soun']);
    // No sidx: it named places in the files it came from.
    expect(
      boxes.map((box) => box.type).filter((type) => type !== 'moof' && type !== 'mdat'),
    ).toEqual(['ftyp', 'moov']);
    const dataOf = (file: Buffer) => boxesOf(file).filter((box) => box.type === 'mdat');
    const fragments = [...dataOf(pictureBytes), ...dataOf(soundBytes)];
    expect(dataOf(joined)).toHaveLength(fragments.length);
    for (const fragment of fragments) expect(joined.includes(fragment.bytes)).toBe(true);
  });

  it('keeps what both files have across a pause and a restart, and asks for no byte twice', async () => {
    // The picture weighs more than it plays: a free box of 3 MiB after it, which the join leaves
    // out. Its host is slow enough to be paused partway.
    const site = await host({ body: page, contentType: 'text/html' });
    const pictureBytes = Buffer.concat([
      await fixture('picture.mp4'),
      Buffer.from(boxOf('free', new Uint8Array(3 * 1024 * 1024))),
    ]);
    const picture = await host({ body: pictureBytes, chunkBytes: 16 * 1024, ...HELD });
    const sound = await host({ body: await fixture('sound.m4a') });
    const pageReader = reader(() => ({
      title: 'Paused',
      formats: [pictureAt(picture.url), soundAt(sound.url)],
    }));
    let downloads = await open({ pageReader });
    const [added] = downloads.add({ urls: [site.url] });
    // Every segment of the picture holds bytes when the pause comes, for each to go on from its own.
    await until(() => {
      const ofPicture = downloads
        .find(added!.id)
        .segments.filter(({ start }) => start < pictureBytes.byteLength);
      return ofPicture.length > 1 && ofPicture.every(({ downloaded }) => downloaded > 0);
    });
    await downloads.pause(added!.id);
    await until(() => statusOf(downloads, added!.id) === DownloadStatus.Paused);
    const { downloadedBytes: kept, segments } = downloads.find(added!.id);
    expect(kept).toBeGreaterThan(0);
    const goesOnFrom = segments
      .filter(({ start }) => start < pictureBytes.byteLength)
      .map((segment) => positionOf(segment));
    const askedBefore = picture.ranges.length;
    expect(downloads.find(added!.id).totalBytes).toBe(
      pictureBytes.byteLength + (await fixture('sound.m4a')).byteLength,
    );
    await downloads.close();
    manager = undefined;
    // The sound's address is kept for the restart, in the state and nowhere else.
    expect(await readFile(join(folder.path, 'data', 'state.json'), 'utf8')).toContain(sound.url);

    picture.release();
    downloads = await open({ pageReader });
    expect(downloads.find(added!.id).downloadedBytes).toBe(kept);
    downloads.resume(added!.id);
    await until(() => statusOf(downloads, added!.id) === DownloadStatus.Completed, 30_000);

    expect(handlersOf(await readFile(join(downloadsFolder(), 'Paused.mp4')))).toEqual([
      'vide',
      'soun',
    ]);
    // Past the probe (`bytes=0-0`), every segment is asked from what it kept. One may be asked twice
    // from there: a connection given up before its first byte leaves it to another (#870).
    const startsAfter = picture.ranges
      .slice(askedBefore)
      .filter((range) => range !== 'bytes=0-0')
      .map((range) => Number(/^bytes=(\d+)-/.exec(range ?? '')?.[1]));
    expect(new Set(startsAfter)).toEqual(new Set(goesOnFrom));
  }, 60_000);

  it('asks the picture and the sound each in ranges no longer than its own size, also after a pause and a restart (#421)', async () => {
    const MIB = 1024 * 1024;
    const site = await host({ body: page, contentType: 'text/html' });
    const pictureBytes = Buffer.concat([
      await fixture('picture.mp4'),
      Buffer.from(boxOf('free', new Uint8Array(15 * MIB))),
    ]);
    const soundBytes = Buffer.concat([
      await fixture('sound.m4a'),
      Buffer.from(boxOf('free', new Uint8Array(3 * MIB))),
    ]);
    const picture = await host({ body: pictureBytes, chunkBytes: 16 * 1024, ...HELD });
    const sound = await host({ body: soundBytes });
    const pageReader = reader(() => ({
      title: 'Sized',
      formats: [
        // Segments of about 2 MiB, each asked in two ranges.
        format(picture.url, { requestBytes: MIB }),
        format(sound.url, {
          ext: 'm4a',
          vcodec: 'none',
          acodec: 'mp4a.40.2',
          height: null,
          bitrate: 24,
          requestBytes: MIB,
        }),
      ],
    }));
    let downloads = await open({ pageReader });
    const [added] = downloads.add({ urls: [site.url] });
    await until(() => downloads.find(added!.id).downloadedBytes > 256 * 1024);
    await downloads.pause(added!.id);
    await until(() => statusOf(downloads, added!.id) === DownloadStatus.Paused);
    await downloads.close();
    manager = undefined;
    const askedBefore = picture.ranges.length;
    picture.release();

    let read = 0;
    const counting: PageReader = {
      read: (...asked) => {
        read += 1;
        return pageReader.read(...asked);
      },
      readTitle: () => Promise.resolve(undefined),
    };
    downloads = await open({ pageReader: counting });
    downloads.resume(added!.id);
    await until(() => statusOf(downloads, added!.id) === DownloadStatus.Completed, 30_000);

    expect(read).toBe(0);
    expect(handlersOf(await readFile(join(downloadsFolder(), 'Sized.mp4')))).toEqual([
      'vide',
      'soun',
    ]);
    const lengths = (ranges: readonly (string | undefined)[]) =>
      ranges.flatMap((range) => {
        const match = /^bytes=(\d+)-(\d+)$/.exec(range ?? '');
        return match === null ? [] : [Number(match[2]) + 1 - Number(match[1])];
      });
    const before = lengths(picture.ranges.slice(0, askedBefore)).filter((length) => length > 1);
    const after = lengths(picture.ranges.slice(askedBefore)).filter((length) => length > 1);
    expect(before.length).toBeGreaterThan(0);
    expect(after.length).toBeGreaterThan(8);
    expect(Math.max(...before, ...after)).toBeLessThanOrEqual(MIB);
    expect(lengths(sound.ranges).length).toBeGreaterThan(4);
    expect(Math.max(...lengths(sound.ranges))).toBeLessThanOrEqual(MIB);
  }, 60_000);

  it('fails a picture and sound it does not join as not joined, and keeps nothing of them (#241)', async () => {
    // The "picture" is a sound: no picture to join. Slow enough for checkpoints to keep the
    // pair's bytes in the record before the join, as a long pair's would.
    const { site, picture, sound } = await pairOf('sound.m4a', 'sound.m4a', {
      chunkBytes: 1024,
      chunkDelayMs: 10,
    });
    const downloads = await open({
      pageReader: reader(() => ({
        title: 'Two sounds',
        formats: [pictureAt(picture.url), soundAt(sound.url)],
      })),
      checkpointMs: 5,
    });

    const [added] = downloads.add({ urls: [site.url] });
    await until(() => statusOf(downloads, added!.id) === DownloadStatus.Failed);

    const failed = downloads.find(added!.id);
    expect(failed.failure).toBe(PageFailure.NotJoined);
    // Never joined, never chosen again: their bytes are of nothing now.
    expect(await readdir(downloadsFolder())).toEqual([]);
    expect([failed.downloadedBytes, failed.totalBytes, failed.segments]).toEqual([0, null, []]);
  });

  it('goes on by itself after both of its joins were refused, to the best one file (#806)', async () => {
    const { site, picture, sound } = await pairOf('picture.mp4', 'sound-fragmented.m4a');
    const notPicture = await host({ body: await fixture('sound.webm') });
    const singleBytes = await fixture('picture.mp4');
    const single = await host({ body: singleBytes });
    let reads = 0;
    const downloads = await open({
      pageReader: reader(() => {
        reads += 1;
        return {
          title: 'Twice refused',
          formats: [
            format(single.url, { acodec: 'mp4a.40.2', height: 32 }),
            pictureAt(picture.url),
            soundAt(sound.url),
            webmPictureAt(notPicture.url),
            webmSoundAt(notPicture.url),
          ],
        };
      }),
    });

    const [added] = downloads.add({ urls: [site.url] });
    await until(() => !isUnderWay(downloads, added!.id));

    expect(downloads.find(added!.id).failure).toBeNull();
    // The page is asked nothing again: what it said still holds.
    expect(reads).toBe(1);
    expect(await readdir(downloadsFolder())).toEqual(['Twice refused.mp4']);
    expect(
      Buffer.compare(await readFile(join(downloadsFolder(), 'Twice refused.mp4')), singleBytes),
    ).toBe(0);
  });

  it('goes on with a stream, whose own failure leaves nothing beside the file at the retry (#806)', async () => {
    const { site, picture, sound } = await pairOf('picture.mp4', 'sound-fragmented.m4a');
    const pieces = join(folder.path, 'stream');
    await cp(join(import.meta.dirname, 'testing', 'hls', 'ts'), pieces, { recursive: true });
    const [first] = (await readdir(pieces)).filter((name) => name.startsWith('segment')).sort();
    await rename(join(pieces, first!), join(folder.path, first!));
    const stream = await startFolderServer({ root: pieces });
    try {
      const downloads = await open({
        pageReader: reader(() => ({
          title: 'Streamed',
          formats: [
            format(`${stream.url}/index.m3u8`, {
              protocol: 'm3u8_native',
              acodec: 'mp4a.40.2',
              height: 32,
            }),
            pictureAt(picture.url),
            soundAt(sound.url),
          ],
        })),
      });
      const [added] = downloads.add({ urls: [site.url] });
      await until(() => !isUnderWay(downloads, added!.id));
      expect(downloads.find(added!.id).failure).not.toBeNull();

      await rename(join(folder.path, first!), join(pieces, first!));
      downloads.resume(added!.id);
      await until(() => !isUnderWay(downloads, added!.id));

      expect(downloads.find(added!.id).failure).toBeNull();
      expect(await readdir(downloadsFolder())).toEqual(['Streamed.mp4']);
    } finally {
      await stream.close();
    }
  });

  it('says that the file is being made, until it is (#817)', async () => {
    const { site, picture, sound } = await pairOf('picture.mp4', 'sound.m4a');
    const downloads = await open({
      pageReader: reader(() => ({
        title: 'Made',
        formats: [pictureAt(picture.url), soundAt(sound.url)],
      })),
    });
    const held = Promise.withResolvers<boolean>();
    const asked = holdFile(
      join(downloadsFolder(), 'Made.mp4.scia.picture'),
      () => held.promise,
      'rm',
    );

    const [added] = downloads.add({ urls: [site.url] });
    await until(() => asked() > 0);
    expect(downloads.find(added!.id).work).toBe(DownloadWork.MakingFile);

    held.resolve(false);
    await until(() => !isUnderWay(downloads, added!.id));
    expect(downloads.find(added!.id)).toMatchObject({ failure: null, work: null });
  });

  it('reads a post once, though the joins of its items are refused (#806)', async () => {
    const { site, picture, sound } = await pairOf('picture.mp4', 'sound-fragmented.m4a');
    const singleBytes = await fixture('picture.mp4');
    const single = await host({ body: singleBytes });
    let reads = 0;
    const media = {
      title: undefined,
      formats: [
        format(single.url, { acodec: 'mp4a.40.2', height: 32 }),
        pictureAt(picture.url),
        soundAt(sound.url),
      ],
    };
    const downloads = await open({
      pageReader: reader(() => {
        reads += 1;
        return {
          title: 'Three',
          items: [1, 2, 3].map((place) => ({ id: `i${String(place)}`, place, media })),
        };
      }),
    });

    downloads.add({ urls: [site.url] });
    await until(() => {
      const listed = downloads.snapshot().downloads;
      return listed.length === 3 && listed.every(({ id }) => !isUnderWay(downloads, id));
    });

    const items = downloads.snapshot().downloads;
    expect(items.map(({ failure, media: chosen }) => [failure, chosen?.height])).toEqual(
      [1, 2, 3].map(() => [null, 32]),
    );
    expect(reads).toBe(1);
  });

  it('falls back at the retry, to another container too, after a refused pair that would not go (#806)', async () => {
    const { site, picture, sound } = await pairOf('picture.mp4', 'sound.m4a');
    const notPicture = await host({ body: await fixture('sound.webm') });
    const downloads = await open({
      pageReader: reader(() => ({
        title: 'Held',
        formats: [
          pictureAt(picture.url),
          soundAt(sound.url),
          webmPictureAt(notPicture.url),
          webmSoundAt(notPicture.url),
        ],
      })),
    });
    let held = true;
    holdFile(join(downloadsFolder(), 'Held.webm.scia.picture'), () => held, 'rm');

    const [added] = downloads.add({ urls: [site.url] });
    await until(() => !isUnderWay(downloads, added!.id));
    expect(downloads.find(added!.id).failure).toBe(DownloadFailure.Disk);

    held = false;
    downloads.resume(added!.id);
    await until(() => !isUnderWay(downloads, added!.id));

    expect(downloads.find(added!.id).failure).toBeNull();
    expect(await readdir(downloadsFolder())).toEqual(['Held.mp4']);
  });

  it('remembers a webm it refused to join across a restart (#239)', async () => {
    const { site, picture, sound } = await pairOf('picture.mp4', 'sound.m4a');
    const notPicture = await host({ body: await fixture('sound.webm') });
    let formats = [webmPictureAt(notPicture.url), webmSoundAt(notPicture.url)];
    const pageReader = reader(() => ({ title: 'Remembered', formats }));
    const first = await open({ pageReader });
    const [added] = first.add({ urls: [site.url] });
    await until(() => !isUnderWay(first, added!.id));
    expect(first.find(added!.id).failure).toBe(PageFailure.NotJoined);
    await first.close();

    formats = [...formats, pictureAt(picture.url), soundAt(sound.url)];
    const downloads = await open({ pageReader });
    const asked = notPicture.ranges.length;
    downloads.resume(added!.id);
    await until(() => !isUnderWay(downloads, added!.id));

    expect(await readdir(downloadsFolder())).toEqual(['Remembered.mp4']);
    expect(notPicture.ranges.length).toBe(asked);
  });

  it('fails as not joined where the page offers nothing but the pair it refused, also at the retry, fetching it once (#806)', async () => {
    const { site, picture, sound } = await pairOf('picture.mp4', 'sound-fragmented.m4a');
    let reads = 0;
    const downloads = await open({
      pageReader: reader(() => {
        reads += 1;
        return { title: 'Alone', formats: [pictureAt(picture.url), soundAt(sound.url)] };
      }),
    });

    const [added] = downloads.add({ urls: [site.url] });
    await until(() => !isUnderWay(downloads, added!.id));
    const asked = picture.ranges.length;
    expect([downloads.find(added!.id).failure, reads]).toEqual([PageFailure.NotJoined, 1]);
    expect(await readdir(downloadsFolder())).toEqual([]);

    downloads.resume(added!.id);
    await until(() => !isUnderWay(downloads, added!.id));

    expect([downloads.find(added!.id).failure, reads]).toEqual([PageFailure.NotJoined, 2]);
    expect(picture.ranges.length).toBe(asked);
  });

  it('chooses again, of what the page said, after a join it refused, and fetches its best one file (#241, #806)', async () => {
    // Two files it does not join: a plain picture beside a fragmented sound.
    const { site, picture, sound } = await pairOf('picture.mp4', 'sound-fragmented.m4a');
    const singleBytes = await fixture('picture.mp4');
    // Held on its way, to be paused there.
    const single = await host({ body: singleBytes, chunkBytes: 256, holdAfterBytes: 1024 });
    let reads = 0;
    const downloads = await open({
      pageReader: reader(() => {
        reads += 1;
        // The same page each time: a pair of 64 lines above one file of 32.
        return {
          title: 'Fallen back',
          formats: [
            format(single.url, { acodec: 'mp4a.40.2', height: 32 }),
            pictureAt(picture.url),
            soundAt(sound.url),
          ],
        };
      }),
    });

    const [added] = downloads.add({ urls: [site.url] });
    await until(() => downloads.find(added!.id).media?.height === 32 && single.ranges.length > 1);
    // A pause keeps the file the page gave, as for any page: the page is not read again.
    await downloads.pause(added!.id);
    single.release();
    downloads.resume(added!.id);
    await until(() => statusOf(downloads, added!.id) === DownloadStatus.Completed);

    expect(reads).toBe(1);
    expect(downloads.find(added!.id).media).toEqual({ ext: 'mp4', height: 32 });
    expect(await readdir(downloadsFolder())).toEqual(['Fallen back.mp4']);
    expect(
      Buffer.compare(await readFile(join(downloadsFolder(), 'Fallen back.mp4')), singleBytes),
    ).toBe(0);
  });

  it('keeps nothing of a picture and sound cut short, and fetches the one file (#241, #806)', async () => {
    const site = await host({ body: page, contentType: 'text/html' });
    const picture = await host({ body: await fixture('picture.mp4') });
    // The sound's last 100 bytes missing: boxes that say more than the file holds.
    const whole = await fixture('sound.m4a');
    const sound = await host({ body: whole.subarray(0, whole.byteLength - 100) });
    const singleBytes = await fixture('picture.mp4');
    const single = await host({ body: singleBytes });
    const downloads = await open({
      pageReader: reader(() => ({
        title: 'Cut',
        formats: [
          format(single.url, { acodec: 'mp4a.40.2', height: 32 }),
          pictureAt(picture.url),
          soundAt(sound.url),
        ],
      })),
    });

    const [added] = downloads.add({ urls: [site.url] });
    await until(() => statusOf(downloads, added!.id) === DownloadStatus.Completed);

    // Nothing of the pair, nor of what the join began.
    expect(await readdir(downloadsFolder())).toEqual(['Cut.mp4']);
    expect(Buffer.compare(await readFile(join(downloadsFolder(), 'Cut.mp4')), singleBytes)).toBe(0);
  });

  it('falls back to a one file of another container after a refused join, and names the download after it (#241)', async () => {
    const { site, picture, sound } = await pairOf('picture.mp4', 'sound-fragmented.m4a');
    // What a webm holds does not matter here: the engine fetches it as it stands.
    const webmBytes = Buffer.from('a webm of the page, 32 lines, with its sound');
    const webm = await host({ body: webmBytes });
    const downloads = await open({
      pageReader: reader(() => ({
        title: 'Webm beside',
        formats: [
          format(webm.url, { ext: 'webm', vcodec: 'vp9', acodec: 'opus', height: 32 }),
          pictureAt(picture.url),
          soundAt(sound.url),
        ],
      })),
    });

    const [added] = downloads.add({ urls: [site.url] });
    await until(() => statusOf(downloads, added!.id) === DownloadStatus.Completed);

    const done = downloads.find(added!.id);
    expect([done.fileName, done.media]).toEqual(['Webm beside.webm', { ext: 'webm', height: 32 }]);
    expect(await readdir(downloadsFolder())).toEqual(['Webm beside.webm']);
    expect(await readFile(join(downloadsFolder(), 'Webm beside.webm'))).toEqual(webmBytes);
  });

  // A run before the pair fetched one file and failed on its way, leaving its part file: the name
  // let go at the refusal must not leave that file behind, beside the next one or in its name's way.
  it.each([
    ['of the same container', 'mp4', 'Stale.mp4'],
    ['of another container', 'webm', 'Stale.webm'],
  ] as const)(
    'removes the part file an earlier run left when a join is refused, and the next file %s takes the name (#241)',
    async (_, ext, named) => {
      const refusing = await host({ body: await fixture('picture.mp4'), refusesRanges: 403 });
      const { site, picture, sound } = await pairOf('picture.mp4', 'sound-fragmented.m4a');
      const lastBytes = Buffer.from(`the page's one ${ext} file, fetched at last`);
      const last = await host({ body: lastBytes });
      let formats: PageFormat[] = [format(refusing.url, { acodec: 'mp4a.40.2', height: 32 })];
      const downloads = await open({ pageReader: reader(() => ({ title: 'Stale', formats })) });

      const [added] = downloads.add({ urls: [site.url] });
      await until(() => statusOf(downloads, added!.id) === DownloadStatus.Failed);
      expect(await readdir(downloadsFolder())).toEqual(['Stale.mp4.scia']);

      formats = [
        format(last.url, { ext, vcodec: 'vp9', acodec: 'opus', height: 32 }),
        pictureAt(picture.url),
        soundAt(sound.url),
      ];
      downloads.resume(added!.id);
      await until(() => statusOf(downloads, added!.id) === DownloadStatus.Completed);

      expect(downloads.find(added!.id).fileName).toBe(named);
      expect(await readdir(downloadsFolder())).toEqual([named]);
      expect(await readFile(join(downloadsFolder(), named))).toEqual(lastBytes);
    },
  );

  it('remembers a join it refused across a restart, and fetches a file the page offers by then (#241)', async () => {
    const { site, picture, sound } = await pairOf('picture.mp4', 'sound-fragmented.m4a');
    const singleBytes = await fixture('picture.mp4');
    const single = await host({ body: singleBytes });
    let formats = [pictureAt(picture.url), soundAt(sound.url)];
    const pageReader = reader(() => ({ title: 'Restarted', formats }));
    const first = await open({ pageReader });
    const [added] = first.add({ urls: [site.url] });
    await until(() => statusOf(first, added!.id) === DownloadStatus.Failed);
    await first.close();
    manager = undefined;
    const state = JSON.parse(await readFile(join(folder.path, 'data', 'state.json'), 'utf8')) as {
      downloads: { joinRefused: unknown }[];
    };
    expect(state.downloads[0]?.joinRefused).toBe(true);

    formats = [format(single.url, { acodec: 'mp4a.40.2', height: 32 }), ...formats];
    const downloads = await open({ pageReader });
    downloads.resume(added!.id);
    await until(() => statusOf(downloads, added!.id) === DownloadStatus.Completed);

    expect(await readdir(downloadsFolder())).toEqual(['Restarted.mp4']);
    expect(
      Buffer.compare(await readFile(join(downloadsFolder(), 'Restarted.mp4')), singleBytes),
    ).toBe(0);
  });

  it('never fetches a pair kept from before its join was refused, as a pause during the refusal keeps it (#241)', async () => {
    const { site, picture, sound } = await pairOf('picture.mp4', 'sound-fragmented.m4a');
    const singleBytes = await fixture('picture.mp4');
    const single = await host({ body: singleBytes });
    let formats = [pictureAt(picture.url), soundAt(sound.url)];
    const pageReader = reader(() => ({ title: 'Paused', formats }));
    const stateFile = join(folder.path, 'data', 'state.json');
    const first = await open({ pageReader });
    const [added] = first.add({ urls: [site.url] });
    await until(() => statusOf(first, added!.id) === DownloadStatus.Failed);
    await first.close();
    manager = undefined;
    // What a pause landing during the refusal leaves: paused, the mark set, the pair still kept.
    const state = JSON.parse(await readFile(stateFile, 'utf8')) as {
      downloads: Record<string, unknown>[];
    };
    const record = state.downloads[0]!;
    record.video = {
      ...(record.video as { media: object }),
      source: {
        url: picture.url,
        headers: {},
        kind: 'pair',
        requestBytes: null,
        sound: { url: sound.url, headers: {}, requestBytes: null },
      },
    };
    record.status = DownloadStatus.Paused;
    record.failure = null;
    await writeFile(stateFile, JSON.stringify(state));

    formats = [format(single.url, { acodec: 'mp4a.40.2', height: 32 }), ...formats];
    const downloads = await open({ pageReader });
    downloads.resume(added!.id);
    await until(() => statusOf(downloads, added!.id) === DownloadStatus.Completed);

    expect(downloads.find(added!.id).media).toEqual({ ext: 'mp4', height: 32 });
    expect(Buffer.compare(await readFile(join(downloadsFolder(), 'Paused.mp4')), singleBytes)).toBe(
      0,
    );
  });

  describe('of a stream, each in a playlist of its own (#877)', () => {
    let stream: FolderServer | undefined;
    afterEach(async () => {
      await stream?.close();
      stream = undefined;
    });
    const PLAYLIST = { protocol: 'm3u8_native', ext: 'mp4' } as const;
    // The two playlists, the two init segments and three pieces of the six.
    const THREE_PIECES = { holdAfter: 7 };
    const threeKept = async () => {
      const kept = await readdir(downloadsFolder(), { recursive: true }).catch(() => []);
      return kept.filter((name) => name.endsWith('.piece')).length === 3;
    };
    async function streamOf(options: Partial<FolderServerOptions> = {}) {
      const root = join(folder.path, 'stream');
      await writeApartStream(root);
      await cp(join(import.meta.dirname, 'testing', 'hls', 'ts'), join(root, 'ts'), {
        recursive: true,
      });
      stream = await startFolderServer({ root, ...options });
      return {
        site: await host({ body: page, contentType: 'text/html' }),
        picture: format(`${stream.url}/picture.m3u8`, PLAYLIST),
        sound: format(`${stream.url}/sound.m3u8`, {
          ...PLAYLIST,
          vcodec: 'none',
          acodec: undefined,
          height: null,
        }),
        noFragments: format(`${stream.url}/ts/index.m3u8`, {
          ...PLAYLIST,
          vcodec: 'none',
          acodec: undefined,
          height: null,
        }),
      };
    }

    it('makes one mp4 of the two, also after a pause and a restart, and keeps no piece', async () => {
      const { site, picture, sound } = await streamOf(THREE_PIECES);
      const pageReader = reader(() => ({ title: 'Apart', formats: [sound, picture] }));
      const first = await open({ pageReader });
      const [added] = first.add({ urls: [site.url] });
      await until(threeKept);
      await first.pause(added!.id);
      stream?.release();
      expect(await readdir(downloadsFolder())).not.toContain('Apart.mp4');
      await first.close();
      manager = undefined;

      const downloads = await open({ pageReader });
      downloads.resume(added!.id);
      await until(() => !isUnderWay(downloads, added!.id));

      const done = downloads.find(added!.id);
      expect([done.failure, done.fileName]).toEqual([null, 'Apart.mp4']);
      expect(await readdir(downloadsFolder())).toEqual(['Apart.mp4']);
      const made = await readFile(join(downloadsFolder(), 'Apart.mp4'));
      expect(handlersOf(made)).toEqual(['vide', 'soun']);
      expect(done.totalBytes).toBe(made.byteLength);
    });

    it('goes on to the two files of the page when it is not joined, and says so when there is nothing else', async () => {
      const { site, picture, noFragments } = await streamOf();
      const files = await pairOf('picture.mp4', 'sound.m4a');
      const more = [{ ...pictureAt(files.picture.url), height: 32 }, soundAt(files.sound.url)];
      let formats = [noFragments, picture, ...more];
      const downloads = await open({ pageReader: reader(() => ({ title: 'Refused', formats })) });
      const [added] = downloads.add({ urls: [site.url] });
      await until(() => !isUnderWay(downloads, added!.id));
      expect(downloads.find(added!.id)).toMatchObject({
        failure: null,
        media: { ext: 'mp4', height: 32 },
      });

      formats = [noFragments, picture];
      const [alone] = downloads.add({ urls: [`${site.url}?alone`] });
      await until(() => !isUnderWay(downloads, alone!.id));
      expect(downloads.find(alone!.id).failure).toBe(PageFailure.NotJoined);
      expect(await readdir(downloadsFolder())).toEqual(['Refused.mp4']);
    });

    // What a playlist says that no other version of the page is held to.
    const UNFIT = [
      [
        'protected',
        PageFailure.Drm,
        (text: string) =>
          text.replace('#EXTINF', '#EXT-X-KEY:METHOD=SAMPLE-AES,URI="skd://key"\n#EXTINF'),
      ],
      ['live', PageFailure.Live, (text: string) => text.replace('#EXT-X-ENDLIST', '')],
      ['a page of the web', PageFailure.Unreadable, () => '<!doctype html><title>Expired</title>'],
    ] as const;

    it.each(UNFIT)(
      'goes on to another version when its sound is %s, says so when there is none, and tries it again at the retry',
      async (_what, failure, spoilt) => {
        const { site, picture, sound } = await streamOf();
        const file = join(folder.path, 'stream', 'sound.m3u8');
        const whole = await readFile(file, 'utf8');
        await writeFile(file, spoilt(whole));
        const single = await host({ body: await fixture('picture.mp4') });
        const one = format(single.url, { acodec: 'mp4a.40.2', height: 32 });
        let formats = [one, sound, picture];
        const downloads = await open({ pageReader: reader(() => ({ title: 'Unfit', formats })) });
        const [added] = downloads.add({ urls: [site.url] });
        await until(() => !isUnderWay(downloads, added!.id));
        expect(downloads.find(added!.id)).toMatchObject({ failure: null, media: { height: 32 } });

        formats = [sound, picture];
        const [alone] = downloads.add({ urls: [`${site.url}?alone`] });
        await until(() => !isUnderWay(downloads, alone!.id));
        expect(downloads.find(alone!.id).failure).toBe(failure);

        await writeFile(file, whole);
        downloads.resume(alone!.id);
        await until(() => !isUnderWay(downloads, alone!.id));
        expect(downloads.find(alone!.id)).toMatchObject({ failure: null, media: { height: 64 } });
      },
    );

    it('does not come back to a stream passed over, over the bytes of what it took instead', async () => {
      const { site, picture, sound } = await streamOf();
      const file = join(folder.path, 'stream', 'sound.m3u8');
      await writeFile(file, (await readFile(file, 'utf8')).replace('#EXT-X-ENDLIST', ''));
      const whole = randomBytes(2 * 1024 * 1024);
      let isExpired = false;
      const etag = '"the same file"';
      const slow = await host({
        body: whole,
        etag,
        holdAfterBytes: 512 * 1024,
        accepts: () => !isExpired,
      });
      let one = format(slow.url, { acodec: 'mp4a.40.2', height: 32 });
      const downloads = await open({
        pageReader: reader(() => ({ title: 'Kept', formats: [one, sound, picture] })),
      });
      const [added] = downloads.add({ urls: [site.url] });
      await until(() => downloads.find(added!.id).downloadedBytes >= 256 * 1024);
      await downloads.pause(added!.id);
      const kept = downloads.find(added!.id).downloadedBytes;

      isExpired = true;
      const again = await host({ body: whole, etag });
      one = format(again.url, { acodec: 'mp4a.40.2', height: 32 });
      downloads.resume(added!.id);
      await until(() => !isUnderWay(downloads, added!.id));

      expect(kept).toBeGreaterThan(0);
      expect(downloads.find(added!.id)).toMatchObject({ failure: null, media: { height: 32 } });
      const made = await readFile(join(downloadsFolder(), 'Kept.mp4'));
      expect(made.equals(whole)).toBe(true);
      // Its first byte alone, to learn what the file is: the rest goes on from what was kept.
      expect(again.ranges.filter((range) => range?.startsWith('bytes=0-'))).toEqual(['bytes=0-0']);
    });

    it('keeps its pieces when its playlist reads wrong at its new address too', async () => {
      const { site, picture, sound } = await streamOf(THREE_PIECES);
      const single = await host({ body: await fixture('picture.mp4') });
      const one = format(single.url, { acodec: 'mp4a.40.2', height: 32 });
      const downloads = await open({
        pageReader: reader(() => ({ title: 'Broken', formats: [one, sound, picture] })),
      });
      const [added] = downloads.add({ urls: [site.url] });
      await until(threeKept);
      await downloads.pause(added!.id);
      stream?.release();
      const file = join(folder.path, 'stream', 'picture.m3u8');
      const whole = await readFile(file, 'utf8');
      await writeFile(file, '<!doctype html><title>Wrong for a moment</title>');

      downloads.resume(added!.id);
      await until(() => !isUnderWay(downloads, added!.id));
      expect(downloads.find(added!.id).failure).toBe(PageFailure.Unreadable);
      expect(await threeKept()).toBe(true);

      await writeFile(file, whole);
      downloads.resume(added!.id);
      await until(() => !isUnderWay(downloads, added!.id));
      expect(downloads.find(added!.id)).toMatchObject({ failure: null, media: { height: 64 } });
    });

    it('reads the page again when a playlist it kept has expired into a page of the web, and keeps its pieces', async () => {
      const { site, picture, sound } = await streamOf(THREE_PIECES);
      const root = join(folder.path, 'stream');
      const single = await host({ body: await fixture('picture.mp4') });
      const one = format(single.url, { acodec: 'mp4a.40.2', height: 32 });
      let at = '';
      const signedAt = (media: PageFormat, formatId: string) => ({
        ...media,
        url: media.url.replace(/([^/]+)$/, `${at}$1`),
        formatId,
      });
      const pageReader = reader(() => ({
        title: 'Expired',
        formats: [one, signedAt(sound, 'sound'), signedAt(picture, 'picture')],
      }));
      const first = await open({ pageReader });
      const [added] = first.add({ urls: [site.url] });
      await until(threeKept);
      await first.pause(added!.id);
      stream?.release();
      const kept = first.find(added!.id).downloadedBytes;
      await first.close();
      manager = undefined;

      at = 'again/';
      await writeApartStream(join(root, 'again'));
      await writeFile(join(root, 'picture.m3u8'), '<!doctype html><title>Expired</title>');
      const downloads = await open({ pageReader });
      const seen: number[] = [];
      downloads.resume(added!.id);
      await until(() => {
        if (isUnderWay(downloads, added!.id)) {
          seen.push(downloads.find(added!.id).downloadedBytes);
        }
        return !isUnderWay(downloads, added!.id);
      });

      expect(downloads.find(added!.id)).toMatchObject({ failure: null, media: { height: 64 } });
      expect(kept).toBeGreaterThan(0);
      expect(Math.min(...seen)).toBeGreaterThanOrEqual(kept);
    });

    it('leaves nothing when it is removed on its way', async () => {
      const { site, picture, sound } = await streamOf(THREE_PIECES);
      const downloads = await open({
        pageReader: reader(() => ({ title: 'Removed', formats: [sound, picture] })),
      });
      const [added] = downloads.add({ urls: [site.url] });
      await until(threeKept);

      await downloads.remove(added!.id);

      expect(await readdir(downloadsFolder())).toEqual([]);
    });
  });

  it('loads a state written before #241 with no join refused, and keeps one that was', async () => {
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
    expect(record.joinRefused).toBe(false);

    delete record.joinRefused;
    await writeFile(stateFile, JSON.stringify(state));
    expect((await new JsonStateStore(stateFile).load())?.downloads[0]?.joinRefused).toBe(false);

    record.joinRefused = true;
    await writeFile(stateFile, JSON.stringify(state));
    expect((await new JsonStateStore(stateFile).load())?.downloads[0]?.joinRefused).toBe(true);
  });

  it('removes the picture and the sound with a download that is removed before it ends', async () => {
    const site = await host({ body: page, contentType: 'text/html' });
    const picture = await host({
      body: Buffer.concat([
        await fixture('picture.mp4'),
        Buffer.from(boxOf('free', new Uint8Array(2 * 1024 * 1024))),
      ]),
      chunkBytes: 16 * 1024,
      ...HELD,
    });
    const sound = await host({ body: await fixture('sound.m4a') });
    const downloads = await open({
      pageReader: reader(() => ({
        title: 'Removed',
        formats: [pictureAt(picture.url), soundAt(sound.url)],
      })),
    });

    const [added] = downloads.add({ urls: [site.url] });
    await until(() => downloads.find(added!.id).downloadedBytes > 0);
    await downloads.remove(added!.id);

    expect(await readdir(downloadsFolder())).toEqual([]);
  });

  it('removes the picture and the sound when the page, read again, gives one file instead', async () => {
    // The sound's host refuses its bytes: the pair fails on the way, not at the join.
    const { site, picture, sound } = await pairOf('picture.mp4', 'sound.m4a', {
      refusesRanges: 404,
    });
    const single = await host({ body: await fixture('picture.mp4') });
    let apart = true;
    const downloads = await open({
      pageReader: reader(() => ({
        title: 'Changed',
        formats: apart
          ? [pictureAt(picture.url), soundAt(sound.url)]
          : [format(single.url, { acodec: 'mp4a.40.2' })],
      })),
    });
    const [added] = downloads.add({ urls: [site.url] });
    await until(() => statusOf(downloads, added!.id) === DownloadStatus.Failed);
    // Kept for a retry: the bytes are there.
    expect(await readdir(downloadsFolder())).toContain('Changed.mp4.scia.picture');

    apart = false;
    downloads.resume(added!.id);
    await until(() => statusOf(downloads, added!.id) === DownloadStatus.Completed);

    expect(await readdir(downloadsFolder())).toEqual(['Changed.mp4']);
  });

  it('chooses the pair again at a retry after the disk failed at the join, not the files (#241)', async () => {
    const site = await host({ body: page, contentType: 'text/html' });
    const picture = await host({ body: await fixture('picture.mp4') });
    const sound = await host({
      body: await fixture('sound.m4a'),
      chunkBytes: 256,
      chunkDelayMs: 50,
    });
    const single = await host({ body: await fixture('picture.mp4') });
    const downloads = await open({
      pageReader: reader(() => ({
        title: 'Disk',
        formats: [
          format(single.url, { acodec: 'mp4a.40.2', height: 32 }),
          pictureAt(picture.url),
          soundAt(sound.url),
        ],
      })),
    });
    const [added] = downloads.add({ urls: [site.url] });
    // Named once its bytes come: the part file's name is final.
    await until(() => downloads.find(added!.id).downloadedBytes > 0);
    expect(downloads.find(added!.id).fileName).toBe('Disk.mp4');
    // A folder where the joined mp4 is to be written: the disk refuses the join, the files do not.
    const partPath = join(downloadsFolder(), 'Disk.mp4.scia');
    await mkdir(partPath, { recursive: true });
    await until(() => statusOf(downloads, added!.id) === DownloadStatus.Failed);
    expect(downloads.find(added!.id).failure).toBe(DownloadFailure.Disk);

    await rm(partPath, { recursive: true });
    downloads.resume(added!.id);
    await until(() => statusOf(downloads, added!.id) === DownloadStatus.Completed);

    expect(downloads.find(added!.id).media).toEqual({ ext: 'mp4', height: 64 });
    expect(handlersOf(await readFile(join(downloadsFolder(), 'Disk.mp4')))).toEqual([
      'vide',
      'soun',
    ]);
  });

  // What YouTube does at times (#577): the address answers its first byte, and refuses the rest.
  it('reads the page again when the address of its sound is refused, and keeps the picture it has', async () => {
    const site = await host({ body: page, contentType: 'text/html' });
    const picture = await host({ body: await fixture('picture.mp4') });
    const refusing = await host({ body: await fixture('sound.m4a'), refusesRanges: 403 });
    const sound = await host({ body: await fixture('sound.m4a') });
    let reads = 0;
    const downloads = await open({
      pageReader: reader(() => {
        reads += 1;
        return {
          title: 'Refused once',
          formats: [pictureAt(picture.url), soundAt(reads === 1 ? refusing.url : sound.url)],
        };
      }),
    });

    const [added] = downloads.add({ urls: [site.url] });
    await until(() => statusOf(downloads, added!.id) === DownloadStatus.Completed);

    expect(reads).toBe(2);
    const asked = picture.asked.filter(({ range }) => range !== 'bytes=0-0');
    expect(new Set(asked.map(({ range }) => range)).size).toBe(asked.length);
    expect(handlersOf(await readFile(join(downloadsFolder(), 'Refused once.mp4')))).toEqual([
      'vide',
      'soun',
    ]);
  });

  it('chooses the pair again at a retry after a failure on the way, not at the join (#241)', async () => {
    const site = await host({ body: page, contentType: 'text/html' });
    const picture = await host({ body: await fixture('picture.mp4') });
    const refused = await host({ body: await fixture('sound.m4a'), refusesRanges: 404 });
    const sound = await host({ body: await fixture('sound.m4a') });
    const single = await host({ body: await fixture('picture.mp4') });
    let soundUrl = refused.url;
    const downloads = await open({
      pageReader: reader(() => ({
        title: 'Again',
        formats: [
          format(single.url, { acodec: 'mp4a.40.2', height: 32 }),
          pictureAt(picture.url),
          soundAt(soundUrl),
        ],
      })),
    });
    const [added] = downloads.add({ urls: [site.url] });
    await until(() => statusOf(downloads, added!.id) === DownloadStatus.Failed);
    expect(downloads.find(added!.id).failure).not.toBe(PageFailure.NotJoined);

    soundUrl = sound.url;
    downloads.resume(added!.id);
    await until(() => statusOf(downloads, added!.id) === DownloadStatus.Completed);

    expect(downloads.find(added!.id).media).toEqual({ ext: 'mp4', height: 64 });
    expect(handlersOf(await readFile(join(downloadsFolder(), 'Again.mp4')))).toEqual([
      'vide',
      'soun',
    ]);
  });

  // What a download keeps beside its name while it runs: its part file, a stream's pieces, a pair's
  // picture and sound.
  it.each(['.scia', '.scia.pieces', '.scia.picture', '.scia.sound'])(
    'never names a download after a file that stands where its %s will',
    async (suffix) => {
      // A host once named a file after what a download keeps beside its name while it runs.
      await mkdir(downloadsFolder(), { recursive: true });
      const theirs = Buffer.from('a finished file of someone else');
      await writeFile(join(downloadsFolder(), `clip.mp4${suffix}`), theirs);
      const { site, picture, sound } = await pairOf('picture.mp4', 'sound.m4a');
      const downloads = await open({
        pageReader: reader(() => ({
          title: 'clip',
          formats: [pictureAt(picture.url), soundAt(sound.url)],
        })),
      });

      const [added] = downloads.add({ urls: [site.url] });
      await until(() => statusOf(downloads, added!.id) === DownloadStatus.Completed);

      expect(downloads.find(added!.id).fileName).toBe('clip (1).mp4');
      expect(await readFile(join(downloadsFolder(), `clip.mp4${suffix}`))).toEqual(theirs);
    },
  );

  it("never gives a file the name of a pair's picture while the pair is fetched", async () => {
    const site = await host({ body: page, contentType: 'text/html' });
    const picture = await host({
      body: Buffer.concat([
        await fixture('picture.mp4'),
        Buffer.from(boxOf('free', new Uint8Array(2 * 1024 * 1024))),
      ]),
      chunkBytes: 16 * 1024,
      ...HELD,
    });
    const sound = await host({ body: await fixture('sound.m4a') });
    const named = await host({ body: Buffer.from('a file'), fileName: 'clip.mp4.scia.picture' });
    const downloads = await open({
      pageReader: reader(() => ({
        title: 'clip',
        formats: [pictureAt(picture.url), soundAt(sound.url)],
      })),
    });
    const [pair] = downloads.add({ urls: [site.url] });
    await until(() => downloads.find(pair!.id).downloadedBytes > 0);

    const [file] = downloads.add({ urls: [named.url] });
    await until(() => statusOf(downloads, file!.id) === DownloadStatus.Completed);
    picture.release();
    await until(() => statusOf(downloads, pair!.id) === DownloadStatus.Completed, 30_000);

    expect(downloads.find(file!.id).fileName).not.toBe('clip.mp4.scia.picture');
    expect(handlersOf(await readFile(join(downloadsFolder(), 'clip.mp4')))).toEqual([
      'vide',
      'soun',
    ]);
  }, 60_000);

  it("never says the sound's address in an answer or in the log", async () => {
    const { site, picture, sound } = await pairOf('picture.mp4', 'sound.m4a', { status: 403 });
    const secret = `${sound.url}?token=sound-secret-0000`;
    const lines: string[] = [];
    const record = (event: string, details?: object) => {
      lines.push(JSON.stringify({ event, ...details }));
    };
    const downloads = await open({
      pageReader: reader(() => ({
        title: 'Secret',
        formats: [pictureAt(picture.url), soundAt(secret)],
      })),
      logger: { info: record, warn: record, error: record },
    });

    const [added] = downloads.add({ urls: [site.url] });
    await until(() => statusOf(downloads, added!.id) === DownloadStatus.Failed);

    expect(lines.length).toBeGreaterThan(0);
    expect(lines.join('\n')).not.toContain('sound-secret-0000');
    expect(JSON.stringify(downloads.snapshot())).not.toContain('sound-secret-0000');
  });
});
