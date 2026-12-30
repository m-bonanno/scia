import { randomBytes } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { DownloadFailure, DownloadStatus, PageFailure } from '@scia/core';
import { afterAll, afterEach, beforeEach, describe, expect, it, onTestFinished } from 'vitest';
import { DownloadManager, type ManagerDeps } from './download-manager.ts';
import { HttpSource } from './http-source.ts';
import { PageError } from './media-choice.ts';
import type { PageReader } from './page-reader.ts';
import { JsonStateStore } from './state-store.ts';
import {
  type RangeServer,
  type RangeServerOptions,
  startRangeServer,
} from './testing/range-server.ts';
import { scratchFolder, silentLogger, until } from './testing/scratch.ts';

const MIB = 1024 * 1024;
const PAGE = Buffer.from(
  `<!doctype html><title>Too many downloads</title>${'<p>Later.'.repeat(900)}`,
);
const HTML = { body: PAGE, contentType: 'text/html; charset=utf-8' } as const;
// It begins as a Matroska file does: bytes at random would begin as gzip once in 65,536 runs.
const film = Buffer.concat([Buffer.of(0x1a, 0x45, 0xdf, 0xa3), randomBytes(3 * MIB + 11)]);
// Each connection's body is held after half a MiB, until the spec lets it go.
const HELD = { holdAfterBytes: 512 * 1024 } as const;

describe('a web page answered in the place of a file (#851)', () => {
  const source = new HttpSource('scia-test');
  const asBrowser = new HttpSource('Mozilla/5.0 (compatible; scia-test)');
  let folder: Awaited<ReturnType<typeof scratchFolder>>;
  let hosts: { close(): Promise<void> }[];
  let manager: DownloadManager | undefined;

  beforeEach(async () => {
    folder = await scratchFolder();
    hosts = [];
  });
  afterEach(async () => {
    await closeManager();
    await Promise.all(hosts.map((each) => each.close()));
    await folder.remove();
  });

  afterAll(() => {
    source.close();
    asBrowser.close();
  });

  async function closeManager() {
    await manager?.close();
    manager = undefined;
  }
  async function host(options: Partial<RangeServerOptions> & { body: Buffer }) {
    const server = await startRangeServer(options);
    hosts.push(server);
    return server;
  }
  // The host at the same address again: a link that expired has no other way back.
  async function comesBack(server: RangeServer, options: Parameters<typeof host>[0]) {
    await server.close();
    return host({ ...options, port: Number(new URL(server.url).port) });
  }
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
  const linkAt = (server: RangeServer, name: string) => new URL(name, server.url).href;
  const add = (downloads: DownloadManager, url: string, fileName?: string) =>
    downloads.add({ urls: [url], fileName })[0]!.id;
  async function ends(downloads: DownloadManager, id: string) {
    const over: DownloadStatus[] = [DownloadStatus.Completed, DownloadStatus.Failed];
    await until(() => over.includes(downloads.find(id).status));
    return downloads.find(id);
  }
  const saved = () => readdir(join(folder.path, 'downloads')).catch(() => []);
  const readSaved = (name: string) => readFile(join(folder.path, 'downloads', name));
  const webPage = { status: DownloadStatus.Failed, failure: DownloadFailure.WebPage };
  const reading = (read: PageReader['read']): PageReader => ({
    read,
    readTitle: () => Promise.resolve(undefined),
  });

  it.each([
    'film.mkv',
    'song.mp3',
    'photo.jpg',
    'setup.zip',
    'book.pdf',
    'setup.exe',
    'setup.zip/',
  ])('fails a link that ends in %s, and saves nothing', async (name) => {
    const site = await host(HTML);
    const downloads = await open();

    const ended = await ends(downloads, add(downloads, linkAt(site, name)));

    expect(ended).toMatchObject({ ...webPage, failureStatus: null, downloadedBytes: 0 });
    expect(await saved()).toEqual([]);
  });

  it('goes by the name the browser gave, and by no other', async () => {
    const site = await host({ ...HTML, fileName: 'film.mkv' });
    const downloads = await open();

    const failed = await ends(downloads, add(downloads, linkAt(site, 'get?id=5'), 'film.mkv'));
    const page = await ends(downloads, add(downloads, linkAt(site, 'film.mkv'), 'report.html'));

    expect(failed).toMatchObject(webPage);
    expect(page.status).toBe(DownloadStatus.Completed);
    expect(await saved()).toEqual(['report.html']);
  });

  it('fails a link that names no file when its host calls the page one', async () => {
    const site = await host({ ...HTML, fileName: 'film.mkv' });
    const downloads = await open();

    expect(await ends(downloads, add(downloads, linkAt(site, 'get?id=5')))).toMatchObject(webPage);
    expect(await saved()).toEqual([]);
  });

  it.each([
    ['get?id=5', 'film.mkv'],
    ['film.mkv', 'login'],
  ])('fails a link to %s that lands on the page at %s', async (from, to) => {
    const site = await host(HTML);
    const redirecting = createServer((_request, response) => {
      response.writeHead(302, { location: linkAt(site, to) }).end();
    });
    await new Promise<void>((resolve) => redirecting.listen(0, '127.0.0.1', resolve));
    onTestFinished(() => {
      redirecting.closeAllConnections();
      redirecting.close();
    });
    const { port } = redirecting.address() as AddressInfo;
    const downloads = await open();

    const ended = await ends(downloads, add(downloads, `http://127.0.0.1:${String(port)}/${from}`));

    expect(ended).toMatchObject(webPage);
    expect(await saved()).toEqual([]);
  });

  it('fails a link that only its host names a program, never one whose address ends so', async () => {
    const site = await host(HTML);
    const named = await host({ ...HTML, fileName: 'setup.com' });
    const downloads = await open();

    expect(await ends(downloads, add(downloads, linkAt(named, 'setup.com')))).toMatchObject(
      webPage,
    );
    for (const name of ['example.com', 'app.js', 'x.lnk', 'x.url', 'example.com/']) {
      const ended = await ends(downloads, add(downloads, linkAt(site, `about/${name}`)));
      expect([name, ended.status]).toEqual([name, DownloadStatus.Completed]);
    }
  });

  it.each(['files/', 'page.html', 'sample.bin'])(
    'saves the page of a link to %s, asking for it no more than before',
    async (name) => {
      const site = await host(HTML);
      const downloads = await open();

      const ended = await ends(downloads, add(downloads, linkAt(site, name)));

      expect(ended.status).toBe(DownloadStatus.Completed);
      expect((await readSaved(ended.fileName)).equals(PAGE)).toBe(true);
      expect(site.ranges).toEqual(['bytes=0-0', `bytes=0-${String(PAGE.length - 1)}`]);
    },
  );

  it('goes on with a page paused at an address that ends as a site does', async () => {
    const long = Buffer.concat([PAGE, Buffer.alloc(2 * MIB, 'a')]);
    const site = await host({ ...HTML, ...HELD, body: long });
    const downloads = await open();
    const id = add(downloads, linkAt(site, 'example.com'));
    await until(() => downloads.find(id).downloadedBytes > 0);
    await downloads.pause(id);
    site.release();
    downloads.resume(id);

    const ended = await ends(downloads, id);

    expect(ended.status).toBe(DownloadStatus.Completed);
    expect((await readSaved(ended.fileName)).equals(long)).toBe(true);
  });

  describe('that is not the last word', () => {
    it('downloads the video the page plays', async () => {
      const site = await host(HTML);
      const files = await host({ body: film });
      const downloads = await open({
        pageReader: reading(async () => ({
          title: 'A film',
          formats: [
            {
              url: files.url,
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
            },
          ],
        })),
      });

      await ends(downloads, add(downloads, linkAt(site, 'film.mkv')));

      expect(await saved()).toEqual(['A film.mp4']);
    });

    it('says what the reader of the page says', async () => {
      const site = await host(HTML);
      const downloads = await open({
        pageReader: reading(() => Promise.reject(new PageError(PageFailure.Drm, 'protected'))),
      });

      expect(await ends(downloads, add(downloads, linkAt(site, 'film.mkv')))).toMatchObject({
        status: DownloadStatus.Failed,
        failure: PageFailure.Drm,
      });
    });

    it('downloads the file its host gives to a program', async () => {
      const site = await host({ body: film, pageForBrowsers: true });
      const downloads = await open({ source: asBrowser, programName: 'scia-test' });

      await ends(downloads, add(downloads, linkAt(site, 'film.mkv')));

      expect((await readSaved('film.mkv')).equals(film)).toBe(true);
    });

    it('fails when its host refuses the program too', async () => {
      const site = await host({ body: film, pageForBrowsers: true, status: 403 });
      const downloads = await open({ source: asBrowser, programName: 'scia-test' });

      expect(await ends(downloads, add(downloads, linkAt(site, 'film.mkv')))).toMatchObject(
        webPage,
      );
      expect(await saved()).toEqual([]);
    });
  });

  describe('that is the file, declared a page by its host', () => {
    it.each([
      ['with ranges', {}],
      ['with no ranges', { ranges: false }],
      ['with no ranges and no length', { ranges: false, announcesLength: false }],
    ])('is downloaded whole from a host %s', async (_what, options) => {
      const site = await host({ body: film, contentType: 'text/html', ...options });
      const downloads = await open();

      await ends(downloads, add(downloads, linkAt(site, 'film.mkv')));

      expect((await readSaved('film.mkv')).equals(film)).toBe(true);
    });

    it('goes on from its bytes after a pause', async () => {
      const site = await host({ body: film, contentType: 'text/html', ...HELD });
      const downloads = await open();
      const link = linkAt(site, 'film.mkv');
      const id = add(downloads, link);
      await until(() => downloads.find(id).downloadedBytes > 0);
      await downloads.pause(id);
      const kept = downloads.find(id).downloadedBytes;
      site.release();
      downloads.resume(id);
      await ends(downloads, id);

      expect(kept).toBeGreaterThan(0);
      expect((await readSaved('film.mkv')).equals(film)).toBe(true);
      expect(site.sentOn(new URL(link).pathname)).toBeLessThan(2 * film.length);
    });

    it('goes on from its bytes at Retry after a failure', async () => {
      const site = await host({ body: film, contentType: 'text/html', ...HELD });
      const downloads = await open();
      const link = linkAt(site, 'film.mkv');
      const id = add(downloads, link);
      await until(() => downloads.find(id).downloadedBytes > 0);
      site.expireLinks(404);
      const { downloadedBytes, failureStatus } = await ends(downloads, id);
      expect(failureStatus).toBe(404);

      const back = await comesBack(site, { body: film, contentType: 'text/html' });
      downloads.resume(id);
      await ends(downloads, id);

      expect((await readSaved('film.mkv')).equals(film)).toBe(true);
      // Besides what was left, the head that says it is no page.
      const { pathname } = new URL(link);
      expect(back.sentOn(pathname)).toBeLessThanOrEqual(film.length - downloadedBytes + 4096);
    });
  });

  it.each([
    ['whose address names the file', 'film.mkv', {}],
    ['whose host alone named it', 'get?id=5', { fileName: 'Film.mkv' }],
  ])('keeps the bytes of a link %s, and Retry goes on from them', async (_what, path, named) => {
    const site = await host({ body: film, ...named, ...HELD });
    const downloads = await open();
    const link = linkAt(site, path);
    const id = add(downloads, link);
    await until(() => downloads.find(id).downloadedBytes > 0);
    await downloads.pause(id);
    const kept = downloads.find(id).downloadedBytes;

    site.expireLinks('page');
    downloads.resume(id);
    expect(await ends(downloads, id)).toMatchObject({ ...webPage, downloadedBytes: kept });
    expect((await saved()).filter((name) => !name.endsWith('.scia'))).toEqual([]);

    const back = await comesBack(site, { body: film, ...named });
    downloads.resume(id);
    const ended = await ends(downloads, id);

    expect((await readSaved(ended.fileName)).equals(film)).toBe(true);
    const { pathname, search } = new URL(link);
    expect(back.sentOn(`${pathname}${search}`)).toBeLessThanOrEqual(film.length - kept);
  });

  it('says the same once the engine is opened again', async () => {
    const site = await host(HTML);
    const first = await open();
    const id = add(first, linkAt(site, 'film.mkv'));
    await ends(first, id);
    await closeManager();

    expect((await open()).find(id)).toMatchObject(webPage);
  });
});
