import { existsSync } from 'node:fs';
import { type FileHandle, open, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { JsonStateStore, type PersistedState } from './state-store.ts';
import { scratchFolder, until } from './testing/scratch.ts';

async function markOn(path: string): Promise<unknown> {
  const saved = JSON.parse(await readFile(path, 'utf8')) as { settings: { mark: unknown } };
  return saved.settings.mark;
}

// A state of the spec's own whose writes are counted: the store makes a state text once for each
// write. Its settings stay the object handed over, so that a change made after the save was asked
// for is what a write that starts later carries.
function counted(mark: number, writes: { count: number }): PersistedState {
  const state = { version: 1, settings: { mark }, downloads: [], magnets: [] };
  return {
    ...state,
    toJSON: () => {
      writes.count += 1;
      return state;
    },
  } as unknown as PersistedState;
}

function markOf(state: PersistedState): { mark: number } {
  return state.settings as unknown as { mark: number };
}

describe('JsonStateStore against a real folder', () => {
  let folder: Awaited<ReturnType<typeof scratchFolder>>;
  beforeEach(async () => {
    folder = await scratchFolder();
  });
  afterEach(async () => {
    await folder.remove();
  });

  // Windows refuses a rename onto an open file; Linux allows it, so the spec holds only there.
  it.runIf(process.platform === 'win32')(
    'lands a save whose rename the system refuses for a moment, as Windows does while another process holds the file (#151)',
    async () => {
      const path = join(folder.path, 'state.json');
      const store = new JsonStateStore(path);
      // The store writes what it is given: a state of the spec's own, told apart by its settings.
      const stateOf = (mark: number) =>
        ({
          version: 1,
          settings: { mark },
          downloads: [],
          magnets: [],
        }) as unknown as PersistedState;
      const before = stateOf(1);
      await store.save(before);

      // An antivirus or an indexer reading the file: on Windows a rename onto it fails meanwhile.
      const held = await open(path, 'r');
      const after = stateOf(2);
      const saving = store.save(after);
      setTimeout(() => void held.close(), 300);

      await saving;
      expect(await markOn(path)).toBe(2);
    },
  );

  it.runIf(process.platform === 'win32')(
    'gives a save up, as before, when the file stays held: the next change saves again',
    async () => {
      const path = join(folder.path, 'state.json');
      const store = new JsonStateStore(path);
      const stateOf = (mark: number) =>
        ({
          version: 1,
          settings: { mark },
          downloads: [],
          magnets: [],
        }) as unknown as PersistedState;
      await store.save(stateOf(1));
      const held = await open(path, 'r');
      try {
        await expect(store.save(stateOf(2))).rejects.toThrow(/EPERM|EACCES|EBUSY/);
      } finally {
        await held.close();
      }
      await store.save(stateOf(3));
      expect(await markOn(path)).toBe(3);
    },
    10_000,
  );

  it('makes one write for the saves that come while one is on its way, of the latest state as it is when that write starts (#63)', async () => {
    const path = join(folder.path, 'state.json');
    const store = new JsonStateStore(path);
    const writes = { count: 0 };
    let landed = false;
    const first = store.save(counted(0, writes)).then(() => {
      landed = true;
    });
    // One turn: the first write has started, and is on its way to the disk.
    await Promise.resolve();
    expect([writes.count, landed]).toEqual([1, false]);

    const meanwhile = Array.from({ length: 100 }, (_, index) =>
      store.save(counted(index + 1, writes)),
    );
    const latest = counted(101, writes);
    const last = store.save(latest);
    // Changed after its save was asked for, before its write began: the write carries the change.
    markOf(latest).mark = 102;
    await Promise.all([first, ...meanwhile, last]);

    expect(writes.count).toBe(2);
    expect(await markOn(path)).toBe(102);
  });

  it('syncs the state to the disk before it renames it into place (#347)', async () => {
    // A power cut after a rename whose bytes were never synced leaves an empty file: set aside as
    // `.unreadable`, the list would start empty.
    const path = join(folder.path, 'state.json');
    const synced: string[] = [];
    const probe = await open(join(folder.path, 'probe'), 'w');
    await probe.close();
    const handles = Object.getPrototypeOf(probe) as FileHandle;
    const datasync = Reflect.get(handles, 'datasync');
    const syncs = vi.spyOn(handles, 'datasync').mockImplementation(function (this: FileHandle) {
      synced.push(existsSync(path) ? 'after the rename' : 'before the rename');
      return datasync.call(this);
    });
    onTestFinished(() => {
      syncs.mockRestore();
    });

    await new JsonStateStore(path).save(counted(1, { count: 0 }));

    expect(synced).toEqual(['before the rename']);
    expect(await markOn(path)).toBe(1);
  });

  it('fails the saves each failed write was to carry, and writes again at the next save (#63)', async () => {
    // A file where the folder of the state should be: no write can make it.
    const blocked = join(folder.path, 'data');
    await writeFile(blocked, '');
    const path = join(blocked, 'state.json');
    const store = new JsonStateStore(path);
    const writes = { count: 0 };
    let settled = false;
    const outcomeOf = (saving: Promise<void>) =>
      saving.then(
        () => 'landed',
        () => 'failed',
      );
    const first = outcomeOf(store.save(counted(1, writes))).then((outcome) => {
      settled = true;
      return outcome;
    });
    // One turn: the first write has started, and has not failed yet.
    await Promise.resolve();
    expect([writes.count, settled]).toEqual([1, false]);
    // Both wait for the one write after the first.
    const meanwhile = [
      outcomeOf(store.save(counted(2, writes))),
      outcomeOf(store.save(counted(3, writes))),
    ];

    expect(await Promise.all([first, ...meanwhile])).toEqual(['failed', 'failed', 'failed']);
    expect(writes.count).toBe(2);
    await rm(blocked);
    await store.save(counted(4, writes));
    expect(await markOn(path)).toBe(4);
  });

  // Windows refuses a rename onto an open file; Linux allows it, so the spec holds only there.
  it.runIf(process.platform === 'win32')(
    'keeps only the latest state waiting while the file is held, and lands it once the file is free (#63, #151)',
    async () => {
      const path = join(folder.path, 'state.json');
      const store = new JsonStateStore(path);
      const writes = { count: 0 };
      await store.save(counted(0, writes));
      const held = await open(path, 'r');
      let landed = false;
      const first = store.save(counted(1, writes)).then(() => {
        landed = true;
      });
      await until(() => writes.count === 2);
      // Its rename refused while the file is held: the write waits, on its way.
      expect(landed).toBe(false);

      const meanwhile = Array.from({ length: 50 }, (_, index) =>
        store.save(counted(index + 2, writes)),
      );
      setTimeout(() => void held.close(), 300);
      await Promise.all([first, ...meanwhile]);

      expect(writes.count).toBe(3);
      expect(await markOn(path)).toBe(51);
    },
    10_000,
  );

  // A download as a state written before #214 keeps it: every field of the time, and no group.
  function downloadBefore214(id: string): Record<string, unknown> {
    return {
      id,
      url: `https://files.example/${id}.bin`,
      referrer: null,
      directory: join(folder.path, 'downloads'),
      fileName: `${id}.bin`,
      title: null,
      named: true,
      status: 'completed',
      totalBytes: 10,
      resumable: true,
      validator: null,
      segments: [{ start: 0, end: 10, downloaded: 10 }],
      downloadedBytes: 10,
      failure: null,
      failureStatus: null,
      via: null,
      unlockedUrl: null,
      video: null,
      fromPage: false,
      joinRefused: false,
      webmJoinRefused: false,
      streamJoinRefused: false,
      timeline: null,
      nameKept: false,
      createdAt: '2026-11-30T10:00:00.000Z',
      completedAt: '2026-11-30T10:01:00.000Z',
    };
  }

  function settingsOf(): Record<string, unknown> {
    return {
      maxConcurrentDownloads: 3,
      connectionsPerDownload: 8,
      downloadDirectory: join(folder.path, 'downloads'),
      speedLimitBytesPerSecond: null,
      theme: 'black-tie',
      font: 'oxanium',
      betaUpdates: false,
      watchClipboard: false,
      windowClose: 'ask',
    };
  }

  it('loads a state written before "Pause all" (#648) as not paused, and keeps a pause', async () => {
    const path = join(folder.path, 'state.json');
    const before = { version: 1, settings: settingsOf(), downloads: [], magnets: [], bundles: [] };
    await writeFile(path, JSON.stringify(before));
    const store = new JsonStateStore(path);

    const state = await store.load();
    expect(state?.paused).toBe(false);

    await store.save({ ...state!, paused: true });
    expect((await store.load())?.paused).toBe(true);
  });

  it('loads a state written before groups (#214) with each download in none, and no group', async () => {
    const path = join(folder.path, 'state.json');
    await writeFile(
      path,
      JSON.stringify({
        version: 1,
        settings: settingsOf(),
        downloads: [downloadBefore214('a'), downloadBefore214('b')],
        magnets: [],
        bundles: [],
      }),
    );

    const state = await new JsonStateStore(path).load();

    expect(state?.downloads.map((record) => record.group)).toEqual([null, null]);
    expect(state?.groups).toEqual([]);
    // Nor a magnet of the account that any came from (#592).
    expect(state?.downloads.map((record) => record.accountMagnet)).toEqual([null, null]);
    expect(existsSync(`${path}.unreadable`)).toBe(false);
  });

  it('keeps every row, and the settings, when some failed with a code of a later Scia (#642)', async () => {
    const path = join(folder.path, 'state.json');
    const failure = 'OF_A_LATER_SCIA';
    const bundle = {
      id: 'b1',
      url: 'https://host.example/folder/1',
      referrer: null,
      name: 'Holiday films',
      status: 'failed',
      failure: 'BUNDLE_EMPTY',
      files: [],
      unavailable: 0,
      leftOut: 0,
      directory: folder.path,
      createdAt: '2026-12-01T00:00:00.000Z',
    };
    await writeFile(
      path,
      JSON.stringify({
        version: 1,
        settings: { ...settingsOf(), maxConcurrentDownloads: 5 },
        downloads: [
          { ...downloadBefore214('a'), status: 'failed', failure },
          { ...downloadBefore214('b'), status: 'failed', failure: 'NETWORK' },
          downloadBefore214('c'),
        ],
        bundles: [{ ...bundle, failure }, bundle],
      }),
    );

    const state = await new JsonStateStore(path).load();

    expect(state?.downloads.map(({ status, failure: why }) => [status, why])).toEqual([
      ['failed', null],
      ['failed', 'NETWORK'],
      ['completed', null],
    ]);
    expect(state?.bundles.map(({ status, failure: why }) => [status, why])).toEqual([
      ['failed', null],
      ['failed', 'BUNDLE_EMPTY'],
    ]);
    expect(state?.settings.maxConcurrentDownloads).toBe(5);
    expect(existsSync(`${path}.unreadable`)).toBe(false);
  });

  it('keeps a small film that completed, a page or not, as it was (#851)', async () => {
    const path = join(folder.path, 'state.json');
    const film = {
      ...downloadBefore214('a'),
      url: 'https://files.example/film.mkv',
      fileName: 'film.mkv',
      totalBytes: 3072,
      downloadedBytes: 3072,
    };
    await writeFile(
      path,
      JSON.stringify({ version: 1, settings: settingsOf(), downloads: [film] }),
    );

    const state = await new JsonStateStore(path).load();

    expect(state?.downloads[0]).toMatchObject(film);
  });

  it('reads a setting past the bounds of today with its default, and keeps the others and the list (#642)', async () => {
    const path = join(folder.path, 'state.json');
    const kept = settingsOf();
    for (const [setting, value, read] of [
      ['maxConcurrentDownloads', 1000, 3],
      ['connectionsPerDownload', 1000, 8],
      ['speedLimitBytesPerSecond', 1, null],
    ] as const) {
      const settings = { ...kept, theme: 'ice', [setting]: value };
      await writeFile(
        path,
        JSON.stringify({ version: 1, settings, downloads: [downloadBefore214('a')] }),
      );

      const state = await new JsonStateStore(path).load();

      expect(state?.settings, setting).toEqual({ ...settings, [setting]: read });
      expect(state?.downloads, setting).toHaveLength(1);
    }
  });

  it('reads a magnet written before .torrent files, and takes nothing but a hash for one (#597)', async () => {
    const path = join(folder.path, 'state.json');
    const magnet = {
      id: 'm1',
      magnet: 'magnet:?xt=urn:btih:1',
      name: 'Holiday films',
      serviceId: null,
      status: 'sending',
      totalBytes: null,
      downloadedBytes: 0,
      failure: null,
      directory: folder.path,
      createdAt: '2026-12-01T00:00:00.000Z',
    };
    const hash = 'a'.repeat(40);
    const magnets = [
      magnet,
      ...['../state', hash].map((torrent) => ({ ...magnet, torrent, failure: 'OF_A_LATER_SCIA' })),
    ];
    await writeFile(
      path,
      JSON.stringify({ version: 1, settings: settingsOf(), downloads: [], magnets }),
    );

    const state = await new JsonStateStore(path).load();

    expect(state?.magnets.map(({ torrent }) => torrent)).toEqual([null, null, hash]);
    expect(state?.magnets.map(({ failure }) => failure)).toEqual([null, null, null]);
  });

  describe('the size each request of a page’s video asks (#421)', () => {
    const MIB = 1024 * 1024;
    // A page's video kept as a state of its time: its source, and for a pair its sound.
    const videoWith = (source: Record<string, unknown>) => ({
      ...downloadBefore214('v'),
      status: 'paused',
      fromPage: true,
      video: {
        media: { ext: 'mp4', height: 1080 },
        source: {
          url: 'https://cdn.example/picture.mp4',
          headers: {},
          kind: 'pair',
          sound: { url: 'https://cdn.example/sound.m4a', headers: {} },
          ...source,
        },
      },
    });
    async function loaded(download: Record<string, unknown>) {
      const path = join(folder.path, 'state.json');
      await writeFile(
        path,
        JSON.stringify({
          version: 1,
          settings: settingsOf(),
          downloads: [download],
          magnets: [],
          bundles: [],
        }),
      );
      const state = await new JsonStateStore(path).load();
      return state?.downloads[0];
    }

    it('keeps the request size of a picture and of its sound, each its own, through a save and a load', async () => {
      const path = join(folder.path, 'state.json');
      const record = await loaded(
        videoWith({
          requestBytes: 10 * MIB,
          sound: { url: 'https://cdn.example/sound.m4a', headers: {}, requestBytes: 2 * MIB },
        }),
      );
      const store = new JsonStateStore(path);
      await store.save((await store.load())!);
      const again = (await new JsonStateStore(path).load())?.downloads[0];

      for (const kept of [record, again]) {
        expect(kept?.video?.source?.requestBytes).toBe(10 * MIB);
        expect(kept?.video?.source?.sound?.requestBytes).toBe(2 * MIB);
      }
    });

    it('loads a video kept before request sizes with none, its source whole', async () => {
      const record = await loaded(videoWith({}));

      expect(record?.video?.source).toMatchObject({
        url: 'https://cdn.example/picture.mp4',
        kind: 'pair',
        requestBytes: null,
        sound: { url: 'https://cdn.example/sound.m4a', requestBytes: null },
      });
    });

    it("keeps how long a stream's page says its video lasts, none in a state before (#876)", async () => {
      const kept = await loaded(videoWith({ videoSeconds: 895 }));
      const before = await loaded(videoWith({}));

      expect(kept?.video?.source?.videoSeconds).toBe(895);
      expect(before?.video?.source?.videoSeconds).toBeNull();
    });

    it("keeps which of its page's versions a stream is, none in a state before (#899)", async () => {
      const kept = await loaded(videoWith({ formatId: 'hls-2176' }));
      const before = await loaded(videoWith({}));

      expect(kept?.video?.source?.formatId).toBe('hls-2176');
      expect(before?.video?.source?.formatId).toBeNull();
    });

    it("keeps a visitor's cookies of a picture and of its sound, none in a state before (#882)", async () => {
      const cookie = (name: string) => ({
        name,
        value: 'spec-0000',
        domain: '.cdn.example',
        path: '/',
        secure: true,
        hostOnly: false,
        expires: 4102444800.5,
      });
      const sound = { url: 'https://cdn.example/sound.m4a', headers: {} };
      const kept = await loaded(
        videoWith({ cookies: [cookie('a')], sound: { ...sound, cookies: [cookie('b')] } }),
      );
      const before = await loaded(videoWith({}));

      expect(kept?.video?.source?.cookies).toEqual([cookie('a')]);
      expect(kept?.video?.source?.sound?.cookies).toEqual([cookie('b')]);
      expect(before?.video?.source?.cookies).toEqual([]);
      expect(before?.video?.source?.sound?.cookies).toEqual([]);

      for (const cookies of ['x', [{ ...cookie('a'), value: 'spec\r\nx-spec: 0000' }]]) {
        const record = await loaded(videoWith({ cookies, sound: { ...sound, cookies } }));
        expect(record?.video?.source).toMatchObject({
          url: 'https://cdn.example/picture.mp4',
          cookies: [],
          sound: { url: sound.url, cookies: [] },
        });
      }
    });

    it('loads a request size it cannot take as none, and keeps the video and its download', async () => {
      const record = await loaded(
        videoWith({
          requestBytes: 'x',
          sound: { url: 'https://cdn.example/sound.m4a', headers: {}, requestBytes: 5 },
        }),
      );

      expect(record?.id).toBe('v');
      expect(record?.video?.source?.url).toBe('https://cdn.example/picture.mp4');
      expect(record?.video?.source?.requestBytes).toBeNull();
      expect(record?.video?.source?.sound?.requestBytes).toBeNull();
    });
  });

  it("keeps a group's id, name and folder, and its downloads' group, through a save and a load", async () => {
    const path = join(folder.path, 'state.json');
    const store = new JsonStateStore(path);
    const directory = join(folder.path, 'downloads', 'Holiday films');
    await writeFile(
      path,
      JSON.stringify({
        version: 1,
        settings: settingsOf(),
        downloads: [{ ...downloadBefore214('a'), group: 'g1' }, downloadBefore214('b')],
        magnets: [],
        bundles: [],
        groups: [{ id: 'g1', name: 'Holiday films', directory }],
      }),
    );
    const loaded = await store.load();
    await store.save(loaded!);

    const again = await new JsonStateStore(path).load();

    expect(again?.downloads.map((record) => record.group)).toEqual(['g1', null]);
    expect(again?.groups).toEqual([{ id: 'g1', name: 'Holiday films', directory }]);
  });

  it('loads every download of a state whose groups it cannot read, with no group', async () => {
    const path = join(folder.path, 'state.json');
    await writeFile(
      path,
      JSON.stringify({
        version: 1,
        settings: settingsOf(),
        downloads: [downloadBefore214('a'), downloadBefore214('b')],
        magnets: [],
        bundles: [],
        groups: 'x',
      }),
    );

    const state = await new JsonStateStore(path).load();

    expect(state?.downloads.map((record) => record.id)).toEqual(['a', 'b']);
    expect(state?.groups).toEqual([]);
    expect(existsSync(`${path}.unreadable`)).toBe(false);
  });
});
