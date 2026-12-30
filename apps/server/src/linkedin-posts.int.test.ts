import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { DownloadStatus, PageFailure } from '@scia/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DownloadManager } from './download-manager.ts';
import { HttpSource } from './http-source.ts';
import { linkedInPostOf, LinkedInPosts } from './linkedin-posts.ts';
import type { PageError } from './media-choice.ts';
import type { PageReader } from './page-reader.ts';
import { JsonStateStore } from './state-store.ts';
import { scratchFolder, silentLogger, until } from './testing/scratch.ts';

const NUMBER = '7000000000000000001';
const POST = `https://www.linkedin.com/feed/update/urn:li:ugcPost:${NUMBER}`;
const SLUG = `/posts/ada-example_boats-activity-${NUMBER}-aB_1`;

const source = (
  height: number,
  url = `https://cdn.test/mp4-${String(height)}p-30fp/0/1?e=1&t=x`,
) => ({
  src: url,
  type: 'video/mp4',
  'data-bitrate': height,
});
const attribute = (value: unknown) =>
  JSON.stringify(value).replaceAll('&', '&amp;').replaceAll('"', '&quot;');
// The page as LinkedIn writes it to a program (30 December 2026).
const page = (post: string, title = 'Boats &amp; &quot;oars&quot; | Ada Example | 82 comments') =>
  `<!doctype html><html><head><title>${title}</title>
    <meta property="og:title" content="${title}"></head><body><main>
    <article class="relative">${post}</article>
    <aside><video data-sources="${attribute([source(1080, 'https://cdn.test/another.mp4')])}"></video></aside>
    </main></body></html>`;
const video = (...sources: unknown[]) =>
  `<div data-activity-urn="urn:li:activity:${NUMBER}"><video muted data-sources="${attribute(sources)}"></video></div>`;

let server: Server;
let site: string;
let answer: { status?: number; headers?: Record<string, string>; body?: string; endless?: true };
let asked: { url: string | undefined; cookie: string | undefined; agent: string | undefined }[];
const others: string[] = [];
const other: PageReader = {
  read: (url) => {
    others.push(url);
    return Promise.resolve(undefined);
  },
  readTitle: (url) => {
    others.push(url);
    return Promise.resolve('Theirs');
  },
};

beforeEach(async () => {
  asked = [];
  others.length = 0;
  server = createServer((request, response) => {
    if (request.url?.startsWith('/signup') === true) {
      response.writeHead(200, { 'content-type': 'text/html' }).end('<main>Join</main>');
      return;
    }
    asked.push({
      url: request.url,
      cookie: request.headers.cookie,
      agent: request.headers['user-agent'],
    });
    if (request.url?.endsWith('.mp4') === true) {
      response.writeHead(200, { 'content-type': 'video/mp4', 'content-length': '5' }).end('boats');
      return;
    }
    response.writeHead(answer.status ?? 200, { 'content-type': 'text/html', ...answer.headers });
    if (answer.endless === undefined) {
      response.end(answer.body ?? '');
      return;
    }
    const goOn = () => {
      while (!response.destroyed && response.write('<p>more</p>'.repeat(20_000)));
    };
    response.on('drain', goOn);
    goOn();
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  site = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
});
afterEach(async () => {
  server.closeAllConnections();
  await new Promise((done) => server.close(done));
});

const signal = new AbortController().signal;
const reader = (timeoutMs = 500) =>
  new LinkedInPosts(other, { userAgent: 'scia-test', site, timeoutMs });
const refusal = (url = POST) =>
  reader()
    .read(url, signal)
    .then(
      () => undefined,
      (error: unknown) => error as PageError,
    );

describe('linkedInPostOf (#929)', () => {
  it.each([
    [POST, `/feed/update/urn:li:ugcPost:${NUMBER}`],
    [
      `https://linkedin.com/feed/update/urn%3Ali%3Aactivity%3A${NUMBER}/?utm_source=share`,
      `/feed/update/urn:li:activity:${NUMBER}`,
    ],
    [`https://it.linkedin.com${SLUG}?trk=public_post`, SLUG],
    [`https://www.linkedin.com${SLUG}/`, SLUG],
    ['https://www.linkedin.com/feed/', undefined],
    ['https://www.linkedin.com/in/ada-example/', undefined],
    [`https://www.linkedin.com/feed/update/urn:li:member:${NUMBER}`, undefined],
    [`https://www.linkedin.com.evil.test${SLUG}`, undefined],
    [`ftp://www.linkedin.com${SLUG}`, undefined],
    ['nothing', undefined],
  ])('of %s', (url, path) => {
    expect(linkedInPostOf(url)).toBe(path);
  });
});

describe('LinkedInPosts (#929, docs/adr/0042)', () => {
  it('gives the files of the post, by their height, under the name the page has', async () => {
    answer = { body: page(video(source(640), source(360), source(720))) };
    expect(await reader().read(POST, signal)).toMatchObject({
      title: 'Boats & "oars" | Ada Example',
      formats: [640, 360, 720].map((height) => ({
        url: `https://cdn.test/mp4-${String(height)}p-30fp/0/1?e=1&t=x`,
        ext: 'mp4',
        protocol: 'https',
        height,
      })),
    });
    expect([asked, others]).toEqual([
      [{ url: `/feed/update/urn:li:ugcPost:${NUMBER}`, cookie: undefined, agent: 'scia-test' }],
      [],
    ]);
  });

  it('reads no title but the page’s', async () => {
    answer = { body: page('') };
    expect(await reader().readTitle(POST, signal)).toBe('Boats & "oars" | Ada Example');
  });

  it('never takes the video of another post of the page', async () => {
    answer = { body: page('<p>Words alone</p>') };
    expect(await refusal()).toMatchObject({ failure: PageFailure.VideoUnavailable });
  });

  it.each([
    ['a page that shows no post', { body: '<main>Hello</main>' }, PageFailure.Unreadable],
    [
      'files it cannot read',
      { body: page('<video data-sources="[{&quot;src&quot;:3}]">') },
      PageFailure.Unreadable,
    ],
    [
      'an address that is no file',
      { body: page(video(source(720, 'javascript:alert(1)'))) },
      PageFailure.FormatUnsupported,
    ],
    [
      'a playlist, which is no file',
      {
        body: page(
          video({ src: 'https://cdn.test/all.m3u8', type: 'application/vnd.apple.mpegurl' }),
        ),
      },
      PageFailure.FormatUnsupported,
    ],
    [
      'the page to sign up on',
      { status: 307, headers: { location: '/signup/cold-join?session_redirect=x' } },
      PageFailure.SignIn,
    ],
    ['a page that is gone', { status: 404 }, PageFailure.VideoUnavailable],
    ['too many requests', { status: 429 }, PageFailure.SiteBusy],
    ['LinkedIn’s own "request denied"', { status: 999 }, PageFailure.Robot],
  ])('says why of %s', async (_what, given, failure) => {
    answer = given;
    expect(await refusal()).toMatchObject({ failure });
  });

  it('reads a page of nothing but the beginnings it looks for without holding the engine', async () => {
    const started = '<article <title>data-sources="| 1 comments&quot;';
    answer = { body: started.repeat(Math.floor((8 * 1024 * 1024) / started.length)) };
    const from = performance.now();
    await expect(reader(20_000).read(POST, signal)).rejects.toMatchObject({
      failure: PageFailure.Unreadable,
    });
    expect(performance.now() - from).toBeLessThan(5_000);
  });

  it('gives up on a page with no end', async () => {
    answer = { endless: true };
    await expect(reader(20_000).read(POST, signal)).rejects.toMatchObject({
      failure: PageFailure.FormatUnsupported,
    });
  });

  it('stops at once when the download is stopped, with its reason', async () => {
    answer = { endless: true };
    const stop = new AbortController();
    const read = reader(20_000).read(POST, stop.signal);
    const refused = expect(read).rejects.toThrow('Paused.');
    await until(() => asked.length === 1);
    stop.abort(new Error('Paused.'));
    await refused;
  });

  it('leaves every other page to the others', async () => {
    const elsewhere = 'https://www.linkedin.com/pulse/boats-ada-example';
    expect(await reader().read(elsewhere, signal)).toBeUndefined();
    expect(await reader().readTitle(elsewhere, signal)).toBe('Theirs');
    expect([asked, others]).toEqual([[], [elsewhere, elsewhere]]);
  });

  it('downloads the best of them, named after the post', async () => {
    answer = {
      body: page(
        video(source(360, `${site}/low.mp4`), source(720, `${site}/mp4-720p-30/boats.mp4`)),
      ),
    };
    const folder = await scratchFolder();
    const files = new HttpSource('scia-test');
    const downloads = await DownloadManager.open({
      source: {
        probe: async (url, headers, stop) => ({
          ...(await files.probe(url === POST ? site : url, headers, stop)),
          isPage: url === POST,
        }),
        open: (...given) => files.open(...given),
      },
      store: new JsonStateStore(join(folder.path, 'data', 'state.json')),
      defaultDirectory: join(folder.path, 'downloads'),
      logger: silentLogger,
      retryDelayMs: () => 1,
      pageReader: reader(),
    });
    try {
      downloads.add({ urls: [POST] });
      const row = () => downloads.snapshot().downloads[0];
      await until(() => row()?.status === DownloadStatus.Completed);
      expect(row()?.fileName).toMatch(/^Boats & .*Ada Example.*\.mp4$/);
      expect(asked.map(({ url }) => url)).not.toContain('/low.mp4');
    } finally {
      await downloads.close();
      await folder.remove();
    }
  });
});
