import { randomBytes } from 'node:crypto';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { AccountMagnetRefusal, IntegrationId } from '@scia/contracts';
import {
  DownloadStatus,
  MagnetFailure,
  MagnetStage,
  ServiceFailure,
  MagnetStatus,
  UnlockFailure,
} from '@scia/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AllDebrid } from './alldebrid.ts';
import { DownloadManager } from './download-manager.ts';
import { HttpSource } from './http-source.ts';
import { Integrations } from './integrations.ts';
import { MemoryVault } from './key-vault.ts';
import type { Logger } from './logger.ts';
import { JsonStateStore, type PersistedState, type StateStore } from './state-store.ts';
import {
  type AllDebridServer,
  type AllDebridServerOptions,
  type SimulatedMagnet,
  startAllDebridServer,
} from './testing/alldebrid-server.ts';
import { type RangeServer, startRangeServer } from './testing/range-server.ts';
import { scratchFolder, until } from './testing/scratch.ts';
import { hashOfTorrent, torrentOf } from './testing/torrent.ts';
import { TorrentFiles } from './torrent-files.ts';

// Made up: no account anywhere has this key, and no torrent has these hashes.
const KEY = 'spec-key-0000000000000000';
const PREMIUM_UNTIL = Date.UTC(2027, 5, 30, 12) / 1000;
const HASH = '842783e3005495d5d1637f5364b59343c7844707';
const MAGNET = `magnet:?xt=urn:btih:${HASH}&dn=Holiday%20films`;
const OTHER = `magnet:?xt=urn:btih:${'b'.repeat(40)}`;

// A pasted magnet, from the paste to its files on disk: the manager, the services, AllDebrid's
// client and the downloader, against the simulated service and real local hosts.
describe('a magnet that goes through a service', () => {
  const source = new HttpSource('scia-test');
  const readme = randomBytes(5000);
  const film = randomBytes(300_000);
  const extra = randomBytes(9000);
  let folder: Awaited<ReturnType<typeof scratchFolder>>;
  let hosts: RangeServer[];
  let service: AllDebridServer | undefined;
  let manager: DownloadManager | undefined;
  let logged: string[];
  let logger: Logger;

  beforeEach(async () => {
    folder = await scratchFolder();
    hosts = await Promise.all([readme, film, extra].map((body) => startRangeServer({ body })));
    logged = [];
    const log = (event: string, details?: object) => {
      logged.push(JSON.stringify({ event, ...details }));
    };
    logger = { info: log, warn: log, error: log };
  });
  afterEach(async () => {
    await manager?.close();
    manager = undefined;
    await service?.close();
    service = undefined;
    await Promise.all(hosts.map((host) => host.close()));
    await folder.remove();
  });

  // Its files: one at its root, one in a folder, one deeper — each an AllDebrid link the service
  // unlocks into one of the local hosts.
  function holiday(options: Partial<SimulatedMagnet> = {}): SimulatedMagnet {
    return {
      name: 'Holiday films',
      size: readme.length + film.length + extra.length,
      fetchingPolls: 2,
      files: [
        { n: 'readme.txt', s: readme.length, l: 'https://alldebrid.com/f/readme' },
        {
          n: 'Day 1',
          e: [
            { n: 'beach.mkv', s: film.length, l: 'https://alldebrid.com/f/beach' },
            {
              n: 'Extras',
              e: [{ n: 'notes.nfo', s: extra.length, l: 'https://alldebrid.com/f/notes' }],
            },
          ],
        },
      ],
      ...options,
    };
  }

  async function serviceWith(
    options: Partial<AllDebridServerOptions> = {},
  ): Promise<AllDebridServer> {
    const [one, two, three] = hosts;
    service = await startAllDebridServer({
      accounts: {
        [KEY]: { username: 'ada', premiumUntil: PREMIUM_UNTIL },
        'free-key-0000000000000000': { username: 'bob' },
      },
      hosts: { alldebrid: ['alldebrid.com'] },
      links: {
        'https://alldebrid.com/f/readme': { direct: one?.url ?? '', filename: 'readme.txt' },
        'https://alldebrid.com/f/beach': { direct: two?.url ?? '', filename: 'something-else.mkv' },
        'https://alldebrid.com/f/notes': { direct: three?.url ?? '', filename: 'notes.nfo' },
      },
      magnets: { [HASH]: holiday() },
      ...options,
    });
    return service;
  }

  async function connected(to: AllDebridServer, key = KEY): Promise<Integrations> {
    const vault = new MemoryVault();
    await vault.write(IntegrationId.AllDebrid, key);
    return Integrations.open({
      vault,
      alldebrid: new AllDebrid({ api: to.api, userAgent: 'Scia/spec', retryDelayMs: () => 1 }),
      logger,
    });
  }

  const uploads = (of: AllDebridServer) =>
    of.requests.filter((request) => request.url === '/v4/magnet/upload');
  const statePath = () => join(folder.path, 'data', 'state.json');
  const downloads = () => join(folder.path, 'downloads');
  const torrents = () => join(folder.path, 'data', 'torrents');
  async function open(
    integrations: Integrations | undefined,
    store: StateStore = new JsonStateStore(statePath()),
    magnetPollMs = 5,
    now?: () => number,
  ): Promise<DownloadManager> {
    manager = await DownloadManager.open({
      source,
      store,
      defaultDirectory: downloads(),
      logger,
      retryDelayMs: () => 1,
      magnetPollMs,
      torrents: new TorrentFiles(torrents(), logger),
      ...(now === undefined ? {} : { now }),
      ...(integrations === undefined ? {} : { resolver: integrations, magnets: integrations }),
    });
    return manager;
  }
  function allDone(of: DownloadManager): boolean {
    const { downloads: all } = of.snapshot();
    return all.length === 3 && all.every((each) => each.status === DownloadStatus.Completed);
  }

  it('sends a pasted magnet to the service, and downloads its files in its folder, their folders rebuilt', async () => {
    const alldebrid = await serviceWith();
    const scia = await open(await connected(alldebrid));

    const [added] = scia.addMagnets([MAGNET]);

    expect(added).toMatchObject({
      name: 'Holiday films',
      status: MagnetStatus.Sending,
      failure: null,
    });
    // Asked about once it was taken: what the service has of it, and how fast.
    await until(() => (scia.snapshot().magnets[0]?.bytesPerSecond ?? 0) > 0);
    expect(scia.snapshot().magnets[0]).toMatchObject({
      totalBytes: holiday().size,
      downloadedBytes: Math.floor(holiday().size / 2),
      bytesPerSecond: 1_048_576,
    });
    await until(() => allDone(scia));

    expect(scia.snapshot().magnets).toEqual([]);
    const root = join(downloads(), 'Holiday films');
    expect(Buffer.compare(await readFile(join(root, 'readme.txt')), readme)).toBe(0);
    // The magnet's own name for its file, not the one its link's host gives.
    expect(Buffer.compare(await readFile(join(root, 'Day 1', 'beach.mkv')), film)).toBe(0);
    expect(Buffer.compare(await readFile(join(root, 'Day 1', 'Extras', 'notes.nfo')), extra)).toBe(
      0,
    );
    expect(scia.snapshot().downloads.every((each) => each.via === 'alldebrid')).toBe(true);
    // One upload, and one question at a time about where the magnet is.
    expect(
      alldebrid.requests.filter((request) => request.url === '/v4/magnet/upload'),
    ).toHaveLength(1);
  });

  it('saves a page the magnet lists as one, whatever its host calls it (#851)', async () => {
    const page = Buffer.from('<!doctype html><title>Notes</title>');
    const host = await startRangeServer({
      body: page,
      contentType: 'text/html',
      fileName: 'film.mkv',
    });
    hosts.push(host);
    const link = 'https://alldebrid.com/f/page';
    const alldebrid = await serviceWith({
      links: { [link]: { direct: host.url, filename: 'film.mkv' } },
      magnets: { [HASH]: holiday({ files: [{ n: 'notes.html', s: page.length, l: link }] }) },
    });
    const scia = await open(await connected(alldebrid));

    scia.addMagnets([MAGNET]);
    await until(() => scia.snapshot().downloads[0]?.status === DownloadStatus.Completed);

    const [saved] = scia.snapshot().downloads;
    expect(saved!.fileName).toBe('notes.html');
    expect((await readFile(join(saved!.directory, 'notes.html'))).equals(page)).toBe(true);
  });

  it('keeps the files of a magnet that is ready while everything is paused, until it is resumed (#648)', async () => {
    const scia = await open(await connected(await serviceWith()));
    await scia.pauseAll();

    scia.addMagnets([MAGNET]);
    await until(() => scia.snapshot().downloads.length === 3);

    expect(scia.snapshot().downloads.map(({ status }) => status)).toEqual([
      DownloadStatus.Paused,
      DownloadStatus.Paused,
      DownloadStatus.Paused,
    ]);
    expect(hosts.flatMap((host) => host.asked)).toEqual([]);
    scia.resumeAll();
    await until(() => allDone(scia));
  });

  it('starts the files of a magnet that becomes ready after every running download was paused by name (#924)', async () => {
    const scia = await open(await connected(await serviceWith()));
    const held = await startRangeServer({
      body: randomBytes(1024 * 1024),
      holdAfterBytes: 524_288,
    });
    hosts.push(held);
    const [running] = scia.add({ urls: [held.url] });
    await until(() => scia.find(running!.id).downloadedBytes > 0);

    scia.addMagnets([MAGNET]);
    const pausing = scia.pauseMany([running!.id]);
    expect(scia.snapshot().magnets).toHaveLength(1);
    expect(await pausing).toBe(1);

    await until(
      () =>
        scia.snapshot().downloads.filter(({ status }) => status === DownloadStatus.Completed)
          .length === 3,
    );
    expect(scia.find(running!.id).status).toBe(DownloadStatus.Paused);
  });

  it('takes a magnet already in the list once', () => {
    return (async () => {
      const scia = await open(await connected(await serviceWith()));

      scia.addMagnets([MAGNET]);
      const again = scia.addMagnets([MAGNET.toUpperCase().replace('MAGNET:', 'magnet:'), OTHER]);

      expect(again).toHaveLength(1);
      expect(scia.snapshot().magnets).toHaveLength(2);
    })();
  });

  it('tries again a failed magnet given again, on its row and in the folder chosen with it (#842)', async () => {
    const alldebrid = await serviceWith();
    const integrations = await Integrations.open({
      vault: new MemoryVault(),
      alldebrid: new AllDebrid({ api: alldebrid.api, userAgent: 'Scia/spec' }),
      logger,
    });
    const scia = await open(integrations);
    const [added] = scia.addMagnets([MAGNET]);
    await until(() => scia.snapshot().magnets[0]?.status === MagnetStatus.Failed);
    await integrations.connect(IntegrationId.AllDebrid, KEY);
    const chosen = join(folder.path, 'chosen');
    await mkdir(chosen);
    const id = await scia.chooseFolder(chosen);

    const again = scia.addMagnets([MAGNET], id);

    expect(again).toMatchObject([{ id: added?.id, status: MagnetStatus.Sending, failure: null }]);
    await until(() => allDone(scia));
    expect(await readdir(chosen)).toEqual(['Holiday films']);
    expect(
      alldebrid.requests.filter((request) => request.url === '/v4/magnet/upload'),
    ).toHaveLength(1);
  });

  it('says that magnets need a service when none is connected, and sends it once one is, at Retry', async () => {
    const alldebrid = await serviceWith();
    const integrations = await Integrations.open({
      vault: new MemoryVault(),
      alldebrid: new AllDebrid({
        api: alldebrid.api,
        userAgent: 'Scia/spec',
        retryDelayMs: () => 1,
      }),
      logger,
    });
    const scia = await open(integrations);

    const [added] = scia.addMagnets([MAGNET]);
    await until(() => scia.snapshot().magnets[0]?.status === MagnetStatus.Failed);

    expect(scia.snapshot().magnets[0]?.failure).toBe(MagnetFailure.NeedsService);
    expect(alldebrid.requests).toEqual([]);
    await integrations.connect(IntegrationId.AllDebrid, KEY);
    scia.retryMagnet(added?.id ?? '');
    await until(() => allDone(scia));
    expect(
      alldebrid.requests.filter((request) => request.url === '/v4/magnet/upload'),
    ).toHaveLength(1);
  });

  it('says it with no service at all to ask', async () => {
    const scia = await open(undefined);

    scia.addMagnets([MAGNET]);

    await until(() => scia.snapshot().magnets[0]?.failure === MagnetFailure.NeedsService);
  });

  it('says why the service refuses a magnet, and fetches the others of the same paste', async () => {
    const alldebrid = await serviceWith({
      magnets: {
        [HASH]: holiday(),
        ['b'.repeat(40)]: { ...holiday(), error: 'MAGNET_TOO_MANY_ACTIVE' },
      },
    });
    const scia = await open(await connected(alldebrid));

    scia.addMagnets([OTHER, MAGNET]);

    await until(() => allDone(scia));
    expect(scia.snapshot().magnets).toMatchObject([
      { status: MagnetStatus.Failed, failure: MagnetFailure.Limit },
    ]);
  });

  it('says a magnet failed when the service could not fetch it, and that an account not premium cannot send one', async () => {
    const failing = await serviceWith({ magnets: { [HASH]: holiday({ fails: true }) } });
    const scia = await open(await connected(failing));
    scia.addMagnets([MAGNET]);
    await until(() => scia.snapshot().magnets[0]?.status === MagnetStatus.Failed);
    expect(scia.snapshot().magnets[0]?.failure).toBe(MagnetFailure.Failed);
    await manager?.close();
    await failing.close();
    await folder.remove();
    folder = await scratchFolder();

    const free = await open(await connected(await serviceWith(), 'free-key-0000000000000000'));
    free.addMagnets([MAGNET]);
    await until(() => free.snapshot().magnets[0]?.status === MagnetStatus.Failed);
    expect(free.snapshot().magnets[0]?.failure).toBe(MagnetFailure.NotPremium);
  });

  describe('added by its .torrent file (#597)', () => {
    const TORRENT = torrentOf('Holiday films');
    const TORRENT_HASH = hashOfTorrent(TORRENT) ?? '';
    const kept = async () => (await readdir(torrents()).catch(() => [])).sort();
    const sentFiles = (to: AllDebridServer) =>
      to.requests.filter(({ url }) => url === '/v4/magnet/upload/file');
    const only = (scia: DownloadManager) => scia.snapshot().magnets[0];

    it('sends the file to the service, named by its hash alone, and downloads what is in it', async () => {
      const alldebrid = await serviceWith({ magnets: { [TORRENT_HASH]: holiday() } });
      const scia = await open(await connected(alldebrid));

      const { magnet, added } = await scia.addTorrent(TORRENT);

      expect(added).toBe(true);
      expect(magnet).toMatchObject({ name: 'Holiday films', status: MagnetStatus.Sending });
      expect(await kept()).toEqual([`${TORRENT_HASH}.torrent`]);
      await until(() => allDone(scia));
      expect(await readFile(join(downloads(), 'Holiday films', 'Day 1', 'beach.mkv'))).toEqual(
        film,
      );
      const [sent, ...others] = sentFiles(alldebrid);
      expect(others).toEqual([]);
      expect(sent?.files).toEqual([
        {
          field: 'files[]',
          name: `${TORRENT_HASH}.torrent`,
          type: 'application/x-bittorrent',
          bytes: TORRENT,
        },
      ]);
      // The row is gone, and what was kept to send it again with it.
      await until(async () => (await kept()).length === 0);
      expect(alldebrid.requests.some(({ url }) => url === '/v4/magnet/upload')).toBe(false);
      const said = `${logged.join('\n')}${JSON.stringify(scia.snapshot().magnets)}`;
      expect(said).not.toContain(TORRENT_HASH);
      expect(said).not.toContain('Holiday');
    });

    it('is one row with a magnet of the same torrent, whichever came first, and with itself', async () => {
      const magnetOfIt = `magnet:?xt=urn:btih:${TORRENT_HASH.toUpperCase()}`;
      const scia = await open(undefined);

      const [first, second] = await Promise.all([
        scia.addTorrent(TORRENT),
        scia.addTorrent(TORRENT),
      ]);
      expect([first.added, second.added]).toEqual([true, false]);
      expect(second.magnet.id).toBe(first.magnet.id);
      expect(scia.addMagnets([magnetOfIt])).toEqual([]);
      expect(scia.snapshot().magnets).toHaveLength(1);

      scia.removeMagnet(first.magnet.id);
      expect(scia.addMagnets([magnetOfIt])).toHaveLength(1);
      expect((await scia.addTorrent(TORRENT)).added).toBe(false);
      expect(scia.snapshot().magnets).toHaveLength(1);
      await until(async () => (await kept()).length === 0);
    });

    it('is one row with the magnet of the account it turns out to be', async () => {
      const alldebrid = await serviceWith({
        magnets: { [TORRENT_HASH]: holiday({ fetchingPolls: 0, unknownFilesAnswers: 1 }) },
        onTheAccount: [TORRENT_HASH],
      });
      // Slow to take the file: the magnet of the account is in the list, its files not told, when
      // it gives the same id.
      alldebrid.misbehave({ slowMs: 300, times: 1, route: 'POST /v4/magnet/upload/file' });
      const scia = await open(await connected(alldebrid));
      const [listed] = await scia.accountMagnets();
      await scia.addTorrent(TORRENT);
      await until(() => sentFiles(alldebrid).length === 1);
      await scia.takeAccountMagnets([listed?.id ?? 0]);
      expect(scia.snapshot().magnets).toHaveLength(2);

      await until(() => scia.snapshot().magnets.length === 1);
      expect(only(scia)).toMatchObject({ status: MagnetStatus.Failed });
      scia.retryMagnet(only(scia)?.id ?? '');
      await until(() => allDone(scia));
      await until(async () => (await kept()).length === 0);
    });

    it('says to connect a service where none is, and is sent once one is, at Retry after a restart', async () => {
      const scia = await open(undefined);
      await scia.addTorrent(TORRENT);
      await until(() => only(scia)?.failure === MagnetFailure.NeedsService);
      await scia.close();

      const alldebrid = await serviceWith({ magnets: { [TORRENT_HASH]: holiday() } });
      const again = await open(await connected(alldebrid));
      expect(only(again)).toMatchObject({ status: MagnetStatus.Failed });
      again.retryMagnet(only(again)?.id ?? '');

      await until(() => allDone(again));
      expect(sentFiles(alldebrid)).toHaveLength(1);
    });

    it('is not sent again by a restart once the service took it', async () => {
      const alldebrid = await serviceWith({
        magnets: { [TORRENT_HASH]: holiday({ fetchingPolls: 1000 }) },
      });
      const scia = await open(await connected(alldebrid));
      await scia.addTorrent(TORRENT);
      await until(() => only(scia)?.status === MagnetStatus.Fetching);
      await scia.close();
      const asked = alldebrid.requests.length;

      const again = await open(await connected(alldebrid));
      await until(() => alldebrid.requests.length > asked + 1);

      expect(only(again)).toMatchObject({ status: MagnetStatus.Fetching });
      expect(sentFiles(alldebrid)).toHaveLength(1);
      expect(await kept()).toEqual([`${TORRENT_HASH}.torrent`]);
    });

    it('fails alone when the service refuses it, and the others added with it go on', async () => {
      const bad = torrentOf('Bad');
      const alldebrid = await serviceWith({
        magnets: {
          [hashOfTorrent(bad) ?? '']: holiday({ error: 'MAGNET_INVALID_FILE' }),
          [TORRENT_HASH]: holiday(),
        },
      });
      const scia = await open(await connected(alldebrid));

      await scia.addTorrent(bad);
      await scia.addTorrent(TORRENT);

      await until(() => allDone(scia));
      expect(scia.snapshot().magnets).toMatchObject([
        { name: 'Bad', status: MagnetStatus.Failed, failure: MagnetFailure.Invalid },
      ]);
    });

    it.each([
      ['MAGNET_INVALID_FILE', MagnetFailure.Invalid, 1],
      ['MAGNET_TOO_MANY_ACTIVE', MagnetFailure.Limit, 1],
      // No answer about the file: tried again, and then given up on.
      [413, MagnetFailure.Unavailable, 3],
    ])(
      'fails alone when the service refuses its whole request, with %s',
      async (uploadRefused, failure, times) => {
        const bad = torrentOf('Bad');
        const badHash = hashOfTorrent(bad) ?? '';
        const alldebrid = await serviceWith({
          magnets: { [badHash]: holiday({ uploadRefused }), [TORRENT_HASH]: holiday() },
        });
        const scia = await open(await connected(alldebrid));

        await scia.addTorrent(bad);
        await scia.addTorrent(TORRENT);

        await until(() => allDone(scia));
        await until(() => only(scia)?.status === MagnetStatus.Failed);
        expect(scia.snapshot().magnets).toMatchObject([{ name: 'Bad', failure }]);
        const tried = sentFiles(alldebrid).map(({ files }) => files?.[0]?.name);
        expect(tried.filter((name) => name === `${badHash}.torrent`)).toHaveLength(times);
        expect(tried.filter((name) => name === `${TORRENT_HASH}.torrent`)).toHaveLength(1);
      },
    );

    it('keeps no magnet waiting while its file goes up', async () => {
      const alldebrid = await serviceWith({
        magnets: { [HASH]: holiday(), [TORRENT_HASH]: holiday({ fetchingPolls: 1000 }) },
      });
      alldebrid.misbehave({ slowMs: 60_000, route: 'POST /v4/magnet/upload/file' });
      const scia = await open(await connected(alldebrid));
      await scia.addTorrent(TORRENT);
      await until(() => sentFiles(alldebrid).length === 1);

      scia.addMagnets([MAGNET]);

      await until(() => allDone(scia));
      expect(scia.snapshot().magnets).toMatchObject([{ status: MagnetStatus.Sending }]);
    });

    it('waits, however long, for a service that answers nothing, and records it once (#832)', async () => {
      const alldebrid = await serviceWith({ magnets: { [TORRENT_HASH]: holiday() } });
      alldebrid.misbehave({ status: 503 });
      const scia = await open(await connected(alldebrid));
      await scia.addTorrent(TORRENT);

      await until(() => only(scia)?.failure === MagnetFailure.Unavailable);
      const before = sentFiles(alldebrid).length;
      await until(() => sentFiles(alldebrid).length > before);
      let changed = false;
      void scia.nextChange(await scia.nextChange(-1)).then(() => {
        changed = true;
      });
      await until(() => sentFiles(alldebrid).length > before + 5);
      expect(changed).toBe(false);
      expect(only(scia)).toMatchObject({
        status: MagnetStatus.Sending,
        failure: MagnetFailure.Unavailable,
      });
      alldebrid.misbehave(undefined);

      await until(() => allDone(scia));
    });

    it('is sent at a later turn when the service could not be asked', async () => {
      const alldebrid = await serviceWith({ magnets: { [TORRENT_HASH]: holiday() } });
      alldebrid.misbehave({ status: 503, times: 1, route: 'POST /v4/magnet/upload/file' });
      const scia = await open(await connected(alldebrid));
      await scia.addTorrent(TORRENT);

      await until(() => allDone(scia));
      expect(sentFiles(alldebrid)).toHaveLength(2);
    });

    it('says that its file is gone when it is, and leaves the others be', async () => {
      const scia = await open(undefined);
      await scia.addTorrent(TORRENT);
      await until(() => only(scia)?.status === MagnetStatus.Failed);
      await scia.close();
      await rm(join(torrents(), `${TORRENT_HASH}.torrent`));

      const alldebrid = await serviceWith({ magnets: { [HASH]: holiday() } });
      const again = await open(await connected(alldebrid));
      again.retryMagnet(only(again)?.id ?? '');
      again.addMagnets([MAGNET]);

      await until(() => allDone(again));
      expect(again.snapshot().magnets).toMatchObject([{ failure: MagnetFailure.TorrentLost }]);
      expect(sentFiles(alldebrid)).toEqual([]);
      expect(logged.join('\n')).not.toContain(TORRENT_HASH);
    });

    it('is sent on its row when it failed and is added again, with the file given (#842)', async () => {
      const scia = await open(undefined);
      const { magnet } = await scia.addTorrent(TORRENT);
      await until(() => only(scia)?.status === MagnetStatus.Failed);
      await scia.close();
      await rm(join(torrents(), `${TORRENT_HASH}.torrent`));
      const alldebrid = await serviceWith({ magnets: { [TORRENT_HASH]: holiday() } });
      const again = await open(await connected(alldebrid));

      const { magnet: given, added } = await again.addTorrent(TORRENT);

      expect(given).toMatchObject({ id: magnet.id, status: MagnetStatus.Sending, failure: null });
      expect(added).toBe(false);
      await until(() => allDone(again));
      expect(sentFiles(alldebrid)).toHaveLength(1);
    });

    it('sends what was given last of a torrent whose row failed, its file or its magnet (#842)', async () => {
      const magnetOfIt = `magnet:?xt=urn:btih:${TORRENT_HASH}`;
      const alldebrid = await serviceWith({
        magnets: { [TORRENT_HASH]: holiday({ fetchingPolls: 1, fails: true }) },
      });
      const scia = await open(await connected(alldebrid));
      const failed = () => until(() => only(scia)?.status === MagnetStatus.Failed);
      const sent = () => [uploads(alldebrid).length, sentFiles(alldebrid).length];
      scia.addMagnets([magnetOfIt]);
      await failed();
      expect(sent()).toEqual([1, 0]);

      await scia.addTorrent(TORRENT);
      await failed();
      expect(sent()).toEqual([1, 1]);
      expect(await kept()).toHaveLength(1);

      scia.addMagnets([magnetOfIt]);
      await failed();
      expect(sent()).toEqual([2, 1]);
      await until(async () => (await kept()).length === 0);
    });

    // A state an older Scia wrote back without what it does not know (#597).
    it('says that its file is gone of a row that names none, also after Retry', async () => {
      const first = await open(undefined);
      await first.addTorrent(TORRENT);
      await first.close();
      const store = new JsonStateStore(statePath());
      const state = await store.load();
      for (const record of state?.magnets ?? []) {
        Object.assign(record, { torrent: null, status: MagnetStatus.Sending, failure: null });
      }
      if (state !== undefined) await store.save(state);

      const scia = await open(await connected(await serviceWith()));
      await until(() => only(scia)?.failure === MagnetFailure.TorrentLost);
      scia.retryMagnet(only(scia)?.id ?? '');

      await until(() => only(scia)?.failure === MagnetFailure.TorrentLost);
    });

    it('keeps the file of a row added while one of the same torrent is taken off the disk', async () => {
      await mkdir(torrents(), { recursive: true });
      await writeFile(join(torrents(), `${TORRENT_HASH}.torrent`), 'left behind');
      // Added as the engine starts, which takes off what was left.
      const scia = await open(undefined);
      const [first, second] = [scia.addTorrent(TORRENT), scia.addTorrent(TORRENT)];
      // Removed while it is being added again.
      scia.removeMagnet((await first).magnet.id);

      expect((await second).added).toBe(true);
      await scia.close();
      expect(await readFile(join(torrents(), `${TORRENT_HASH}.torrent`))).toEqual(TORRENT);
    });

    it('leaves the files of no row on the disk only until the next start', async () => {
      const scia = await open(undefined);
      await scia.addTorrent(TORRENT);
      await scia.close();
      await writeFile(join(torrents(), `${HASH}.torrent`), 'left behind');
      await writeFile(join(torrents(), 'notes.txt'), 'not one of Scia’s');

      await open(undefined);

      await until(async () => (await kept()).length === 2);
      expect(await kept()).toEqual([`${TORRENT_HASH}.torrent`, 'notes.txt'].sort());
    });

    it('is refused when it is not a torrent, with nothing added and nothing kept', async () => {
      const scia = await open(undefined);

      await expect(scia.addTorrent(Buffer.from('<!doctype html>'))).rejects.toMatchObject({
        refusal: 'NOT_A_TORRENT',
      });

      expect(scia.snapshot().magnets).toEqual([]);
      expect(await kept()).toEqual([]);
    });
  });

  it('goes on waiting for a magnet after a restart, without sending it again', async () => {
    const alldebrid = await serviceWith({ magnets: { [HASH]: holiday({ fetchingPolls: 1000 }) } });
    const integrations = await connected(alldebrid);
    const first = await open(integrations);
    first.addMagnets([MAGNET]);
    await until(() => first.snapshot().magnets[0]?.status === MagnetStatus.Fetching);
    await first.close();

    const again = await open(integrations);

    expect(again.snapshot().magnets).toMatchObject([
      { name: 'Holiday films', status: MagnetStatus.Fetching },
    ]);
    const asked = alldebrid.requests.length;
    await until(() => alldebrid.requests.length > asked + 1);
    expect(
      alldebrid.requests.filter((request) => request.url === '/v4/magnet/upload'),
    ).toHaveLength(1);
  });

  it('stops waiting for a magnet that is removed, and keeps nothing of it', async () => {
    const alldebrid = await serviceWith({ magnets: { [HASH]: holiday({ fetchingPolls: 1000 }) } });
    const scia = await open(await connected(alldebrid));
    const [added] = scia.addMagnets([MAGNET]);
    await until(() => scia.snapshot().magnets[0]?.status === MagnetStatus.Fetching);

    scia.removeMagnet(added?.id ?? '');

    expect(scia.snapshot().magnets).toEqual([]);
    await scia.close();
    expect(await readFile(statePath(), 'utf8')).not.toContain(HASH);
  });

  it("takes the service's name for a magnet once the service has read it", async () => {
    const alldebrid = await serviceWith({
      magnets: { [HASH]: holiday({ nameAtUpload: 'noname', fetchingPolls: 1000 }) },
    });
    const scia = await open(await connected(alldebrid));

    scia.addMagnets([`magnet:?xt=urn:btih:${HASH}`]);

    expect(scia.snapshot().magnets[0]?.name).toBe(HASH);
    await until(() => scia.snapshot().magnets[0]?.status === MagnetStatus.Fetching);
    await until(() => scia.snapshot().magnets[0]?.name === 'Holiday films');
  });

  it('waits on while the service cannot be asked for a while, and says so meanwhile', async () => {
    const alldebrid = await serviceWith();
    alldebrid.misbehave({ status: 503, times: 12 });
    const scia = await open(await connected(alldebrid));

    scia.addMagnets([MAGNET]);

    await until(() => scia.snapshot().magnets[0]?.failure === MagnetFailure.Unavailable);
    expect(scia.snapshot().magnets[0]?.status).toBe(MagnetStatus.Sending);
    await until(() => allDone(scia));
    // Twelve refusals and three downloads: once more than vitest's five seconds on CI's Windows.
  }, 20_000);

  it('fails a magnet whose files the service answers with a code Scia does not know, as its upload would', async () => {
    const alldebrid = await serviceWith({
      magnets: { [HASH]: holiday({ unknownFilesAnswers: 1 }) },
    });
    const scia = await open(await connected(alldebrid));

    scia.addMagnets([MAGNET]);

    await until(() => scia.snapshot().magnets[0]?.status === MagnetStatus.Failed);
    expect(scia.snapshot().magnets[0]?.failure).toBe(MagnetFailure.Unavailable);
    expect(scia.snapshot().downloads).toEqual([]);
  });

  it('says a magnet failed when it is gone from the account', async () => {
    const alldebrid = await serviceWith({ magnets: { [HASH]: holiday({ fetchingPolls: 1000 }) } });
    const scia = await open(await connected(alldebrid));
    scia.addMagnets([MAGNET]);
    await until(() => scia.snapshot().magnets[0]?.status === MagnetStatus.Fetching);

    alldebrid.forgetMagnets();

    await until(() => scia.snapshot().magnets[0]?.status === MagnetStatus.Failed);
    expect(scia.snapshot().magnets[0]).toMatchObject({
      failure: MagnetFailure.Failed,
      bytesPerSecond: 0,
    });
  });

  it('makes no downloads of a magnet removed while its files were asked for', async () => {
    const alldebrid = await serviceWith({ magnets: { [HASH]: holiday({ fetchingPolls: 0 }) } });
    const scia = await open(await connected(alldebrid));
    // Sent, where it is, then its files: each slow to come.
    alldebrid.misbehave({ slowMs: 300, times: 3 });
    const [added] = scia.addMagnets([MAGNET]);
    await until(() => alldebrid.requests.some((request) => request.url === '/v4/magnet/files'));

    scia.removeMagnet(added?.id ?? '');

    // The files come 300 ms after they were asked for: without the magnet, they make nothing.
    await expect(until(() => scia.snapshot().downloads.length > 0, 1000)).rejects.toThrow(
      'never held',
    );
  });

  it('downloads the files of a magnet whose id the service writes as text (#832)', async () => {
    const scia = await open(await connected(await serviceWith({ magnetIdsAsText: true })));

    scia.addMagnets([MAGNET]);

    await until(() => allDone(scia));
    expect(scia.snapshot().magnets).toEqual([]);
  });

  it('records no change while the service says of a magnet what it said before (#832)', async () => {
    const alldebrid = await serviceWith({ magnets: { [HASH]: holiday({ fetchingPolls: 1e6 }) } });
    const scia = await open(await connected(alldebrid));
    const asked = () =>
      alldebrid.requests.filter((request) => request.url === '/v4.1/magnet/status').length;
    scia.addMagnets([MAGNET]);
    await until(() => (scia.snapshot().magnets[0]?.bytesPerSecond ?? 0) > 0);
    // The turn that brought it has ended once the service is asked again.
    const before = asked();
    await until(() => asked() > before);

    let changed = false;
    void scia.nextChange(await scia.nextChange(-1)).then(() => {
      changed = true;
    });
    await until(() => asked() > before + 5);

    expect(changed).toBe(false);
  });

  it('asks the service nothing more once no magnet waits', async () => {
    const alldebrid = await serviceWith();
    const scia = await open(await connected(alldebrid));
    scia.addMagnets([MAGNET]);
    await until(() => allDone(scia));
    const asked = alldebrid.requests.filter((request) => request.url.includes('/magnet/')).length;

    // Nothing runs, nothing waits: the list stays as it is.
    let changed = false;
    void scia.nextChange(await scia.nextChange(-1)).then(() => {
      changed = true;
    });

    // At the pace of this spec — every 5 ms — forty turns would come in this time.
    await expect(
      until(
        () =>
          changed ||
          alldebrid.requests.filter((request) => request.url.includes('/magnet/')).length > asked,
        200,
      ),
    ).rejects.toThrow('never held');
  });

  it('asks for the files of every magnet ready in one turn in one request', async () => {
    const hashes = ['c', 'd', 'e'].map((letter) => letter.repeat(40));
    const alldebrid = await serviceWith({
      magnets: Object.fromEntries(
        hashes.map((hash, index) => [
          hash,
          {
            name: `Pack ${String(index)}`,
            size: readme.length,
            fetchingPolls: 0,
            files: [{ n: 'readme.txt', s: readme.length, l: 'https://alldebrid.com/f/readme' }],
          },
        ]),
      ),
    });
    const scia = await open(await connected(alldebrid));

    scia.addMagnets(hashes.map((hash) => `magnet:?xt=urn:btih:${hash}`));

    await until(
      () =>
        scia.snapshot().downloads.length === 3 &&
        scia.snapshot().downloads.every((each) => each.status === DownloadStatus.Completed),
    );
    const asked = alldebrid.requests.filter((request) => request.url === '/v4/magnet/files');
    expect(asked.map((request) => request.lists['id[]']?.length)).toEqual([3]);
  });

  it('fails a magnet whose list of files it cannot take, and asks about it no more', async () => {
    const alldebrid = await serviceWith({
      magnets: {
        [HASH]: holiday({ fetchingPolls: 0, files: [{ n: 'x', s: 1, l: 'javascript:alert(1)' }] }),
      },
    });
    const scia = await open(await connected(alldebrid));

    scia.addMagnets([MAGNET]);

    await until(() => scia.snapshot().magnets[0]?.status === MagnetStatus.Failed);
    expect(scia.snapshot().magnets[0]?.failure).toBe(MagnetFailure.Unreadable);
    expect(alldebrid.requests.filter((request) => request.url === '/v4/magnet/files')).toHaveLength(
      1,
    );
  });

  it("makes a magnet's folder once when the service's tree starts with it", async () => {
    const rooted = holiday({ files: [{ n: 'Holiday films', e: holiday().files }] });
    const scia = await open(await connected(await serviceWith({ magnets: { [HASH]: rooted } })));

    scia.addMagnets([MAGNET]);

    await until(() => allDone(scia));
    const root = join(downloads(), 'Holiday films');
    expect((await readdir(root)).sort()).toEqual(['Day 1', 'readme.txt']);
    expect(Buffer.compare(await readFile(join(root, 'Day 1', 'beach.mkv')), film)).toBe(0);
  });

  // A title's dot begins no extension (#780).
  it.each(['Holiday films', 'Golden hour. Day 3'])(
    'puts the files of "%s" in a folder of their own when a file stands where its folder goes',
    async (name) => {
      await mkdir(downloads(), { recursive: true });
      await writeFile(join(downloads(), name), 'a file of the same name');
      const service = await serviceWith({ magnets: { [HASH]: holiday({ name }) } });
      const scia = await open(await connected(service));

      scia.addMagnets([MAGNET]);

      await until(() => allDone(scia));
      const root = join(downloads(), `${name} (1)`);
      expect(Buffer.compare(await readFile(join(root, 'Day 1', 'beach.mkv')), film)).toBe(0);
      expect(await readFile(join(downloads(), name), 'utf8')).toBe('a file of the same name');
    },
  );

  it('shares no name between its folder and the files on their way there, before and after it (#794)', async () => {
    const going = await startRangeServer({ body: film, holdAfterBytes: 1 });
    hosts.push(going);
    const called = (name: string) => going.url.replace('sample.bin', encodeURIComponent(name));
    // Every file below a folder of the magnet's: its own folder holds none.
    const files = holiday().files.slice(1);
    const scia = await open(
      await connected(await serviceWith({ magnets: { [HASH]: holiday({ files }) } })),
    );
    // One place alone: what comes after the first waits, named or not.
    scia.updateSettings({ maxConcurrentDownloads: 1 });
    const [first] = scia.add({ urls: [called('Holiday films')] });
    await until(() => scia.find(first!.id).totalBytes !== null);
    scia.addMagnets([MAGNET]);
    await until(() => scia.snapshot().downloads.length === 3);
    expect(scia.snapshot().groups.map(({ name }) => name)).toEqual(['Holiday films (1)']);
    const ids = scia.snapshot().downloads.flatMap(({ id, group }) => (group === null ? [] : id));
    await scia.pauseMany(ids);

    const [last] = scia.add({ urls: [called('Holiday films (1)')] });
    going.release();
    await until(() => scia.find(last!.id).status === DownloadStatus.Completed);
    scia.resumeMany(ids);
    await until(() =>
      scia.snapshot().downloads.every(({ status }) => status === DownloadStatus.Completed),
    );

    expect((await readdir(downloads())).sort()).toEqual([
      'Holiday films',
      'Holiday films (1)',
      'Holiday films (1) (1)',
    ]);
    expect(await readFile(join(downloads(), 'Holiday films (1)', 'Day 1', 'beach.mkv'))).toEqual(
      film,
    );
  });

  it('keeps every file of a magnet under its folder, whatever names its tree gives', async () => {
    const hostile = {
      name: '..',
      size: 3 * readme.length,
      fetchingPolls: 0,
      files: [
        {
          n: '..',
          e: [{ n: '../../evil1.txt', s: readme.length, l: 'https://alldebrid.com/f/readme' }],
        },
        {
          n: 'C:\\Windows',
          e: [{ n: 'CON', s: readme.length, l: 'https://alldebrid.com/f/readme' }],
        },
        {
          n: '.',
          e: [{ n: '/etc/evil3.txt', s: readme.length, l: 'https://alldebrid.com/f/readme' }],
        },
      ],
    };
    const scia = await open(await connected(await serviceWith({ magnets: { [HASH]: hostile } })));

    scia.addMagnets([`magnet:?xt=urn:btih:${HASH}`]);

    await until(
      () =>
        scia.snapshot().downloads.length === 3 &&
        scia.snapshot().downloads.every((each) => each.status === DownloadStatus.Completed),
    );
    // Nothing beside the engine's data and the download folder; everything under the magnet's.
    expect((await readdir(folder.path)).sort()).toEqual(['data', 'downloads']);
    expect(await readdir(downloads())).toEqual(['download']);
    for (const each of scia.snapshot().downloads) {
      expect(each.directory.startsWith(join(downloads(), 'download'))).toBe(true);
      expect(Buffer.compare(await readFile(join(each.directory, each.fileName)), readme)).toBe(0);
    }
  });

  it('says nothing of a size before the service has read the torrent', async () => {
    const alldebrid = await serviceWith({
      magnets: { [HASH]: holiday({ size: 0, nameAtUpload: 'noname', fetchingPolls: 1000 }) },
    });
    const scia = await open(await connected(alldebrid));

    scia.addMagnets([MAGNET]);

    await until(() => scia.snapshot().magnets[0]?.status === MagnetStatus.Fetching);
    expect(scia.snapshot().magnets[0]?.totalBytes).toBeNull();
  });

  it("keeps the service's id once it is given, and says no size, before the service says where the magnet is", async () => {
    const alldebrid = await serviceWith({ magnets: { [HASH]: holiday({ size: 0 }) } });
    alldebrid.misbehave({ silent: true, route: 'POST /v4.1/magnet/status' });
    // What the engine asks its store to keep, read where it is asked: reading state.json while
    // the store renames a new one onto it makes the rename fail on Windows.
    const saved: PersistedState[] = [];
    const store = new JsonStateStore(statePath());
    const scia = await open(await connected(alldebrid), {
      load: () => store.load(),
      save: (state) => {
        saved.push(structuredClone(state));
        return store.save(state);
      },
    });

    scia.addMagnets([MAGNET]);

    // The engine may stop at any moment while the service is asked: what it has kept says the
    // magnet was sent, and a restart waits for it instead of sending it again.
    await until(() => typeof saved.at(-1)?.magnets[0]?.serviceId === 'number', 5000);
    expect(scia.snapshot().magnets[0]).toMatchObject({
      status: MagnetStatus.Fetching,
      totalBytes: null,
    });
  });

  // One answer in passing would have cost the person a Retry (#911).
  it.each([
    ['leaves its files out of its answer', { leftOutOfFiles: (answer: number) => answer <= 3 }],
    [
      'writes its state in a way Scia cannot read',
      { unreadableState: (answer: number) => answer <= 3 },
    ],
  ])('waits on when the service %s for a while, and says so meanwhile', async (_, odd) => {
    const alldebrid = await serviceWith({ magnets: { [HASH]: holiday(odd) } });
    const scia = await open(await connected(alldebrid));

    scia.addMagnets([MAGNET]);

    await until(() => scia.snapshot().magnets[0]?.failure === MagnetFailure.Unavailable);
    expect(scia.snapshot().magnets[0]?.status).toBe(MagnetStatus.Fetching);
    await until(() => allDone(scia));
  });

  it('counts only the odd answers that come one after the other', async () => {
    const asked = { times: 0 };
    const alldebrid = await serviceWith({
      magnets: {
        [HASH]: holiday({
          fetchingPolls: 1000,
          unreadableState: (answer) => {
            asked.times = answer;
            return answer % 10 !== 0;
          },
        }),
      },
    });
    const scia = await open(await connected(alldebrid));

    scia.addMagnets([MAGNET]);

    await until(() => asked.times > 40);
    expect(scia.snapshot().magnets[0]?.status).toBe(MagnetStatus.Fetching);
  });

  it('does not count as time gone by the turns that pastes start at once', async () => {
    const asked = { times: 0 };
    const alldebrid = await serviceWith({
      magnets: {
        [HASH]: holiday({
          unreadableState: (answer) => {
            asked.times = answer;
            return true;
          },
        }),
      },
    });
    const scia = await open(await connected(alldebrid), undefined, 60_000);
    scia.addMagnets([MAGNET]);
    await until(() => asked.times === 1);

    for (let paste = 1; paste <= 15; paste += 1) {
      scia.addMagnets([`magnet:?xt=urn:btih:${String(paste).padStart(40, '0')}`]);
      await until(() => asked.times > paste);
    }

    const first = scia.snapshot().magnets.find(({ name }) => name === 'Holiday films');
    expect(first?.status).toBe(MagnetStatus.Fetching);
  });

  it('fails a magnet the service goes on leaving out of its answer about files, as its upload would', async () => {
    const alldebrid = await serviceWith({
      magnets: { [HASH]: holiday({ leftOutOfFiles: () => true }) },
    });
    const scia = await open(await connected(alldebrid));

    scia.addMagnets([MAGNET]);

    await until(() => scia.snapshot().magnets[0]?.status === MagnetStatus.Failed);
    expect(scia.snapshot().magnets[0]?.failure).toBe(MagnetFailure.Unavailable);
    expect(scia.snapshot().downloads).toEqual([]);
  });

  it('fails a magnet of its own whose state the service goes on writing in a way Scia cannot read, as one it could not ask about', async () => {
    const alldebrid = await serviceWith({
      magnets: { [HASH]: holiday({ unreadableState: () => true }) },
    });
    const scia = await open(await connected(alldebrid));

    scia.addMagnets([MAGNET]);

    await until(() => scia.snapshot().magnets[0]?.status === MagnetStatus.Failed);
    expect(scia.snapshot().magnets[0]?.failure).toBe(MagnetFailure.Unavailable);
  });

  it('puts a file of a magnet under a free name when one of its name is already in its folder', async () => {
    const root = join(downloads(), 'Holiday films');
    await mkdir(root, { recursive: true });
    await writeFile(join(root, 'readme.txt'), 'kept as it was');
    const scia = await open(await connected(await serviceWith()));

    scia.addMagnets([MAGNET]);

    await until(() => allDone(scia));
    const readmes = scia.snapshot().downloads.filter((each) => each.directory === root);
    expect(readmes).toHaveLength(1);
    expect(readmes[0]?.fileName).not.toBe('readme.txt');
    expect(Buffer.compare(await readFile(join(root, readmes[0]?.fileName ?? '')), readme)).toBe(0);
    expect(await readFile(join(root, 'readme.txt'), 'utf8')).toBe('kept as it was');
  });

  describe('of one file (#150)', () => {
    function oneFile(files: SimulatedMagnet['files']): SimulatedMagnet {
      return { name: 'Beach film', size: film.length, fetchingPolls: 0, files };
    }
    const beach = { n: 'beach.mkv', s: film.length, l: 'https://alldebrid.com/f/beach' };

    it('puts its file straight into the download folder, with no folder of its own', async () => {
      const scia = await open(
        await connected(await serviceWith({ magnets: { [HASH]: oneFile([beach]) } })),
      );

      scia.addMagnets([MAGNET]);

      await until(() => scia.snapshot().downloads[0]?.status === DownloadStatus.Completed);
      expect(scia.snapshot().downloads).toHaveLength(1);
      expect(scia.snapshot().downloads[0]).toMatchObject({
        directory: downloads(),
        fileName: 'beach.mkv',
      });
      expect(await readdir(downloads())).toEqual(['beach.mkv']);
      expect(Buffer.compare(await readFile(join(downloads(), 'beach.mkv')), film)).toBe(0);
      expect(scia.snapshot().magnets).toEqual([]);
    });

    it('leaves out the folders its tree puts the file in', async () => {
      const scia = await open(
        await connected(
          await serviceWith({
            magnets: { [HASH]: oneFile([{ n: 'Disc 1', e: [{ n: 'Video', e: [beach] }] }]) },
          }),
        ),
      );

      scia.addMagnets([MAGNET]);

      await until(() => scia.snapshot().downloads[0]?.status === DownloadStatus.Completed);
      expect(await readdir(downloads())).toEqual(['beach.mkv']);
      expect(Buffer.compare(await readFile(join(downloads(), 'beach.mkv')), film)).toBe(0);
    });

    it('puts its file under a free name when one of its name is already in the download folder', async () => {
      await mkdir(downloads(), { recursive: true });
      await writeFile(join(downloads(), 'beach.mkv'), 'kept as it was');
      const scia = await open(
        await connected(await serviceWith({ magnets: { [HASH]: oneFile([beach]) } })),
      );

      scia.addMagnets([MAGNET]);

      await until(() => scia.snapshot().downloads[0]?.status === DownloadStatus.Completed);
      const [only] = scia.snapshot().downloads;
      expect(only?.directory).toBe(downloads());
      expect(only?.fileName).not.toBe('beach.mkv');
      expect(Buffer.compare(await readFile(join(downloads(), only?.fileName ?? '')), film)).toBe(0);
      expect(await readFile(join(downloads(), 'beach.mkv'), 'utf8')).toBe('kept as it was');
    });

    it('keeps its file in the download folder whatever name the tree gives it', async () => {
      const scia = await open(
        await connected(
          await serviceWith({
            magnets: {
              [HASH]: oneFile([{ n: '..', e: [{ ...beach, n: '../../evil.mkv' }] }]),
            },
          }),
        ),
      );

      scia.addMagnets([MAGNET]);

      await until(() => scia.snapshot().downloads[0]?.status === DownloadStatus.Completed);
      expect((await readdir(folder.path)).sort()).toEqual(['data', 'downloads']);
      const [only] = scia.snapshot().downloads;
      expect(only?.directory).toBe(downloads());
      expect(await readdir(downloads())).toEqual([only?.fileName]);
    });

    it('puts the one file of a magnet of the account straight into the download folder too', async () => {
      const alldebrid = await serviceWith({
        magnets: { [HASH]: oneFile([{ n: 'Disc 1', e: [beach] }]) },
        onTheAccount: [HASH],
      });
      const scia = await open(await connected(alldebrid));
      const [listed] = await scia.accountMagnets();

      await scia.takeAccountMagnets([listed?.id ?? 0]);

      await until(() => scia.snapshot().downloads[0]?.status === DownloadStatus.Completed);
      expect(await readdir(downloads())).toEqual(['beach.mkv']);
      expect(scia.snapshot().downloads).toMatchObject([{ accountMagnet: listed?.id, group: null }]);
    });
  });

  it('sends a magnet pasted while the service is asked about another as soon as that ends', async () => {
    const alldebrid = await serviceWith({
      magnets: {
        [HASH]: holiday({ fetchingPolls: 1000 }),
        ['b'.repeat(40)]: holiday({ name: 'Other', fetchingPolls: 1000 }),
      },
    });
    manager = await DownloadManager.open({
      source,
      store: new JsonStateStore(statePath()),
      defaultDirectory: downloads(),
      logger,
      // A pace far longer than the spec: what is sent within it is sent at once.
      magnetPollMs: 60_000,
      ...(await (async () => {
        const integrations = await connected(alldebrid);
        return { resolver: integrations, magnets: integrations };
      })()),
    });
    const scia = manager;
    // The first magnet's turn is slow: the second is pasted while it runs.
    alldebrid.misbehave({ slowMs: 300, times: 2 });
    scia.addMagnets([MAGNET]);
    await until(() => alldebrid.requests.length > 0);

    scia.addMagnets([OTHER]);

    await until(
      () =>
        alldebrid.requests.filter((request) => request.url === '/v4/magnet/upload').length === 2,
      3000,
    );
  });

  describe('of the account (#138)', () => {
    const CONCERT = 'c'.repeat(40);
    it('lists every magnet of the account, also one added elsewhere, and names the one of its list as the account does', async () => {
      const alldebrid = await serviceWith({
        magnets: {
          [HASH]: holiday({ fetchingPolls: 0 }),
          [CONCERT]: holiday({ name: 'Concert', fetchingPolls: 1000 }),
        },
        onTheAccount: [HASH],
      });
      const scia = await open(await connected(alldebrid));
      scia.addMagnets([`magnet:?xt=urn:btih:${CONCERT}`]);
      await until(() => scia.snapshot().magnets[0]?.status === MagnetStatus.Fetching);

      const listed = await scia.accountMagnets();

      const size = holiday().size;
      expect(listed).toEqual([
        {
          id: expect.any(Number) as unknown,
          name: 'Holiday films',
          stage: MagnetStage.Ready,
          totalBytes: size,
          downloadedBytes: size,
          bytesPerSecond: 0,
          addedAt: '2023-11-14T22:13:20.000Z',
        },
        {
          id: expect.any(Number) as unknown,
          name: 'Concert',
          stage: MagnetStage.Fetching,
          totalBytes: size,
          downloadedBytes: Math.floor(size / 2),
          bytesPerSecond: 1_048_576,
          addedAt: '2023-11-14T22:13:20.000Z',
        },
      ]);
      expect(scia.snapshot().magnets.map((magnet) => magnet.accountMagnet)).toEqual([
        listed[1]?.id,
      ]);
    });

    it('downloads the files of a ready magnet of the account into its folder, and sends it nowhere', async () => {
      const alldebrid = await serviceWith({
        magnets: { [HASH]: holiday({ fetchingPolls: 0 }) },
        onTheAccount: [HASH],
      });
      const scia = await open(await connected(alldebrid));
      const [listed] = await scia.accountMagnets();

      expect(await scia.takeAccountMagnets([listed?.id ?? 0])).toEqual([
        { id: listed?.id, refusal: null },
      ]);

      expect(scia.snapshot().magnets).toMatchObject([
        { name: 'Holiday films', status: MagnetStatus.Fetching },
      ]);
      await until(() => allDone(scia));
      const root = join(downloads(), 'Holiday films');
      expect(Buffer.compare(await readFile(join(root, 'Day 1', 'beach.mkv')), film)).toBe(0);
      expect(scia.snapshot().magnets).toEqual([]);
      expect(uploads(alldebrid)).toEqual([]);
    });

    it('says of each file which magnet of the account it came from, pasted or taken, and after a restart', async () => {
      const alldebrid = await serviceWith({
        magnets: {
          [HASH]: holiday({ fetchingPolls: 0 }),
          [CONCERT]: holiday({ fetchingPolls: 0 }),
        },
        onTheAccount: [HASH],
      });
      const integrations = await connected(alldebrid);
      const first = await open(integrations);
      const three = (id: number | undefined) => [id, id, id];
      const cameFrom = (scia: DownloadManager) =>
        scia.snapshot().downloads.map((download) => download.accountMagnet);
      const [taken] = await first.accountMagnets();
      await first.takeAccountMagnets([taken?.id ?? 0]);
      await until(() => allDone(first));
      expect(cameFrom(first)).toEqual(three(taken?.id));

      first.addMagnets([`magnet:?xt=urn:btih:${CONCERT}`]);
      await until(() => first.snapshot().downloads.length === 6 && allSettled(first));
      const pasted = (await first.accountMagnets()).find((magnet) => magnet.id !== taken?.id);
      const both = [...three(taken?.id), ...three(pasted?.id)];
      expect(cameFrom(first)).toEqual(both);
      await first.close();

      expect(cameFrom(await open(integrations))).toEqual(both);
    });

    it('refuses a magnet the account does not have, and one the service is still fetching', async () => {
      const alldebrid = await serviceWith({
        magnets: { [HASH]: holiday({ fetchingPolls: 1000 }) },
        onTheAccount: [HASH],
      });
      const scia = await open(await connected(alldebrid));
      const [fetching] = await scia.accountMagnets();

      expect(await scia.takeAccountMagnets([424_242, fetching?.id ?? 0])).toEqual([
        { id: 424_242, refusal: AccountMagnetRefusal.Gone },
        { id: fetching?.id, refusal: AccountMagnetRefusal.NotReady },
      ]);
      expect(scia.snapshot().magnets).toEqual([]);
    });

    it('takes a magnet of the account once, however often it is asked for at once', async () => {
      const alldebrid = await serviceWith({
        magnets: { [HASH]: holiday({ fetchingPolls: 0 }) },
        onTheAccount: [HASH],
      });
      const scia = await open(await connected(alldebrid));
      const [listed] = await scia.accountMagnets();

      const both = await Promise.all([
        scia.takeAccountMagnets([listed?.id ?? 0]),
        scia.takeAccountMagnets([listed?.id ?? 0]),
      ]);

      expect(both.flat().map(({ refusal }) => refusal)).toEqual([
        null,
        AccountMagnetRefusal.InList,
      ]);
      await until(() => allDone(scia));
      expect(scia.snapshot().downloads).toHaveLength(3);
    });

    it('takes several magnets of the account out of one answer of the service, and says why not of the others (#596)', async () => {
      const [other, slow] = ['b'.repeat(40), 'c'.repeat(40)];
      const alldebrid = await serviceWith({
        magnets: {
          [HASH]: holiday({ fetchingPolls: 0 }),
          [other]: holiday({ fetchingPolls: 0, name: 'Concert' }),
          [slow]: holiday({ fetchingPolls: 1000, name: 'Slow' }),
        },
        onTheAccount: [HASH, other, slow],
      });
      const scia = await open(await connected(alldebrid));
      const idOf = new Map((await scia.accountMagnets()).map(({ name, id }) => [name, id]));
      const [first = 0, second = 0, fetching = 0] = ['Holiday films', 'Concert', 'Slow'].map(
        (name) => idOf.get(name),
      );
      await scia.takeAccountMagnets([first]);
      const asked = () =>
        alldebrid.requests.filter((request) => request.url.includes('/magnet/status')).length;
      const before = asked();

      const taken = scia.takeAccountMagnets([first, second, second, fetching, 424_242]);

      expect(await taken).toEqual([
        { id: first, refusal: 'IN_LIST' },
        { id: second, refusal: null },
        { id: fetching, refusal: 'NOT_READY' },
        { id: 424_242, refusal: 'GONE' },
      ]);
      // One for them all, and at most a turn or two of the watch meanwhile: not one for each.
      expect(asked() - before).toBeLessThan(4);
      // The three files of each of the two.
      const files = () => scia.snapshot().downloads;
      await until(() => files().length === 6);
      await until(() => files().every((each) => each.status === DownloadStatus.Completed));
      expect(new Set(files().map((each) => each.accountMagnet))).toEqual(new Set([first, second]));
    });

    it('asks again about a magnet of the account that failed, at Retry, and never sends it', async () => {
      const alldebrid = await serviceWith({
        magnets: { [HASH]: holiday({ fetchingPolls: 0, leftOutOfFiles: () => true }) },
        onTheAccount: [HASH],
      });
      const scia = await open(await connected(alldebrid));
      const [listed] = await scia.accountMagnets();
      await scia.takeAccountMagnets([listed?.id ?? 0]);
      await until(() => scia.snapshot().magnets[0]?.status === MagnetStatus.Failed);
      const filesAsked = () =>
        alldebrid.requests.filter((request) => request.url === '/v4/magnet/files').length;
      const before = filesAsked();

      scia.retryMagnet(scia.snapshot().magnets[0]?.id ?? '');

      // Its odd answers are counted anew: twelve more at least, and one more for each turn that came
      // too early to count.
      await until(() => filesAsked() >= before + 12);
      await until(() => scia.snapshot().magnets[0]?.status === MagnetStatus.Failed);
      expect(uploads(alldebrid)).toEqual([]);
    });

    // Settled once every magnet left the list: a second row of the same torrent would have made
    // its files downloads too.
    const allSettled = (scia: DownloadManager) =>
      scia.snapshot().magnets.length === 0 &&
      scia.snapshot().downloads.length >= 3 &&
      scia.snapshot().downloads.every((each) => each.status === DownloadStatus.Completed);

    it('keeps one row for a magnet taken from the account and then pasted, and downloads its files once', async () => {
      const alldebrid = await serviceWith({
        magnets: { [HASH]: holiday({ fetchingPolls: 0 }) },
        onTheAccount: [HASH],
      });
      // Slow files: both are in the list when the service gives the id back.
      alldebrid.misbehave({ slowMs: 300, times: 1, route: 'POST /v4/magnet/files' });
      const scia = await open(await connected(alldebrid));
      const [listed] = await scia.accountMagnets();

      await scia.takeAccountMagnets([listed?.id ?? 0]);
      scia.addMagnets([MAGNET]);

      await until(() => allSettled(scia));
      expect(scia.snapshot().downloads).toHaveLength(3);
    });

    it('keeps one row for a magnet pasted and then taken before its upload answered, and downloads its files once', async () => {
      const alldebrid = await serviceWith({
        magnets: { [HASH]: holiday({ fetchingPolls: 0 }) },
        onTheAccount: [HASH],
      });
      alldebrid.misbehave({ slowMs: 300, times: 1, route: 'POST /v4/magnet/upload' });
      const scia = await open(await connected(alldebrid));
      const [listed] = await scia.accountMagnets();

      scia.addMagnets([MAGNET]);
      await scia.takeAccountMagnets([listed?.id ?? 0]);

      await until(() => allSettled(scia));
      expect(scia.snapshot().downloads).toHaveLength(3);
    });

    it('lists a magnet whose date is past any calendar with no date, and still downloads a pasted one of it', async () => {
      for (const uploadDate of [300_000_000_000, 10_000_000_000_000]) {
        const alldebrid = await serviceWith({
          magnets: { [HASH]: holiday({ fetchingPolls: 0, uploadDate }) },
          onTheAccount: [HASH],
        });
        const scia = await open(await connected(alldebrid));

        expect(await scia.accountMagnets(), String(uploadDate)).toMatchObject([
          { name: 'Holiday films', addedAt: null },
        ]);
        scia.addMagnets([MAGNET]);
        await until(() => allSettled(scia));
        await scia.close();
        manager = undefined;
        await alldebrid.close();
        service = undefined;
        await rm(downloads(), { recursive: true, force: true });
        await rm(statePath(), { force: true });
      }
    });

    it('leaves out of the list a magnet the service writes in a way Scia cannot read, and takes it as unknown', async () => {
      const alldebrid = await serviceWith({
        magnets: {
          [HASH]: holiday({ fetchingPolls: 0, unreadableState: () => true }),
          [CONCERT]: holiday({ name: 'Concert', fetchingPolls: 0 }),
        },
        onTheAccount: [HASH, CONCERT],
      });
      const scia = await open(await connected(alldebrid));

      const listed = await scia.accountMagnets();

      expect(listed.map((each) => each.name)).toEqual(['Concert']);
      const unread = (listed[0]?.id ?? 0) - 1;
      expect(await scia.takeAccountMagnets([unread])).toEqual([
        { id: unread, refusal: AccountMagnetRefusal.Gone },
      ]);
    });

    it('keeps a magnet taken from the account as soon as it is taken, and across a restart', async () => {
      const alldebrid = await serviceWith({
        magnets: { [HASH]: holiday({ fetchingPolls: 0 }) },
        onTheAccount: [HASH],
      });
      alldebrid.misbehave({ silent: true, route: 'POST /v4/magnet/files' });
      const saved: PersistedState[] = [];
      const store = new JsonStateStore(statePath());
      const integrations = await connected(alldebrid);
      const first = await open(integrations, {
        load: () => store.load(),
        save: (state) => {
          saved.push(structuredClone(state));
          return store.save(state);
        },
      });
      const [listed] = await first.accountMagnets();

      await first.takeAccountMagnets([listed?.id ?? 0]);
      // Kept by the take itself: the take saves before it answers, and the watch's turn it wakes
      // starts on a timer, after this line. A turn of the watch begun earlier may save meanwhile
      // — with no magnet, while the take waits on the service — so the order is read, not the
      // first save after the call.
      expect(saved.at(-1)?.magnets).toMatchObject([{ serviceId: listed?.id, magnet: null }]);
      await first.close();

      // It answers about files again.
      alldebrid.misbehave({ silent: true, times: 0 });
      const again = await open(integrations);

      expect(again.snapshot().magnets).toMatchObject([
        { name: 'Holiday films', status: MagnetStatus.Fetching },
      ]);
      await until(() => allSettled(again));
      expect(alldebrid.requests.filter((r) => r.url === '/v4/magnet/upload')).toEqual([]);
    });

    describe('changed there (#594)', () => {
      const LECTURE = 'd'.repeat(40);
      const changes = (of: AllDebridServer) =>
        of.requests
          .filter((request) => /\/magnet\/(delete|restart)$/.test(request.url))
          .map((request) => [request.url, request.form.id]);
      const threeOnTheAccount = () =>
        serviceWith({
          magnets: {
            [HASH]: holiday({ fetchingPolls: 0 }),
            [CONCERT]: holiday({ name: 'Concert', fetchingPolls: 1000 }),
            [LECTURE]: holiday({ name: 'Lecture', fetchingPolls: 0, fails: true }),
          },
          onTheAccount: [HASH, CONCERT, LECTURE],
        });
      async function idsOf(scia: DownloadManager): Promise<[number, number, number]> {
        const id = (name: string) => listed.find((each) => each.name === name)?.id ?? 0;
        const listed = await scia.accountMagnets();
        return [id('Holiday films'), id('Concert'), id('Lecture')];
      }

      it('deletes magnets from the account, one question each, and says which was already gone', async () => {
        const alldebrid = await threeOnTheAccount();
        const scia = await open(await connected(alldebrid));
        const [ready, fetching, failed] = await idsOf(scia);

        expect(await scia.deleteAccountMagnets([ready, 424_242, failed, ready])).toEqual([
          { id: ready, refusal: null },
          { id: 424_242, refusal: AccountMagnetRefusal.Gone },
          { id: failed, refusal: null },
        ]);

        expect((await scia.accountMagnets()).map((magnet) => magnet.id)).toEqual([fetching]);
        expect(changes(alldebrid)).toEqual([
          ['/v4/magnet/delete', String(ready)],
          ['/v4/magnet/delete', '424242'],
          ['/v4/magnet/delete', String(failed)],
        ]);
      });

      it('starts a failed magnet again, and says which is not one', async () => {
        const alldebrid = await threeOnTheAccount();
        const scia = await open(await connected(alldebrid));
        const [ready, fetching, failed] = await idsOf(scia);

        expect(await scia.restartAccountMagnets([ready, fetching, failed])).toEqual([
          { id: ready, refusal: AccountMagnetRefusal.NotFailed },
          { id: fetching, refusal: AccountMagnetRefusal.NotFailed },
          { id: failed, refusal: null },
        ]);

        expect((await scia.accountMagnets()).find((magnet) => magnet.id === failed)?.stage).toBe(
          MagnetStage.Fetching,
        );
      });

      it('leaves alone a magnet with a row in the list, waiting or its files, until the row goes', async () => {
        const alldebrid = await threeOnTheAccount();
        const scia = await open(await connected(alldebrid));
        const [ready] = await idsOf(scia);
        alldebrid.misbehave({ silent: true, route: 'POST /v4/magnet/files' });
        await scia.takeAccountMagnets([ready]);
        const inList = [{ id: ready, refusal: AccountMagnetRefusal.InList }];

        expect(await scia.deleteAccountMagnets([ready])).toEqual(inList);
        alldebrid.misbehave(undefined);
        await until(() => allDone(scia));
        expect(await scia.deleteAccountMagnets([ready])).toEqual(inList);
        expect(changes(alldebrid)).toEqual([]);

        scia.clearCompleted(scia.snapshot().downloads.map(({ id }) => id));
        expect(await scia.deleteAccountMagnets([ready])).toEqual([{ id: ready, refusal: null }]);
      });

      it('says the service could not be asked, once, and of the rest when some were changed before', async () => {
        const alldebrid = await threeOnTheAccount();
        const scia = await open(await connected(alldebrid));
        const [ready, fetching, failed] = await idsOf(scia);
        alldebrid.misbehave({ status: 503 });

        await expect(scia.deleteAccountMagnets([ready, failed])).rejects.toMatchObject({
          failure: ServiceFailure.Unavailable,
        });
        // Never twice: an answer lost on the way back may be of a magnet that was deleted.
        expect(changes(alldebrid)).toHaveLength(1);

        // The first answered late, and the service gone by the second.
        alldebrid.misbehave({ slowMs: 300, times: 1 });
        const asked = scia.deleteAccountMagnets([ready, fetching, failed]);
        await until(() => changes(alldebrid).length === 2);
        alldebrid.misbehave({ error: 'MAINTENANCE' });

        expect(await asked).toEqual([
          { id: ready, refusal: null },
          { id: fetching, refusal: AccountMagnetRefusal.NotDone },
          { id: failed, refusal: AccountMagnetRefusal.NotDone },
        ]);
        expect(changes(alldebrid)).toHaveLength(3);
      });
    });

    it('says an account that is not premium is not, when it is asked for its magnets', async () => {
      const alldebrid = await serviceWith({ onTheAccount: [HASH] });
      alldebrid.misbehave({ error: 'MAGNET_MUST_BE_PREMIUM', route: 'POST /v4.1/magnet/status' });
      const scia = await open(await connected(alldebrid));

      await expect(scia.accountMagnets()).rejects.toMatchObject({
        failure: UnlockFailure.NotPremium,
      });
      // Said once: a refusal is not asked again as a service not answering is.
      expect(alldebrid.requests.filter((r) => r.url === '/v4.1/magnet/status')).toHaveLength(1);
    });

    it.each([
      ['MAGNET_MUST_BE_PREMIUM', MagnetFailure.NotPremium],
      ['MAGNET_NO_SERVER', MagnetFailure.NetworkRefused],
    ])(
      'fails a waiting pasted magnet when the service answers %s about the account',
      async (code, failure) => {
        const alldebrid = await serviceWith({
          magnets: { [HASH]: holiday({ fetchingPolls: 1000 }) },
        });
        alldebrid.misbehave({ error: code, route: 'POST /v4.1/magnet/status' });
        const scia = await open(await connected(alldebrid));

        scia.addMagnets([MAGNET]);

        await until(() => scia.snapshot().magnets[0]?.status === MagnetStatus.Failed);
        expect(scia.snapshot().magnets[0]?.failure).toBe(failure);
      },
    );

    it('says a service is needed when none is connected', async () => {
      const alldebrid = await serviceWith({ onTheAccount: [HASH] });
      const integrations = await Integrations.open({
        vault: new MemoryVault(),
        alldebrid: new AllDebrid({ api: alldebrid.api, userAgent: 'Scia/spec' }),
        logger,
      });
      const scia = await open(integrations);

      await expect(scia.accountMagnets()).rejects.toMatchObject({
        failure: UnlockFailure.NeedsService,
      });
      await expect(scia.takeAccountMagnets([1001])).rejects.toMatchObject({
        failure: UnlockFailure.NeedsService,
      });
      expect(alldebrid.requests).toEqual([]);
    });
  });

  describe('copied to the clipboard (#139)', () => {
    it('sends a magnet main read on the clipboard to the service at once, once however often it is copied', async () => {
      const alldebrid = await serviceWith();
      const scia = await open(await connected(alldebrid));

      const added = scia.offerMagnets([MAGNET]);
      const again = scia.offerMagnets([`magnet:?xt=urn:btih:${HASH.toUpperCase()}`]);

      expect(added).toMatchObject([{ name: 'Holiday films', status: MagnetStatus.Sending }]);
      expect(again).toEqual([]);
      await until(() => allDone(scia));
      expect(
        alldebrid.requests.filter((request) => request.url === '/v4/magnet/upload'),
      ).toHaveLength(1);
    });

    it('leaves out a copied magnet while no service is connected, and asks nobody', async () => {
      const alldebrid = await serviceWith();
      const integrations = await Integrations.open({
        vault: new MemoryVault(),
        alldebrid: new AllDebrid({ api: alldebrid.api, userAgent: 'Scia/spec' }),
        logger,
      });
      const scia = await open(integrations);

      expect(scia.offerMagnets([MAGNET])).toEqual([]);
      expect(scia.snapshot().magnets).toEqual([]);
      expect(alldebrid.requests).toEqual([]);
      // Said in the log with a count, never the magnet.
      expect(logged).toContain(JSON.stringify({ event: 'clipboard_magnets_left_out', magnets: 1 }));
      expect(logged.join(' ')).not.toContain(HASH);
      await scia.close();
      expect((await open(undefined)).offerMagnets([MAGNET])).toEqual([]);
    });
  });

  describe('as one group (#214)', () => {
    const groupsOf = (scia: DownloadManager) => scia.snapshot().groups;
    const groupOfEach = (scia: DownloadManager) =>
      scia.snapshot().downloads.map((download) => download.group);

    it('makes its files one group, named after its folder, the files in sub-folders too', async () => {
      const scia = await open(await connected(await serviceWith()));

      scia.addMagnets([MAGNET]);
      await until(() => scia.snapshot().downloads.length === 3);

      const [group] = groupsOf(scia);
      expect(groupsOf(scia)).toEqual([{ id: group?.id, name: 'Holiday films' }]);
      expect(group?.id).toEqual(expect.any(String));
      expect(groupOfEach(scia)).toEqual([group?.id, group?.id, group?.id]);
    });

    it('names the group after the free folder it was given when a file stands where its folder goes', async () => {
      await mkdir(downloads(), { recursive: true });
      await writeFile(join(downloads(), 'Holiday films'), 'a file of the same name');
      const scia = await open(await connected(await serviceWith()));

      scia.addMagnets([MAGNET]);
      await until(() => scia.snapshot().downloads.length === 3);

      expect(groupsOf(scia).map((group) => group.name)).toEqual(['Holiday films (1)']);
    });

    it('makes no group of a magnet of one file', async () => {
      const beach = { n: 'beach.mkv', s: film.length, l: 'https://alldebrid.com/f/beach' };
      const scia = await open(
        await connected(
          await serviceWith({
            magnets: {
              [HASH]: { name: 'Beach film', size: film.length, fetchingPolls: 0, files: [beach] },
            },
          }),
        ),
      );

      scia.addMagnets([MAGNET]);
      await until(() => scia.snapshot().downloads.length === 1);

      expect(groupOfEach(scia)).toEqual([null]);
      expect(groupsOf(scia)).toEqual([]);
    });

    it('makes a group of each paste, two of one name sharing one folder', async () => {
      const twin = 'c'.repeat(40);
      const scia = await open(
        await connected(
          await serviceWith({
            magnets: {
              [HASH]: holiday({ fetchingPolls: 0 }),
              [twin]: holiday({ fetchingPolls: 0 }),
            },
          }),
        ),
      );

      scia.addMagnets([MAGNET, `magnet:?xt=urn:btih:${twin}&dn=Holiday%20films`]);
      await until(() => scia.snapshot().downloads.length === 6);

      const groups = groupsOf(scia);
      expect(groups.map((group) => group.name)).toEqual(['Holiday films', 'Holiday films']);
      expect(new Set(groups.map((group) => group.id)).size).toBe(2);
      expect(new Set(groupOfEach(scia))).toEqual(new Set(groups.map((group) => group.id)));
      const root = join(downloads(), 'Holiday films');
      expect(
        scia
          .snapshot()
          .downloads.filter((download) => download.directory === root)
          .map((download) => download.group),
      ).toEqual(groups.map((group) => group.id));
    });

    it('puts its files where it was pasted, before a link pasted while the service fetched it', async () => {
      const [, , plain] = hosts;
      const scia = await open(
        await connected(await serviceWith({ magnets: { [HASH]: holiday({ fetchingPolls: 20 }) } })),
      );
      const [magnet] = scia.addMagnets([MAGNET]);
      await until(() => Date.now() > Date.parse(magnet?.createdAt ?? ''));

      const [link] = scia.add({ urls: [`${plain?.url ?? ''}/plain.bin`] });
      expect(scia.snapshot().magnets).toHaveLength(1);
      await until(() => scia.snapshot().downloads.length === 4);

      // Older first: the page draws the newest on top, so the group stands below the link.
      const [group] = groupsOf(scia);
      expect(groupOfEach(scia)).toEqual([group?.id, group?.id, group?.id, null]);
      expect(scia.snapshot().downloads.map((download) => download.createdAt)).toEqual([
        magnet?.createdAt,
        magnet?.createdAt,
        magnet?.createdAt,
        link?.createdAt,
      ]);
    });

    // The list is read again at a start with the times it was written with (#913).
    it.each([false, true])(
      'puts its files between the links pasted around it when the clock was set back, Scia started again: %s',
      async (startedAgain) => {
        const [, , plain] = hosts;
        const link = (name: string) => `${plain?.url ?? ''}/${name}.bin`;
        const alldebrid = await serviceWith({
          magnets: { [HASH]: holiday({ fetchingPolls: 20 }) },
        });
        let clock = Date.parse('2026-12-30T12:00:00Z');
        const start = async () =>
          open(await connected(alldebrid), undefined, undefined, () => clock);
        let scia = await start();
        const [before] = scia.add({ urls: [link('before')] });
        if (startedAgain) {
          await scia.close();
          scia = await start();
        }

        clock = Date.parse('2026-12-30T10:00:00Z');
        scia.addMagnets([MAGNET]);
        const [after] = scia.add({ urls: [link('after')] });
        await until(() => scia.snapshot().downloads.length === 5);

        const listed = scia.snapshot().downloads.map(({ id }) => id);
        expect([listed.indexOf(before?.id ?? ''), listed.indexOf(after?.id ?? '')]).toEqual([0, 4]);
      },
    );

    it('puts its files after a link pasted before it, when nothing was pasted after', async () => {
      const [, , plain] = hosts;
      const scia = await open(await connected(await serviceWith()));
      const [link] = scia.add({ urls: [`${plain?.url ?? ''}/plain.bin`] });
      await until(() => Date.now() > Date.parse(link?.createdAt ?? ''));

      const [magnet] = scia.addMagnets([MAGNET]);
      await until(() => scia.snapshot().downloads.length === 4);

      const [group] = groupsOf(scia);
      expect(groupOfEach(scia)).toEqual([null, group?.id, group?.id, group?.id]);
      expect(scia.snapshot().downloads.map((download) => download.createdAt)).toEqual([
        link?.createdAt,
        magnet?.createdAt,
        magnet?.createdAt,
        magnet?.createdAt,
      ]);
    });

    it('keeps its group, its name and its folder across a restart', async () => {
      const integrations = await connected(await serviceWith());
      const first = await open(integrations);
      first.addMagnets([MAGNET]);
      await until(() => first.snapshot().downloads.length === 3);
      const [made] = groupsOf(first);
      await first.close();

      const again = await open(integrations);

      expect(groupsOf(again)).toEqual([made]);
      expect(groupOfEach(again)).toEqual([made?.id, made?.id, made?.id]);
      const saved = JSON.parse(await readFile(statePath(), 'utf8')) as PersistedState;
      expect(saved.groups).toEqual([
        { id: made?.id, name: 'Holiday films', directory: join(downloads(), 'Holiday films') },
      ]);
    });
  });

  // The selection's Retry and Remove (#411): one request, one change, whatever the list holds.
  describe('acted on as a list (#411)', () => {
    const THIRD = `magnet:?xt=urn:btih:${'c'.repeat(40)}`;

    // What each save carries: the status of every magnet, read as the store is handed the state.
    function watchedStore() {
      const store = new JsonStateStore(statePath());
      const saved: Record<string, MagnetStatus>[] = [];
      return {
        saved,
        store: {
          load: () => store.load(),
          save: (state: PersistedState) => {
            saved.push(Object.fromEntries(state.magnets.map((each) => [each.id, each.status])));
            return store.save(state);
          },
        },
      };
    }

    it('sends again every listed one that failed, in one change, and passes over the rest', async () => {
      const refused = { ...holiday(), error: 'MAGNET_TOO_MANY_ACTIVE' };
      const alldebrid = await serviceWith({
        magnets: {
          [HASH]: holiday({ fetchingPolls: 1000 }),
          ['b'.repeat(40)]: refused,
          ['c'.repeat(40)]: refused,
        },
      });
      const { store, saved } = watchedStore();
      const scia = await open(await connected(alldebrid), store);
      const [fetching, first, second] = scia.addMagnets([MAGNET, OTHER, THIRD]);
      const ids = [fetching?.id ?? '', first?.id ?? '', second?.id ?? ''];
      const statusOf = (id: string) => scia.snapshot().magnets.find((each) => each.id === id);
      await until(
        () =>
          statusOf(ids[0] ?? '')?.status === MagnetStatus.Fetching &&
          statusOf(ids[1] ?? '')?.status === MagnetStatus.Failed &&
          statusOf(ids[2] ?? '')?.status === MagnetStatus.Failed,
      );
      const before = saved.length;

      // None listed failed: nothing changes, nothing is saved.
      expect(scia.retryMagnets([ids[0] ?? '', 'made-up'])).toBe(0);
      expect(saved.length).toBe(before);

      expect(scia.retryMagnets([...ids, ids[1] ?? '', 'made-up'])).toBe(2);
      // One change: the page never sees one sent again and the other still failed.
      expect(saved.slice(before)).toEqual([
        {
          [ids[0] ?? '']: MagnetStatus.Fetching,
          [ids[1] ?? '']: MagnetStatus.Sending,
          [ids[2] ?? '']: MagnetStatus.Sending,
        },
      ]);
      expect(statusOf(ids[1] ?? '')?.failure).toBeNull();
      // Sent again: the service is asked for both, and refuses them again.
      const uploads = () =>
        alldebrid.requests.filter((request) => request.url === '/v4/magnet/upload').length;
      await until(() => uploads() === 2);
      await until(() => statusOf(ids[2] ?? '')?.status === MagnetStatus.Failed);
    });

    it('sends the listed ones again at once, though nothing else waits, in one upload', async () => {
      const alldebrid = await serviceWith({
        magnets: { [HASH]: holiday(), ['b'.repeat(40)]: holiday({ fetchingPolls: 1000 }) },
      });
      const integrations = await Integrations.open({
        vault: new MemoryVault(),
        alldebrid: new AllDebrid({
          api: alldebrid.api,
          userAgent: 'Scia/spec',
          retryDelayMs: () => 1,
        }),
        logger,
      });
      const scia = await open(integrations);
      const added = scia.addMagnets([MAGNET, OTHER]);
      await until(() =>
        scia.snapshot().magnets.every((each) => each.failure === MagnetFailure.NeedsService),
      );
      await integrations.connect(IntegrationId.AllDebrid, KEY);

      expect(scia.retryMagnets(added.map((each) => each.id))).toBe(2);

      await until(() => scia.snapshot().downloads.length === 3);
      expect(
        alldebrid.requests.filter((request) => request.url === '/v4/magnet/upload'),
      ).toHaveLength(1);
    });

    it('stops waiting for every listed one in one change, and keeps nothing of them', async () => {
      const alldebrid = await serviceWith({
        magnets: {
          [HASH]: holiday({ fetchingPolls: 1000 }),
          ['b'.repeat(40)]: holiday({ fetchingPolls: 1000 }),
        },
      });
      const { store, saved } = watchedStore();
      const scia = await open(await connected(alldebrid), store);
      const added = scia.addMagnets([MAGNET, OTHER]);
      await until(
        () =>
          scia.snapshot().magnets.length === 2 &&
          scia.snapshot().magnets.every((each) => each.status === MagnetStatus.Fetching),
      );
      const before = saved.length;

      expect(scia.removeMagnets(['made-up'])).toBe(0);
      expect(saved.length).toBe(before);

      expect(
        scia.removeMagnets([...added.map((each) => each.id), added[0]?.id ?? '', 'made-up']),
      ).toBe(2);
      expect(scia.snapshot().magnets).toEqual([]);
      expect(saved.slice(before)).toEqual([{}]);
      // Nothing waits: the service is asked nothing more about them — but the question that may
      // already be on its way. At this spec's pace, forty turns would come in this time.
      const asked = alldebrid.requests.filter((request) => request.url.includes('/magnet/')).length;
      await expect(
        until(
          () =>
            alldebrid.requests.filter((request) => request.url.includes('/magnet/')).length >
            asked + 1,
          200,
        ),
      ).rejects.toThrow('never held');
      await scia.close();
      const kept = await readFile(statePath(), 'utf8');
      expect(kept).not.toContain(HASH);
      expect(kept).not.toContain('b'.repeat(40));
    });
  });

  it('logs how many magnets, never which', async () => {
    const scia = await open(await connected(await serviceWith()));

    scia.addMagnets([MAGNET]);
    await until(() => allDone(scia));

    expect(logged.join('\n')).not.toContain(HASH);
    expect(logged.join('\n')).not.toContain('Holiday');
  });

  it('logs a magnet taken from the account, never which', async () => {
    const alldebrid = await serviceWith({
      magnets: { [HASH]: holiday({ fetchingPolls: 0 }) },
      onTheAccount: [HASH],
    });
    const scia = await open(await connected(alldebrid));
    const [listed] = await scia.accountMagnets();

    await scia.takeAccountMagnets([listed?.id ?? 0]);

    expect(logged.filter((line) => line.includes('account_magnets_added'))).toEqual([
      JSON.stringify({ event: 'account_magnets_added', count: 1, of: 1 }),
    ]);
    await until(() => allDone(scia));
    expect(logged.join('\n')).not.toContain('Holiday');
  });
});
