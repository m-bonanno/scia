import { randomBytes } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { SessionCookie } from '@scia/contracts';
import { DownloadFailure, DownloadStatus } from '@scia/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { VisitorCookie } from './cookies.ts';
import { DownloadManager, type ManagerDeps } from './download-manager.ts';
import { HttpSource } from './http-source.ts';
import type { PageFormat } from './media-choice.ts';
import { joinIntoMp4 } from './mp4-join.ts';
import type { PageReader } from './page-reader.ts';
import { JsonStateStore } from './state-store.ts';
import { writeApartStream } from './testing/apart-stream.ts';
import { type FolderServer, startFolderServer } from './testing/folder-server.ts';
import { lasting } from './testing/lasting.ts';
import {
  type RangeServer,
  type RangeServerOptions,
  startRangeServer,
} from './testing/range-server.ts';
import { recordingLogger, scratchFolder, silentLogger, until } from './testing/scratch.ts';
import { YtDlp } from './yt-dlp.ts';

const FAKE_YT_DLP = join(import.meta.dirname, 'testing', 'fake-yt-dlp.mjs');
const PAIR = join(import.meta.dirname, 'testing', 'pair');
const FMP4 = join(import.meta.dirname, 'testing', 'hls', 'fmp4');
const page = Buffer.from('<!doctype html><title>A video</title><video src="/x"></video>');
const video = randomBytes(3 * 1024 * 1024 + 11);

// A body its host sends half a MiB of on each connection, then holds until the spec lets it go.
const HELD = { holdAfterBytes: 512 * 1024 } as const;

// As yt-dlp writes them; the hosts here speak http, and none is `Secure`.
const named = (cookie: string, { domain = '127.0.0.1', path = '/' } = {}) =>
  `${cookie}; Domain=${domain}; Path=${path}`;
const VISITOR = 'spec-visitor=spec-visitor-0000';
const RENEWED = 'spec-visitor=spec-renewed-1111';

// One format as yt-dlp answers it.
const formatAt = (url: string, overrides: Record<string, unknown> = {}) => ({
  url,
  protocol: 'http',
  ext: 'mp4',
  vcodec: 'avc1.42c00a',
  acodec: 'mp4a.40.2',
  height: 64,
  ...overrides,
});
const pictureAt = (url: string, overrides: Record<string, unknown> = {}) =>
  formatAt(url, { acodec: 'none', ...overrides });
const soundAt = (url: string, overrides: Record<string, unknown> = {}) =>
  formatAt(url, { ext: 'm4a', vcodec: 'none', acodec: 'aac', height: null, ...overrides });

const onLocalhost = (url: string) => url.replace('127.0.0.1', 'localhost');
const cookiesOf = ({ asked }: RangeServer) => new Set(asked.map(({ cookie }) => cookie));
const fragmentsOf = (bytes: Buffer) => bytes.subarray(bytes.indexOf('moof') - 4);

describe("DownloadManager and a visitor's cookies (#882)", () => {
  const source = new HttpSource('scia-test');
  let folder: Awaited<ReturnType<typeof scratchFolder>>;
  let closing: (() => Promise<void>)[];
  let manager: DownloadManager | undefined;
  let site: RangeServer;

  beforeEach(async () => {
    folder = await scratchFolder();
    closing = [];
    site = await host({ body: page, contentType: 'text/html' });
  });
  afterEach(async () => {
    await closeManager();
    await Promise.all(closing.map((close) => close()));
    await folder.remove();
  });

  async function closeManager() {
    await manager?.close();
    manager = undefined;
  }
  async function host(options: Partial<RangeServerOptions> & { body: Buffer }) {
    const server = await startRangeServer(options);
    closing.push(() => server.close());
    return server;
  }
  async function folderHost(
    options: Parameters<typeof startFolderServer>[0],
  ): Promise<FolderServer> {
    const server = await startFolderServer(options);
    closing.push(() => server.close());
    return server;
  }
  // The real adapter over the stand-in for yt-dlp, and how many times the page was read.
  function theReader(session?: readonly SessionCookie[]) {
    const reads: string[] = [];
    const ytDlp = new YtDlp({
      command: process.execPath,
      prefix: [FAKE_YT_DLP, join(folder.path, 'given.json')],
      timeoutMs: 30_000,
      tempDir: join(folder.path, 'temp'),
      runPrefix: 'scia-yt-dlp-spec-',
      logger: silentLogger,
    });
    const pageReader: PageReader = {
      read: (url, signal) => {
        reads.push(url);
        return ytDlp.read(url, signal, session);
      },
      readTitle: () => Promise.resolve(undefined),
    };
    return { pageReader, reads };
  }
  const answers = (...formats: Record<string, unknown>[]) =>
    writeFile(join(folder.path, 'given.json.answer'), JSON.stringify({ title: 'Signed', formats }));
  async function open(overrides: Partial<ManagerDeps> = {}) {
    manager = await DownloadManager.open({
      source,
      store: new JsonStateStore(join(folder.path, 'data', 'state.json')),
      defaultDirectory: join(folder.path, 'downloads'),
      logger: silentLogger,
      retryDelayMs: () => 1,
      ...overrides,
    });
    return manager;
  }
  const add = (downloads: DownloadManager, path = '/answers') => {
    const [added] = downloads.add({ urls: [new URL(path, site.url).href] });
    return added!.id;
  };
  const ends = (downloads: DownloadManager, id: string, status: DownloadStatus) =>
    until(() => downloads.find(id).status === status);
  const made = () => readFile(join(folder.path, 'downloads', 'Signed.mp4'));
  const keptState = () => readFile(join(folder.path, 'data', 'state.json'), 'utf8');

  it('sends them with every request of a file, never with one of its page, nor the one of its headers', async () => {
    const files = await host({ body: video, accepts: (_, cookie) => cookie === VISITOR });
    await answers(
      formatAt(files.url, {
        cookies: named(VISITOR),
        http_headers: { Cookie: 'spec-header=0000' },
      }),
    );
    const { pageReader, reads } = theReader();
    const downloads = await open({ pageReader });

    const id = add(downloads);
    await ends(downloads, id, DownloadStatus.Completed);

    expect(Buffer.compare(await made(), video)).toBe(0);
    expect(cookiesOf(files)).toEqual(new Set([VISITOR]));
    expect(site.asked.length).toBeGreaterThan(0);
    expect(cookiesOf(site)).toEqual(new Set([undefined]));
    expect(reads).toHaveLength(1);
  });

  it('sends the hosts of a picture and of its sound each its own', async () => {
    const [ofPicture, ofSound] = ['spec-picture=0000', 'spec-sound=1111'];
    const picture = await host({
      body: await readFile(join(PAIR, 'picture.mp4')),
      accepts: (_, cookie) => cookie === ofPicture,
    });
    const sound = await host({
      body: await readFile(join(PAIR, 'sound.m4a')),
      accepts: (_, cookie) => cookie === ofSound,
    });
    await answers(
      pictureAt(picture.url, { cookies: named(ofPicture) }),
      soundAt(sound.url, { cookies: named(ofSound) }),
    );
    const downloads = await open(theReader());

    await ends(downloads, add(downloads), DownloadStatus.Completed);

    expect(cookiesOf(picture)).toEqual(new Set([ofPicture]));
    expect(cookiesOf(sound)).toEqual(new Set([ofSound]));
  });

  it('makes the mp4 of an encrypted stream whose playlists and key are refused without them', async () => {
    const root = join(folder.path, 'site');
    await writeApartStream(root, { key: Buffer.from('000102030405060708090a0b0c0d0e0f', 'hex') });
    const stream = await folderHost({
      root,
      cookie: (path) => (/\.(m3u8|bin)$/.test(path) ? VISITOR : undefined),
    });
    const inPlaylist = { protocol: 'm3u8_native', ext: 'mp4', cookies: named(VISITOR) };
    await answers(
      pictureAt(`${stream.url}/picture.m3u8`, inPlaylist),
      soundAt(`${stream.url}/sound.m3u8`, inPlaylist),
    );
    const downloads = await open(theReader());

    await ends(downloads, add(downloads), DownloadStatus.Completed);

    const joined = join(folder.path, 'joined.mp4');
    await joinIntoMp4(
      join(PAIR, 'picture-fragmented.mp4'),
      join(PAIR, 'sound-fragmented.m4a'),
      joined,
      new AbortController().signal,
    );
    expect(Buffer.compare(fragmentsOf(await made()), fragmentsOf(await readFile(joined)))).toBe(0);
    expect(stream.asked).toContain('/key.bin');
  });

  it("sends those a reader of yt-dlp added as it does the site's own", async () => {
    const files = await host({ body: video });
    const added = ['country=US', 'age_verified=1'];
    await answers(
      formatAt(onLocalhost(files.url), {
        cookies: added.map((cookie) => named(cookie, { domain: '.localhost' })).join('; '),
      }),
    );
    const downloads = await open(theReader());

    await ends(downloads, add(downloads), DownloadStatus.Completed);

    expect(cookiesOf(files)).toEqual(new Set([added.join('; ')]));
  });

  it('sends each as the site set it, and leaves out alone one no header holds', async () => {
    const files = await host({ body: video });
    const written = ['a="YWJj=="', 'b="a/b"', 'c="1\\0542"', 'd="\\"q\\""', 's[a]=spec-0000'];
    await answers(
      formatAt(files.url, {
        cookies: [...written, 'bad="x\\012y"'].map((cookie) => named(cookie)).join('; '),
      }),
    );
    const downloads = await open(theReader());

    await ends(downloads, add(downloads), DownloadStatus.Completed);

    expect(cookiesOf(files)).toEqual(new Set(['a=YWJj==; b=a/b; c=1,2; d="q"; s[a]=spec-0000']));
    expect(Buffer.compare(await made(), video)).toBe(0);
  });

  it.each([
    ['of another host', named(VISITOR, { domain: 'localhost' })],
    ['that are a number', 7],
    ['that are an empty text', ''],
    ['with no Domain', `${VISITOR}; Path=/`],
    ['with a line break', named('spec-visitor=0000\r\nx-spec: 0000')],
  ])('sends none %s, and the file ends whole', async (_what, cookies) => {
    const files = await host({ body: video });
    await answers(formatAt(files.url, { cookies }));
    const downloads = await open(theReader());

    await ends(downloads, add(downloads), DownloadStatus.Completed);

    expect(cookiesOf(files)).toEqual(new Set([undefined]));
    expect(Buffer.compare(await made(), video)).toBe(0);
  });

  it.each([
    ['takes the file', undefined, DownloadStatus.Completed],
    ['is refused it', 403, DownloadStatus.Failed],
  ] as const)('sends none after a read with a session, and %s', async (_what, status, ended) => {
    const files = await host({ body: video, ...(status && { status }) });
    await answers(formatAt(files.url, { cookies: named('sessionid=spec-session-0000') }));
    const session: SessionCookie = {
      name: 'sessionid',
      value: 'spec-session-0000',
      domain: '127.0.0.1',
      path: '/',
      secure: false,
      httpOnly: true,
      hostOnly: true,
      expires: null,
    };
    const downloads = await open(theReader([session]));

    await ends(downloads, add(downloads, '/answers-signed-in'), ended);

    expect(files.asked.length).toBeGreaterThan(0);
    expect(cookiesOf(files)).toEqual(new Set([undefined]));
  });

  it('goes on after a restart with those it kept, its page read once in all', async () => {
    const files = await host({
      body: video,
      ...HELD,
      accepts: (_, cookie) => cookie === VISITOR,
    });
    await answers(formatAt(files.url, { cookies: named(VISITOR) }));
    const { pageReader, reads } = theReader();
    const first = await open({ pageReader });
    const id = add(first);
    await until(() => first.find(id).downloadedBytes > 0);
    await first.pause(id);
    await closeManager();
    const askedBefore = files.asked.length;
    files.release();

    const again = await open({ pageReader });
    again.resume(id);
    await ends(again, id, DownloadStatus.Completed);

    expect(Buffer.compare(await made(), video)).toBe(0);
    expect(reads).toHaveLength(1);
    const after = files.asked.slice(askedBefore);
    expect(after.length).toBeGreaterThan(0);
    expect(new Set(after.map(({ cookie }) => cookie))).toEqual(new Set([VISITOR]));
  });

  it('reads the page once more when the host takes them no longer, and keeps the pieces it has', async () => {
    let accepted = VISITOR;
    // The playlist and one piece, then nothing until it is let go.
    const stream = await folderHost({ root: FMP4, holdAfter: 2, cookie: () => accepted });
    const offered = (cookie: string) =>
      answers(
        formatAt(`${stream.url}/index.m3u8`, {
          protocol: 'm3u8_native',
          format_id: '720p',
          cookies: named(cookie),
        }),
      );
    await offered(VISITOR);
    const { pageReader, reads } = theReader();
    const downloads = await open({ pageReader });
    const id = add(downloads);
    await until(() =>
      (downloads.find(id).timeline?.segments ?? []).some((piece) => piece.downloaded > 0),
    );
    await downloads.pause(id);
    const [, whole] = stream.asked;
    const askedBefore = stream.asked.length;

    accepted = RENEWED;
    await offered(RENEWED);
    stream.release();
    downloads.resume(id);
    await ends(downloads, id, DownloadStatus.Completed);

    expect(reads).toHaveLength(2);
    expect(whole).toMatch(/\.m4s$/);
    expect(stream.asked.slice(askedBefore)).not.toContain(whole);
    const parts = await Promise.all(
      ['init.mp4', 'segment0.m4s', 'segment1.m4s', 'segment2.m4s'].map((name) =>
        readFile(join(FMP4, name)),
      ),
    );
    expect(Buffer.compare(await made(), lasting(Buffer.concat(parts), 3))).toBe(0);
  });

  it.each([
    ['succeeds', undefined, DownloadStatus.Completed],
    ['is refused', 403, DownloadStatus.Failed],
    ['is not there', 404, DownloadStatus.Failed],
  ] as const)(
    'says neither name nor value in an answer or in the log of a download that %s',
    async (_what, status, ended) => {
      const secret = 'spec-visitor-name=spec-visitor-value';
      const files = await host({
        body: video,
        ...HELD,
        ...(status && { status }),
      });
      await answers(formatAt(files.url, { cookies: named(secret) }));
      const logger = recordingLogger();
      const said: string[] = [];
      const downloads = await open({ ...theReader(), logger });
      const id = add(downloads);
      if (status === undefined) await until(() => downloads.find(id).downloadedBytes > 0);
      said.push(JSON.stringify(downloads.snapshot()));
      files.release();
      await ends(downloads, id, ended);
      said.push(JSON.stringify(downloads.snapshot()));

      expect(cookiesOf(files)).toEqual(new Set([secret]));
      expect(logger.lines.some((line) => line.includes('download_failed'))).toBe(
        ended === DownloadStatus.Failed,
      );
      expect([...said, ...logger.lines].join('\n')).not.toMatch(/spec-visitor-(name|value)/);
    },
  );

  describe('kept while the download is unfinished, and no longer', () => {
    // The value, wherever in the state it may be.
    const isKept = async (value = 'spec-visitor-0000') => (await keptState()).includes(value);

    it('is in the state of a paused download, and gone from it once it is finished', async () => {
      const files = await host({ body: video, ...HELD });
      await answers(formatAt(files.url, { cookies: named(VISITOR) }));
      const { pageReader } = theReader();
      const first = await open({ pageReader });
      const id = add(first);
      await until(() => first.find(id).downloadedBytes > 0);
      await first.pause(id);
      await closeManager();
      expect(await isKept()).toBe(true);

      files.release();
      const again = await open({ pageReader });
      again.resume(id);
      await ends(again, id, DownloadStatus.Completed);
      expect(again.find(id).media).toEqual({ ext: 'mp4', height: 64 });
      await closeManager();
      expect(await isKept()).toBe(false);
    });

    it('is gone from the state of a removed download', async () => {
      const files = await host({ body: video, ...HELD });
      await answers(formatAt(files.url, { cookies: named(VISITOR) }));
      const downloads = await open(theReader());
      const id = add(downloads);
      await until(() => downloads.find(id).downloadedBytes > 0);
      await downloads.remove(id);
      await closeManager();

      expect(await isKept()).toBe(false);
    });

    it('is gone once a download has failed, and Retry reads the page for others', async () => {
      const files = await host({
        body: video,
        accepts: (_, cookie) => cookie === RENEWED,
      });
      const missing = await host({ body: video, status: 404 });
      await answers(formatAt(missing.url, { cookies: named(VISITOR) }));
      const { pageReader, reads } = theReader();
      const first = await open({ pageReader });
      const id = add(first);
      await ends(first, id, DownloadStatus.Failed);
      expect(first.find(id).failure).toBe(DownloadFailure.HttpStatus);
      await closeManager();
      expect(await isKept()).toBe(false);

      const readBefore = reads.length;
      await answers(formatAt(files.url, { cookies: named(RENEWED) }));
      const again = await open({ pageReader });
      again.retryMany([id]);
      await ends(again, id, DownloadStatus.Completed);

      expect(reads).toHaveLength(readBefore + 1);
      expect(cookiesOf(files)).toEqual(new Set([RENEWED]));
      expect(Buffer.compare(await made(), video)).toBe(0);
    });

    it.each([
      ['a pair', false],
      ['a stream with its sound apart', true],
    ])("takes away the sound's of %s too", async (_what, isStream) => {
      const root = join(folder.path, 'site');
      await writeApartStream(root);
      const [ofPicture, ofSound] = ['spec-picture=spec-picture-0000', 'spec-sound=spec-sound-1111'];
      const stream = await folderHost({ root, holdAfter: 0 });
      const files = isStream
        ? ['picture.m3u8', 'sound.m3u8']
        : ['picture-fragmented.mp4', 'sound-fragmented.m4a'];
      const how = isStream ? { protocol: 'm3u8_native', ext: 'mp4' } : {};
      await answers(
        pictureAt(`${stream.url}/${files[0]!}`, { ...how, cookies: named(ofPicture) }),
        soundAt(`${stream.url}/${files[1]!}`, { ...how, cookies: named(ofSound) }),
      );
      const { pageReader } = theReader();
      const first = await open({ pageReader });
      const id = add(first);
      await until(() => stream.asked.length > 0);
      await first.pause(id);
      await closeManager();
      expect(await isKept('spec-picture-0000')).toBe(true);
      expect(await isKept('spec-sound-1111')).toBe(true);

      stream.release();
      const again = await open({ pageReader });
      again.resume(id);
      await ends(again, id, DownloadStatus.Completed);
      await closeManager();
      expect(await isKept('spec-picture-0000')).toBe(false);
      expect(await isKept('spec-sound-1111')).toBe(false);
    });

    it('reads a post again at the Retry of a refused item alone, and sends what it says then', async () => {
      const cookieOf = (value: string): VisitorCookie[] => [
        {
          name: 'spec-visitor',
          value,
          domain: '127.0.0.1',
          path: '/',
          secure: false,
          hostOnly: true,
          expires: null,
        },
      ];
      const refusing = await host({ body: video, accepts: (_, cookie) => cookie === RENEWED });
      const taking = await host({ body: video });
      let value = 'spec-visitor-0000';
      const reads: string[] = [];
      const itemOf = (id: string, place: number, url: string) => {
        const format: PageFormat = {
          url,
          protocol: 'http',
          ext: 'mp4',
          vcodec: 'avc1',
          acodec: 'mp4a',
          height: 64,
          hasDrm: false,
          headers: {},
          cookies: cookieOf(value),
          bitrate: null,
          languagePreference: null,
          requestBytes: null,
        };
        return { id, place, media: { title: undefined, formats: [format] } };
      };
      const pageReader: PageReader = {
        read: (url) => {
          reads.push(url);
          return Promise.resolve({
            title: 'A post',
            items: [itemOf('one', 1, refusing.url), itemOf('two', 2, taking.url)],
          });
        },
        readTitle: () => Promise.resolve(undefined),
      };
      const downloads = await open({ pageReader });
      add(downloads);
      const statuses = () => downloads.snapshot().downloads.map(({ status }) => status);
      const ended: DownloadStatus[] = [DownloadStatus.Failed, DownloadStatus.Completed];
      await until(
        () => statuses().length === 2 && statuses().every((status) => ended.includes(status)),
      );
      expect(statuses().toSorted()).toEqual(ended.toSorted());
      expect(reads).toHaveLength(1);

      value = 'spec-renewed-1111';
      const failed = downloads
        .snapshot()
        .downloads.find(({ status }) => status === DownloadStatus.Failed)!;
      downloads.retryMany([failed.id]);
      await ends(downloads, failed.id, DownloadStatus.Completed);

      expect(reads).toHaveLength(2);
      expect(refusing.asked.at(-1)?.cookie).toBe(RENEWED);
      expect(await readdir(join(folder.path, 'downloads', 'A post'))).toHaveLength(2);
    });
  });
});
