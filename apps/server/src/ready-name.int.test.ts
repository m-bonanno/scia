import { join } from 'node:path';
import { IntegrationId } from '@scia/contracts';
import { DownloadStatus, FileKind, ServiceFailure } from '@scia/core';
import { afterEach, beforeEach, describe, expect, it, onTestFinished } from 'vitest';
import { AllDebrid } from './alldebrid.ts';
import { Bunkr } from './bunkr.ts';
import { DownloadManager } from './download-manager.ts';
import { HttpSource } from './http-source.ts';
import { Integrations } from './integrations.ts';
import { MemoryVault } from './key-vault.ts';
import type { LinkResolver } from './link-resolver.ts';
import type { RemoteSource } from './remote-source.ts';
import { ServiceError } from './service-error.ts';
import { JsonStateStore } from './state-store.ts';
import {
  type AllDebridServer,
  type SimulatedLink,
  startAllDebridServer,
} from './testing/alldebrid-server.ts';
import { startRangeServer } from './testing/range-server.ts';
import { recordingLogger, scratchFolder, until } from './testing/scratch.ts';
import { silentSource } from './testing/silent-source.ts';

// Made up: no account anywhere has this key, and no host has these files.
const KEY = 'spec-key-0000000000000000';
const FILM = 'https://1fichier.com/?abcdefghij';
const NOTES = 'https://1fichier.com/?klmnopqrst';
const FOLDER = 'https://1fichier.com/dir/Holiday%20films';
const VIDEO_PAGE = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';
const DRIVE_FILE = 'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz012345/view';
const BUNKR_FILE = 'https://bunkr.cr/f/AbCdEfGh';
const DIRECT = 'https://example.com/files/setup.exe';

describe('the name of a file host’s link added ready (#805)', () => {
  let folder: Awaited<ReturnType<typeof scratchFolder>>;
  let manager: DownloadManager | undefined;
  let service: AllDebridServer | undefined;
  let logger: ReturnType<typeof recordingLogger>;

  beforeEach(async () => {
    folder = await scratchFolder();
    logger = recordingLogger();
  });
  afterEach(async () => {
    await manager?.close();
    manager = undefined;
    await service?.close();
    service = undefined;
    await folder.remove();
  });

  async function openWith(
    resolver: LinkResolver,
    source: RemoteSource = silentSource,
  ): Promise<DownloadManager> {
    manager = await DownloadManager.open({
      source,
      store: new JsonStateStore(join(folder.path, 'data', 'state.json')),
      defaultDirectory: join(folder.path, 'downloads'),
      logger,
      retryDelayMs: () => 1,
      resolver,
      bunkr: new Bunkr({ userAgent: 'Scia/spec' }),
    });
    return manager;
  }

  // The engine with the real client of the service, against the simulated one.
  async function open(
    links: Readonly<Record<string, SimulatedLink>>,
    { connected = true } = {},
  ): Promise<DownloadManager> {
    service = await startAllDebridServer({
      accounts: { [KEY]: { username: 'ada', premiumUntil: Date.UTC(2027, 5, 30) / 1000 } },
      hosts: { onefichier: ['1fichier.com'] },
      links,
    });
    const vault = new MemoryVault();
    if (connected) await vault.write(IntegrationId.AllDebrid, KEY);
    return openWith(
      await Integrations.open({
        vault,
        alldebrid: new AllDebrid({
          api: service.api,
          userAgent: 'Scia/spec',
          retryDelayMs: () => 1,
        }),
        logger,
      }),
    );
  }
  const askedInfos = () =>
    (service?.requests ?? [])
      .filter((request) => request.url === '/v4/link/infos')
      .map((request) => request.lists['link[]']);
  const film = { direct: 'https://cdn.example/1', filename: 'The film.mkv', size: 1000 };
  const notes = { direct: 'https://cdn.example/2', filename: 'notes.nfo', size: 20 };

  // A resolver whose names the spec gives by hand, deaf to their abort.
  function byHand() {
    const asked: {
      readonly url: string;
      readonly signal: AbortSignal;
      readonly answer: (name: string | undefined) => void;
      readonly refuse: (error: unknown) => void;
    }[] = [];
    const resolver: LinkResolver = {
      hasService: () => true,
      serviceFor: async () => IntegrationId.AllDebrid,
      unlock: (_service, _url, signal) =>
        new Promise((_answer, refuse) => {
          signal.addEventListener('abort', () => {
            refuse(signal.reason as Error);
          });
        }),
      open: () => new Promise(() => undefined),
      nameOf: (_service, url, signal) =>
        new Promise((answer, refuse) => {
          asked.push({ url, signal, answer, refuse });
        }),
    };
    return { asked, resolver };
  }

  it('names each link copied after its file, one request for each, before any Start', async () => {
    const downloads = await open({ [FILM]: film, [NOTES]: notes });

    const added = await downloads.offer([FILM, NOTES]);

    expect(added.map((download) => download.title)).toEqual([null, null]);
    await until(() => downloads.snapshot().downloads.every((each) => each.title !== null));
    expect(downloads.snapshot().downloads).toMatchObject([
      { title: 'The film.mkv', kind: FileKind.Video, status: DownloadStatus.Ready, via: null },
      { title: 'notes.nfo', kind: FileKind.Other, status: DownloadStatus.Ready, via: null },
    ]);
    expect(askedInfos()).toEqual([[FILM], [NOTES]]);
    expect(service?.requests.some(({ url }) => url === '/v4/link/unlock')).toBe(false);
  });

  it('names one added without starting too, and makes a name from a host safe', async () => {
    const downloads = await open({ [FILM]: { ...film, filename: '../../a:b.mkv' } });

    const [added] = downloads.add({ urls: [FILM], start: false });

    await until(() => downloads.find(added!.id).title !== null);
    expect(downloads.find(added!.id).title).not.toMatch(/[/\\:]/);
    expect(downloads.find(added!.id).title).toMatch(/\.mkv$/);
  });

  it('keeps the address of a link the service says nothing of, and asks once', async () => {
    const downloads = await open({ [FILM]: { error: 'LINK_DOWN' } });

    const [added] = await downloads.offer([FILM]);

    await until(() => logger.lines.some((line) => line.includes('ready_link_named')));
    expect(downloads.find(added!.id)).toMatchObject({ title: null, kind: FileKind.Other });
    expect(askedInfos()).toHaveLength(1);
  });

  it('asks nothing of a folder, nor of what Scia reads itself, though the service would take each', async () => {
    const { asked, resolver } = byHand();
    const downloads = await openWith(resolver);

    downloads.add({ urls: [FOLDER, VIDEO_PAGE, DRIVE_FILE, BUNKR_FILE, FILM], start: false });

    await until(() => asked.length > 0);
    expect(asked.map(({ url }) => url)).toEqual([FILM]);
  });

  it('names after the page it got, not after the film, a link started once the service takes it no more', async () => {
    const page = await startRangeServer({ body: Buffer.from('<html>gone</html>') });
    onTestFinished(() => page.close());
    let taken = true;
    const downloads = await openWith(
      {
        ...byHand().resolver,
        serviceFor: async () => (taken ? IntegrationId.AllDebrid : undefined),
        nameOf: async () => 'The film.mkv',
      },
      new HttpSource('Scia/spec'),
    );
    const [added] = downloads.add({ urls: [`${page.url}/abc.html`], start: false });
    await until(() => downloads.find(added!.id).title !== null);
    taken = false;

    downloads.start(added!.id);

    await until(() => downloads.find(added!.id).status === DownloadStatus.Completed);
    expect(downloads.find(added!.id).fileName).not.toContain('film');
  });

  it('asks nothing of a direct link, nor with no service connected', async () => {
    const downloads = await open({ [FILM]: film });
    await downloads.offer([DIRECT, FILM]);
    await until(() => downloads.snapshot().downloads.some((each) => each.title !== null));
    expect(askedInfos()).toEqual([[FILM]]);
    await downloads.close();
    await service?.close();

    const alone = await open({ [NOTES]: notes }, { connected: false });
    const [added] = await alone.offer([NOTES]);
    await alone.close();
    manager = undefined;

    expect(alone.find(added!.id).title).toBeNull();
    expect(askedInfos()).toEqual([]);
  });

  it('asks of one link at a time, and passes over one started, or removed, before its turn', async () => {
    const { asked, resolver } = byHand();
    const downloads = await openWith(resolver);
    const urls = ['a', 'b', 'c', 'd'].map((name) => `https://1fichier.com/?${name}`);
    const added = await downloads.offer(urls);
    await until(() => asked.length === 1);

    downloads.start(added[1]!.id);
    await downloads.remove(added[2]!.id);
    asked[0]!.answer('A.mkv');

    await until(() => asked.length === 2);
    expect(asked.map(({ url }) => url)).toEqual([urls[0], urls[3]]);
    asked[1]!.answer(undefined);
  });

  it('never holds back a Start: the question is stopped, and a late answer kept nowhere', async () => {
    const { asked, resolver } = byHand();
    const downloads = await openWith(resolver);
    const [added] = await downloads.offer([FILM]);
    await until(() => asked.length === 1);

    downloads.start(added!.id);

    expect(asked[0]!.signal.aborted).toBe(true);
    const { fileName } = downloads.find(added!.id);
    asked[0]!.answer('late.mkv');
    await downloads.close();
    manager = undefined;
    expect(downloads.find(added!.id)).toMatchObject({ title: null, fileName });
  });

  it('goes on to the next link after one the service refused, and logs neither names nor links', async () => {
    const { asked, resolver } = byHand();
    const downloads = await openWith(resolver);
    const added = await downloads.offer([FILM, NOTES]);
    await until(() => asked.length === 1);

    asked[0]!.refuse(
      new ServiceError(IntegrationId.AllDebrid, ServiceFailure.Unavailable, 'Not now.'),
    );
    await until(() => asked.length === 2);
    asked[1]!.answer('notes.nfo');

    await until(() => downloads.find(added[1]!.id).title === 'notes.nfo');
    expect(downloads.find(added[0]!.id).title).toBeNull();
    const log = logger.lines.join();
    expect(log).toContain(
      `"event":"ready_link_not_named","id":"${added[0]!.id}","failure":"${ServiceFailure.Unavailable}"`,
    );
    for (const secret of ['1fichier', 'abcdefghij', 'notes.nfo']) expect(log).not.toContain(secret);
  });

  it('stops the question asked, and asks none of those waiting, as the engine stops', async () => {
    const { asked, resolver } = byHand();
    const downloads = await openWith(resolver);
    await downloads.offer([FILM, NOTES]);
    await until(() => asked.length === 1);

    const closing = downloads.close();
    manager = undefined;
    expect(asked[0]!.signal.aborted).toBe(true);
    asked[0]!.refuse(new Error('stopped'));
    await closing;

    expect(asked).toHaveLength(1);
  });
});
