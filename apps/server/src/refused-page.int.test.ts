import { randomBytes } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:https';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DownloadFailure, DownloadStatus, PageFailure, WaitCause } from '@scia/core';
import { afterAll, afterEach, beforeEach, describe, expect, it, onTestFinished } from 'vitest';
import { DownloadManager, type ManagerDeps } from './download-manager.ts';
import { HttpSource } from './http-source.ts';
import { InstagramStories } from './instagram-stories.ts';
import { LinkedInPosts } from './linkedin-posts.ts';
import { PageError, type PageFormat } from './media-choice.ts';
import type { PageMedia, PagePost, PageReader } from './page-reader.ts';
import { SessionReader } from './session-reader.ts';
import { JsonStateStore } from './state-store.ts';
import {
  type RangeServer,
  type RangeServerOptions,
  startRangeServer,
} from './testing/range-server.ts';
import { recordingLogger, scratchFolder, until } from './testing/scratch.ts';
import { selfSigned } from './testing/self-signed.ts';
import { YtDlp, type YtDlpOptions } from './yt-dlp.ts';

const FAKE = fileURLToPath(new URL('./testing/fake-yt-dlp.mjs', import.meta.url));
const MIB = 1024 * 1024;
const video = randomBytes(MIB + 5);
const file = randomBytes(300 * 1024 + 7);
const page = Buffer.from('<!doctype html><title>A page</title>');
const hostSays = (failureStatus: number) => ({
  status: DownloadStatus.Failed,
  failure: DownloadFailure.HttpStatus,
  failureStatus,
});

const formatAt = (url: string): PageFormat => ({
  url,
  protocol: 'http',
  ext: 'mp4',
  vcodec: 'avc1',
  acodec: 'mp4a',
  height: 720,
  hasDrm: false,
  headers: {},
  bitrate: null,
  languagePreference: null,
  requestBytes: null,
});
const playing = (url: string): PageMedia => ({ title: 'A film', formats: [formatAt(url)] });
const failing = (failure: PageFailure, options?: ErrorOptions) =>
  Promise.reject(new PageError(failure, 'refused', options));
const nothing = () => Promise.resolve(undefined);

describe('a page whose site refuses Scia (#869)', () => {
  const source = new HttpSource('scia-test');
  let folder: Awaited<ReturnType<typeof scratchFolder>>;
  let hosts: RangeServer[];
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
    await Promise.all(hosts.map((each) => each.close()));
    await folder.remove();
  });
  afterAll(() => {
    source.close();
  });

  async function host(options: Partial<RangeServerOptions> = {}): Promise<RangeServer> {
    const server = await startRangeServer({ body: file, ...options });
    hosts.push(server);
    return server;
  }
  async function open(overrides: Partial<ManagerDeps> = {}): Promise<DownloadManager> {
    manager = await DownloadManager.open({
      source,
      store: new JsonStateStore(join(folder.path, 'data', 'state.json')),
      defaultDirectory: join(folder.path, 'downloads'),
      logger,
      retryDelayMs: () => 1,
      ...overrides,
    });
    return manager;
  }
  // A reader that notes each page it is asked, and what the last answer is once the others are out.
  function aReader(...answers: ((url: string) => Promise<PageMedia | PagePost | undefined>)[]) {
    const asked: string[] = [];
    const reader: PageReader = {
      read: (url) => {
        const answer = answers[Math.min(asked.length, answers.length - 1)];
        asked.push(url);
        return answer!(url);
      },
      readTitle: () => Promise.resolve(undefined),
    };
    return { reader, asked };
  }
  // The real adapter over a process that answers as yt-dlp does.
  function aYtDlp(options: Partial<YtDlpOptions> = {}) {
    const ytDlp = new YtDlp({
      command: process.execPath,
      prefix: [FAKE, join(folder.path, 'given.json')],
      timeoutMs: 10_000,
      tempDir: join(folder.path, 'temp'),
      runPrefix: 'scia-spec-',
      logger,
      ...options,
    });
    return aReader((url) => ytDlp.read(url, new AbortController().signal));
  }
  const add = (downloads: DownloadManager, url: string) => downloads.add({ urls: [url] })[0]!.id;
  async function ends(downloads: DownloadManager, id: string) {
    const over: DownloadStatus[] = [DownloadStatus.Completed, DownloadStatus.Failed];
    await until(() => over.includes(downloads.find(id).status));
    return downloads.find(id);
  }
  const saved = (name: string) => readFile(join(folder.path, 'downloads', name));

  const WITHOUT_END = { status: 302, location: '/files/sample.bin' };
  it.each([
    ['403', { status: 403 }],
    ['412', { status: 412 }],
    ['429', { status: 429 }],
    ['a redirect without end', WITHOUT_END],
    ['a redirect to an address that is not a web one', { status: 302, location: 'app://video' }],
  ])('downloads the video its reader finds, past %s', async (_what, refusal) => {
    const site = await host(refusal);
    const files = await host({ body: video });
    const { reader, asked } = aReader(() => Promise.resolve(playing(files.url)));
    const downloads = await open({ pageReader: reader });

    const ended = await ends(downloads, add(downloads, site.url));

    expect(ended).toMatchObject({ status: DownloadStatus.Completed, fileName: 'A film.mp4' });
    expect((await saved('A film.mp4')).equals(video)).toBe(true);
    expect(asked).toEqual([site.url]);
  });

  it('opens a post of several items into its rows', async () => {
    const site = await host({ status: 403 });
    const files = await host({ body: video });
    const post: PagePost = {
      title: 'Two',
      items: [1, 2].map((place) => ({
        id: String(place),
        place,
        media: { title: undefined, formats: [formatAt(files.url)] },
      })),
    };
    const downloads = await open({ pageReader: aReader(() => Promise.resolve(post)).reader });

    add(downloads, site.url);

    await until(() => {
      const rows = downloads.snapshot().downloads;
      return rows.length === 2 && rows.every((row) => row.status === DownloadStatus.Completed);
    });
  });

  it.each([401, 404, 410, 451, 500])('asks nobody about a page refused with %i', async (status) => {
    const site = await host({ status });
    const { reader, asked } = aReader(nothing);
    const downloads = await open({ pageReader: reader });

    expect(await ends(downloads, add(downloads, site.url))).toMatchObject(hostSays(status));
    expect(asked).toEqual([]);
  });

  it('asks nobody about a host that does not answer', async () => {
    const site = await host();
    await site.close();
    const { reader, asked } = aReader(nothing);
    const downloads = await open({ pageReader: reader, waitMs: () => 60_000 });

    const id = add(downloads, site.url);
    await until(() => downloads.find(id).waiting === WaitCause.Host);

    expect(asked).toEqual([]);
  });

  it('asks nobody about a host whose certificate is not valid', async () => {
    const site = createServer(selfSigned(), (_request, response) => response.end('never read'));
    await new Promise<void>((resolve) => site.listen(0, '127.0.0.1', resolve));
    onTestFinished(() => {
      site.close();
    });
    const { reader, asked } = aReader(nothing);
    const downloads = await open({ pageReader: reader });
    const link = `https://127.0.0.1:${String((site.address() as AddressInfo).port)}/watch`;

    expect(await ends(downloads, add(downloads, link))).toMatchObject({
      failure: DownloadFailure.Certificate,
    });
    expect(asked).toEqual([]);
  });

  it('asks about a link that names a file too, and says the answer of its host', async () => {
    const site = await host({ status: 403 });
    const { reader, asked } = aReader(nothing);
    const downloads = await open({ pageReader: reader });
    const link = new URL('film.zip', site.url).href;

    expect(await ends(downloads, add(downloads, link))).toMatchObject(hostSays(403));
    expect(asked).toEqual([link]);
    expect(site.asked).toHaveLength(1);
  });

  describe('that says "too many" (429)', () => {
    it('is asked of the reader before any other attempt', async () => {
      const site = await host({ status: 429 });
      const files = await host({ body: video });
      const before: number[] = [];
      const { reader } = aReader(() => {
        before.push(site.asked.length);
        return Promise.resolve(playing(files.url));
      });
      const downloads = await open({ pageReader: reader });

      await ends(downloads, add(downloads, site.url));

      expect(before).toEqual([1]);
      expect(site.asked).toHaveLength(1);
    });

    it('is asked again as before when the reader finds nothing, and the reader once', async () => {
      const site = await host({ status: 429 });
      const { reader, asked } = aReader(nothing);
      const downloads = await open({ pageReader: reader });

      expect(await ends(downloads, add(downloads, site.url))).toMatchObject(hostSays(429));
      expect(site.asked).toHaveLength(5);
      expect(asked).toHaveLength(1);
    });

    it.each([
      ['a file', {}, file],
      ['a page, read once', { body: page, contentType: 'text/html' }, page],
    ])('downloads what it answers after: %s', async (_what, options, expected) => {
      const site = await host({ ...options, refusals: [429] });
      const { reader, asked } = aReader(nothing);
      const downloads = await open({ pageReader: reader });

      const ended = await ends(downloads, add(downloads, site.url));

      expect((await saved(ended.fileName)).equals(expected)).toBe(true);
      expect(asked).toHaveLength(1);
    });
  });

  it('reads the page once more when its site is busy (#837)', async () => {
    const site = await host({ status: 403 });
    const files = await host({ body: video });
    const { reader, asked } = aReader(
      () => failing(PageFailure.SiteBusy),
      () => Promise.resolve(playing(files.url)),
    );
    const downloads = await open({ pageReader: reader });

    expect(await ends(downloads, add(downloads, site.url))).toMatchObject({
      status: DownloadStatus.Completed,
    });
    expect(asked).toHaveLength(2);
  });

  it('reads the page once more when the address of its video is refused (#577)', async () => {
    const site = await host({ status: 403 });
    const old = await host({ status: 403 });
    const files = await host({ body: video });
    const { reader, asked } = aReader(
      () => Promise.resolve(playing(old.url)),
      () => Promise.resolve(playing(files.url)),
    );
    const downloads = await open({ pageReader: reader });

    expect(await ends(downloads, add(downloads, site.url))).toMatchObject({
      status: DownloadStatus.Completed,
    });
    expect(asked).toHaveLength(2);
  });

  it.each([
    PageFailure.Drm,
    PageFailure.VideoUnavailable,
    PageFailure.Robot,
    PageFailure.SignIn,
    PageFailure.SessionRefused,
    PageFailure.FormatUnsupported,
    PageFailure.Playlist,
    PageFailure.SiteBusy,
  ])('says why when its reader knows: %s', async (failure) => {
    const site = await host({ status: 403 });
    const downloads = await open({ pageReader: aReader(() => failing(failure)).reader });

    expect(await ends(downloads, add(downloads, site.url))).toMatchObject({
      status: DownloadStatus.Failed,
      failure,
    });
  });

  it.each([403, 412, 429])(
    'says the answer of its host, %i, when its reader cannot say why, and asks no more',
    async (status) => {
      const site = await host({ status });
      const { reader, asked } = aReader(() =>
        failing(PageFailure.Unreadable, { cause: 'the words of the reader' }),
      );
      const downloads = await open({ pageReader: reader });

      expect(await ends(downloads, add(downloads, site.url))).toMatchObject(hostSays(status));
      expect(asked).toHaveLength(1);
      expect(site.asked).toHaveLength(1);
      const line = logger.lines.find((each) => each.includes('download_failed'));
      expect(line).toContain('the words of the reader');
      expect(line).not.toContain('127.0.0.1');
    },
  );

  it('says that the session was refused too, with no word of that read in the log', async () => {
    const site = await host({ status: 403 });
    const reader: PageReader = {
      read: (_url, _signal, session) => {
        const error = new PageError(
          session === undefined ? PageFailure.SignIn : PageFailure.Unreadable,
          'refused',
          { cause: session === undefined ? 'sign in' : 'words of the session' },
        );
        error.mendable = session === undefined;
        return Promise.reject(error);
      },
      readTitle: () => Promise.resolve(undefined),
    };
    const lend = () => ({ cookies: [], forgotten: new AbortController().signal });
    const downloads = await open({ pageReader: new SessionReader(reader, { lend }) });

    expect(await ends(downloads, add(downloads, site.url))).toMatchObject({
      failure: PageFailure.SessionRefused,
    });
    expect(logger.lines.join('\n')).not.toContain('words of the session');
  });

  describe('with a yt-dlp that says nothing', () => {
    const silent = {
      'cannot be started': () => aYtDlp({ command: join(folder.path, 'not-there') }),
      'ends with no word of its own': () => aYtDlp(),
      'runs out of its time': () => aYtDlp({ timeoutMs: 700 }),
      'has no folder for its run': () => aYtDlp({ tempDir: join(folder.path, 'a-file', 'temp') }),
    };
    const linkOf = (site: RangeServer, what: keyof typeof silent) =>
      `${site.url}?x=${what === 'runs out of its time' ? '/slow' : '/crash'}`;
    const whats = Object.keys(silent) as (keyof typeof silent)[];
    beforeEach(() => writeFile(join(folder.path, 'a-file'), ''));

    it.each(whats)('goes on asking the host, with one that %s', async (what) => {
      const site = await host({ refusals: [429] });
      const { reader, asked } = silent[what]();
      const downloads = await open({ pageReader: reader });

      const ended = await ends(downloads, add(downloads, linkOf(site, what)));

      expect((await saved(ended.fileName)).equals(file)).toBe(true);
      expect(asked).toHaveLength(1);
      const line = logger.lines.find((each) => each.includes('page_not_read'));
      expect(line).toContain('"level":"warn"');
      expect(line).not.toContain(JSON.stringify(folder.path).slice(1, -1));
    });

    it.each(whats)('says the answer of the host, with one that %s', async (what) => {
      const site = await host({ status: 403 });
      const { reader, asked } = silent[what]();
      const downloads = await open({ pageReader: reader });

      expect(await ends(downloads, add(downloads, linkOf(site, what)))).toMatchObject(
        hostSays(403),
      );
      expect(asked).toHaveLength(1);
    });

    it('is run twice for a page its host gives (#837)', async () => {
      const site = await host({ body: page, contentType: 'text/html' });
      const { reader, asked } = aYtDlp({ timeoutMs: 700 });
      const downloads = await open({ pageReader: reader });

      expect(await ends(downloads, add(downloads, `${site.url}?x=/slow`))).toMatchObject({
        failure: PageFailure.SiteBusy,
      });
      expect(asked).toHaveLength(2);
    });
  });

  it('never asks about a file half downloaded that its host refuses', async () => {
    const site = await host({ body: video, holdAfterBytes: 256 * 1024 });
    const { reader, asked } = aReader(nothing);
    const downloads = await open({ pageReader: reader });
    const id = add(downloads, site.url);
    await until(() => downloads.find(id).downloadedBytes > 0);
    await downloads.pause(id);
    site.expireLinks(403);
    downloads.resume(id);

    expect(await ends(downloads, id)).toMatchObject(hostSays(403));
    expect(asked).toEqual([]);
  });

  const OF_SCIA = [
    'https://www.instagram.com/stories/someone/3141592653589793238/',
    'https://www.linkedin.com/posts/someone_a-film-activity-7000000000000000001-AbCd',
  ];
  it.each(OF_SCIA.flatMap((link) => [403, 429].map((status) => ({ link, status }))))(
    'asks no reader of its own once refused with $status: $link',
    async ({ link, status }) => {
      const site = await host({ status });
      const others = aReader(nothing);
      const own = { userAgent: 'x', site: new URL(site.url).origin };
      const downloads = await open({
        source: {
          probe: (_url, headers, signal) => source.probe(site.url, headers, signal),
          open: () => Promise.reject(new Error('never')),
        },
        pageReader: new SessionReader(
          new InstagramStories(new LinkedInPosts(others.reader, own), own),
          { lend: () => ({ cookies: [], forgotten: new AbortController().signal }) },
        ),
      });

      const id = add(downloads, link);

      expect(await ends(downloads, id)).toMatchObject(hostSays(status));
      expect(site.asked).toHaveLength(status === 403 ? 1 : 5);
      expect(others.asked).toEqual([]);
    },
  );

  describe('of a video found before', () => {
    const longPage = Buffer.concat([page, Buffer.alloc(MIB, ' ')]);
    // Its first run finds the video, whose file is not there.
    async function failedOnce(...answers: Parameters<typeof aReader>) {
      const site = await host({
        body: longPage,
        contentType: 'text/html',
        holdAfterBytes: 256 * 1024,
      });
      const gone = await host({ status: 404 });
      const { reader, asked } = aReader(() => Promise.resolve(playing(gone.url)), ...answers);
      const downloads = await open({ pageReader: reader });
      const id = add(downloads, new URL('watch', site.url).href);
      await ends(downloads, id);
      return { site, downloads, id, asked };
    }

    it('says what its reader says at Retry, not what its host answers', async () => {
      const { site, downloads, id } = await failedOnce(() => failing(PageFailure.Unreadable));
      site.expireLinks(403);
      downloads.resume(id);

      expect(await ends(downloads, id)).toMatchObject({ failure: PageFailure.Unreadable });
    });

    it('does not go back to the queue for a busy site', async () => {
      const { site, downloads, id } = await failedOnce((url) =>
        url.endsWith('another') ? nothing() : failing(PageFailure.SiteBusy),
      );
      site.expireLinks(429);
      const another = add(downloads, new URL('another', site.url).href);
      await until(() => downloads.find(another).downloadedBytes > 0);
      downloads.resume(id);

      expect(await ends(downloads, id)).toMatchObject({ failure: PageFailure.SiteBusy });
      expect(downloads.find(another).status).toBe(DownloadStatus.Downloading);
      expect(logger.lines.join('\n')).not.toContain('host_busy');
    });
  });

  it.each([
    [403, { status: DownloadStatus.Completed }],
    [429, hostSays(429)],
  ])('reads once a page whose host refuses a program with %i', async (status, expected) => {
    const site = await host({ pageForBrowsers: true, status });
    const asBrowser = new HttpSource('Mozilla/5.0 (scia-test)');
    const { reader, asked } = aReader(nothing);
    const downloads = await open({
      source: asBrowser,
      programName: 'scia-test',
      pageReader: reader,
    });

    expect(await ends(downloads, add(downloads, site.url))).toMatchObject(expected);
    expect(asked).toHaveLength(1);
    asBrowser.close();
  });

  describe('beside the other downloads of its host', () => {
    async function besideAnother(reader: PageReader) {
      const site = await host({ body: video, holdAfterBytes: 256 * 1024 });
      const downloads = await open({ pageReader: reader });
      const refused = new URL('refused', site.url).href;
      await (await fetch(refused, { headers: { range: 'bytes=0-0' } })).arrayBuffer();
      site.expireLinks(429);
      const first = add(downloads, site.url.replace('sample', 'first'));
      await until(() => downloads.find(first).downloadedBytes > 0);
      return { site, downloads, first, id: add(downloads, refused) };
    }

    it.each([PageFailure.SiteBusy, PageFailure.Unreadable])(
      'waits for them when both are told it is too many: %s',
      async (failure) => {
        const { reader, asked } = aReader(() => failing(failure));
        const { site, downloads, first, id } = await besideAnother(reader);
        await until(() => logger.lines.some((line) => line.includes('host_busy')));

        expect(downloads.find(id).status).toBe(DownloadStatus.Queued);
        const before = asked.length;
        expect(before).toBeGreaterThan(0);
        site.release();
        await ends(downloads, first);
        await until(() => asked.length > before);
        await ends(downloads, id);
      },
    );

    it('fails at once when its reader knows why', async () => {
      const { reader } = aReader(() => failing(PageFailure.VideoUnavailable));
      const { downloads, id } = await besideAnother(reader);

      expect(await ends(downloads, id)).toMatchObject({ failure: PageFailure.VideoUnavailable });
    });

    it('ends their wait at its refusal, and not once its page is read', async () => {
      const away = await host();
      const { port } = new URL(away.url);
      await away.close();
      const held = Promise.withResolvers<undefined>();
      const { reader, asked } = aReader(
        () => held.promise.then(() => failing(PageFailure.SignIn)),
        () => held.promise,
      );
      const downloads = await open({ pageReader: reader, waitMs: () => 60_000 });
      const ids = ['a', 'b', 'c'].map((name) => add(downloads, new URL(name, away.url).href));
      await until(() => ids.every((id) => downloads.find(id).waiting === WaitCause.Host));

      await host({ status: 403, port: Number(port) });
      await downloads.startNow(ids[0]!);

      await until(() =>
        ids.every((id) => downloads.find(id).status === DownloadStatus.Downloading),
      );
      expect(asked.length).toBeGreaterThan(0);
      held.resolve(undefined);
      expect(await ends(downloads, ids[0]!)).toMatchObject({ failure: PageFailure.SignIn });
      await Promise.all(ids.map((id) => ends(downloads, id)));
    });
  });

  it.each([403, 429])('asks its host nothing more than with no reader, at %i', async (status) => {
    const site = await host({ status });
    const without = await open();
    expect(await ends(without, add(without, site.url))).toMatchObject(hostSays(status));
    const alone = site.asked.splice(0);
    await without.close();
    await folder.remove();

    const withOne = await open({ pageReader: aReader(nothing).reader });
    await ends(withOne, add(withOne, site.url));

    expect(alone).toHaveLength(status === 403 ? 1 : 5);
    expect(site.asked).toEqual(alone);
    expect(await readdir(join(folder.path, 'downloads')).catch(() => [])).toEqual([]);
  });
});
