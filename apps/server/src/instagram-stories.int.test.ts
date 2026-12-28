import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { inspect } from 'node:util';
import type { SessionCookie } from '@scia/contracts';
import { DownloadStatus, PageFailure } from '@scia/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DownloadManager } from './download-manager.ts';
import { HttpSource } from './http-source.ts';
import { InstagramStories, storyOf } from './instagram-stories.ts';
import type { PageError } from './media-choice.ts';
import type { PageReader } from './page-reader.ts';
import { SessionReader } from './session-reader.ts';
import { JsonStateStore } from './state-store.ts';
import { scratchFolder, silentLogger, until } from './testing/scratch.ts';

const STORY = 'https://www.instagram.com/stories/lake.house/';
const cookie = (name: string, given: Partial<SessionCookie> = {}): SessionCookie => ({
  name,
  value: `${name}-value`,
  domain: '.instagram.com',
  path: '/',
  secure: true,
  httpOnly: true,
  hostOnly: false,
  expires: null,
  ...given,
});
const SESSION = [cookie('sessionid'), cookie('ds_user_id')];

const picture = (pk: string) => ({
  pk,
  taken_at: 1,
  video_versions: null,
  image_versions2: {
    candidates: [
      { width: 640, height: 1136, url: `https://cdn.test/${pk}-small.jpg?x=1` },
      { width: 1080, height: 1920, url: `https://cdn.test/${pk}.jpg?x=1` },
    ],
  },
});
const video = (pk: string) => ({
  ...picture(pk),
  original_height: 1280,
  video_versions: [
    { type: 101, url: `https://cdn.test/${pk}.mp4?x=1` },
    { type: 102, url: `https://cdn.test/${pk}-low.mp4?x=1` },
  ],
});
// The page as Instagram writes it (28 December 2026): what it shows in scripts of JSON, deep in calls.
const page = (reels: unknown) => `<!doctype html><script>let a = "</b>";</script>
  <script type="application/json" data-sjs>{"require":[["other"]]}</script>
  <script type="application/json" data-content-len="9" data-sjs>${JSON.stringify({
    require: [
      [
        'S',
        'h',
        null,
        [
          {
            __bbox: {
              require: [
                [
                  'R',
                  'n',
                  [],
                  [
                    {
                      __bbox: {
                        result: {
                          data: { xdt_api__v1__feed__reels_media: { reels_media: reels } },
                        },
                      },
                    },
                  ],
                ],
              ],
            },
          },
        ],
      ],
    ],
  })}</script>`;
const reel = (...items: unknown[]) => [{ id: '7', user: { username: 'lake.house' }, items }];

let server: Server;
let site: string;
let answer: { status?: number; headers?: Record<string, string>; body?: string };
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
    asked.push({
      url: request.url,
      cookie: request.headers.cookie,
      agent: request.headers['user-agent'],
    });
    if (request.url === '/missing') {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(answer.status ?? 200, { 'content-type': 'text/html', ...answer.headers });
    response.end(answer.body ?? '');
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  site = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
});
afterEach(async () => {
  server.closeAllConnections();
  await new Promise((done) => server.close(done));
});

const signal = new AbortController().signal;
const reader = () => new InstagramStories(other, { userAgent: 'scia-test', site, timeoutMs: 500 });
const read = (url: string, session: readonly SessionCookie[] | undefined = SESSION) =>
  reader().read(url, signal, session);
const refusal = (url: string, session?: readonly SessionCookie[]) =>
  read(url, session).then(
    () => undefined,
    (error: unknown) => error as PageError,
  );

describe('storyOf', () => {
  it.each([
    [STORY, { name: 'lake.house', id: undefined }],
    ['https://instagram.com/stories/lake.house/123/?utm=1', { name: 'lake.house', id: '123' }],
    ['https://www.instagram.com/stories/highlights/123/', undefined],
    ['https://www.instagram.com/p/abc/', undefined],
    ['https://www.instagram.com.evil.test/stories/a/1/', undefined],
    ['https://evil.test/stories/a/1/', undefined],
    ['https://www.instagram.com/stories/a/b/', undefined],
  ])('of %s', (url, story) => {
    expect(storyOf(url)).toEqual(story);
  });
});

describe('InstagramStories (docs/adr/0034)', () => {
  it('asks nothing with no session, and says a session may open it', async () => {
    const none = await reader()
      .read(STORY, signal)
      .catch((said: unknown) => said as PageError);
    expect(none).toMatchObject({ failure: PageFailure.SignIn, mendable: true });
    expect([asked, others]).toEqual([[], []]);
  });

  it('reads the story of the address, a video at its best', async () => {
    answer = { body: page(reel(picture('11'), video('22'))) };
    expect(await read(`${STORY}22/`)).toMatchObject({
      title: 'Story by lake.house',
      formats: [{ url: 'https://cdn.test/22.mp4?x=1', ext: 'mp4', protocol: 'https' }],
    });
    expect(asked).toEqual([
      {
        url: '/stories/lake.house/22/',
        cookie: 'sessionid=sessionid-value; ds_user_id=ds_user_id-value',
        agent: 'scia-test',
      },
    ]);
  });

  it('reads a picture at its largest', async () => {
    answer = { body: page(reel(picture('11'), video('22'))) };
    expect(await read(`${STORY}11/`)).toMatchObject({
      formats: [{ url: 'https://cdn.test/11.jpg?x=1', ext: 'jpg' }],
    });
  });

  it('reads them all, in order, for an address that names none', async () => {
    answer = { body: page(reel(picture('11'), { pk: '12' }, video('22'))) };
    expect(await read(STORY)).toMatchObject({
      title: 'Story by lake.house',
      items: [
        { id: '11', place: 1, media: { formats: [{ ext: 'jpg' }] } },
        { id: '12', place: 2, failure: PageFailure.FormatUnsupported },
        { id: '22', place: 3, media: { formats: [{ ext: 'mp4' }] } },
      ],
    });
    answer = { body: page(reel(video('22'))) };
    // One alone is still a list, for the next read.
    expect(await read(STORY)).toMatchObject({ items: [{ id: '22', place: 1 }] });
  });

  it('never takes the story of somebody else', async () => {
    answer = { body: page([{ user: { username: 'else' }, items: [video('22')] }]) };
    expect(await refusal(STORY)).toMatchObject({ failure: PageFailure.VideoUnavailable });
  });

  it.each([
    ['ended', { body: page([]) }, PageFailure.VideoUnavailable],
    ['ended, others left', { body: page(reel(video('33'))) }, PageFailure.VideoUnavailable],
    ['not a word of them', { body: '<html></html>' }, PageFailure.Unreadable],
    [
      'a video with its cover alone',
      { body: page(reel({ ...picture('22'), media_type: 2 })) },
      PageFailure.FormatUnsupported,
    ],
    ['broken', { body: page(reel()).replaceAll('[{', '[') }, PageFailure.FormatUnsupported],
    [
      'signed out',
      { status: 302, headers: { location: '/accounts/login/?next=x' } },
      PageFailure.SignIn,
    ],
    [
      'a challenge',
      { status: 302, headers: { location: 'https://www.instagram.com/challenge/?x' } },
      PageFailure.Robot,
    ],
    [
      'sent elsewhere',
      { status: 302, headers: { location: 'https://evil.test/' } },
      PageFailure.Unreadable,
    ],
    ['busy', { status: 429 }, PageFailure.SiteBusy],
    ['down', { status: 503 }, PageFailure.SiteBusy],
    ['gone', { status: 404 }, PageFailure.VideoUnavailable],
  ])('says why not: %s', async (_, given, failure) => {
    answer = given;
    expect(await refusal(`${STORY}22/`)).toMatchObject({ failure });
    expect(asked).toHaveLength(1);
  });

  it('sends only the cookies the site’s page is sent', async () => {
    answer = { body: page([]) };
    await refusal(STORY, [
      cookie('a'),
      cookie('b', { domain: 'www.instagram.com', hostOnly: true }),
      cookie('c', { domain: 'i.instagram.com', hostOnly: true }),
      cookie('d', { path: '/direct' }),
      cookie('e', { expires: 1 }),
    ]);
    expect(asked[0]?.cookie).toBe('a=a-value; b=b-value');
  });

  it('stops when it is told to, and gives up on a page with no end', async () => {
    answer = { body: 'x'.repeat(17 * 1024 * 1024) };
    expect(await refusal(STORY)).toMatchObject({ failure: PageFailure.FormatUnsupported });
    answer = { body: '<script type="application/json"'.repeat(500_000) };
    expect(await refusal(STORY)).toMatchObject({ failure: PageFailure.Unreadable });
    const stop = AbortSignal.abort(new Error('stopped'));
    await expect(reader().read(STORY, stop, SESSION)).rejects.toThrow('stopped');
  });

  it('says nothing of the session when the site cannot be reached', async () => {
    const away = new InstagramStories(other, { userAgent: 'x', site: 'http://127.0.0.1:1' });
    const error = await away.read(STORY, signal, SESSION).catch((said: unknown) => said);
    expect(error).toMatchObject({ failure: PageFailure.SiteBusy });
    expect(inspect(error, { depth: 9 })).not.toContain('value');
  });

  it('leaves every other page to the other reader, and reads no title', async () => {
    const post = 'https://www.instagram.com/p/abc/';
    await read(post);
    expect(await reader().readTitle(post, signal)).toBe('Theirs');
    expect(others).toEqual([post, post]);
    expect(await reader().readTitle(STORY, signal)).toBeUndefined();
    expect(asked).toEqual([]);
  });
});

describe('the stories of a person, in the manager', () => {
  let folder: Awaited<ReturnType<typeof scratchFolder>>;
  let downloads: DownloadManager;

  beforeEach(async () => {
    folder = await scratchFolder();
    const files = new HttpSource('scia-test');
    downloads = await DownloadManager.open({
      source: {
        probe: async (url, headers, stop) => ({
          ...(await files.probe(url === STORY ? site : url, headers, stop)),
          isPage: url === STORY,
        }),
        open: (...asked) => files.open(...asked),
      },
      store: new JsonStateStore(join(folder.path, 'data', 'state.json')),
      defaultDirectory: join(folder.path, 'downloads'),
      logger: silentLogger,
      retryDelayMs: () => 1,
      pageReader: new SessionReader(reader(), {
        lend: () => ({ cookies: SESSION, forgotten: signal }),
      }),
    });
  });
  afterEach(async () => {
    await downloads.close();
    await folder.remove();
  });

  it('retries the one that failed after the others ended', async () => {
    const at = (pk: string, path: string) => ({
      pk,
      video_versions: [{ url: `${site}/${path}` }],
    });
    answer = { body: page(reel(at('1', 'a.mp4'), at('2', 'b.mp4'), at('3', 'missing'))) };
    downloads.add({ urls: [STORY] });
    const rows = () => downloads.snapshot().downloads;
    const ended = (count: number, status: DownloadStatus) =>
      until(() => rows().filter((row) => row.status === status).length === count);
    await ended(2, DownloadStatus.Completed);
    await ended(1, DownloadStatus.Failed);

    answer = { body: page(reel(at('3', 'c.mp4'))) };
    downloads.resume(rows().find((row) => row.status === DownloadStatus.Failed)!.id);
    await ended(3, DownloadStatus.Completed);
    expect(new Set(rows().map((row) => row.directory))).toEqual(
      new Set([join(folder.path, 'downloads', 'Story by lake.house')]),
    );
  });
});
