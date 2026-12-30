import { FolderChange } from '@scia/contracts/bridge';
import { describe, expect, it, vi } from 'vitest';
import {
  chooseDownloadFolder,
  chooseFolderForLinks,
  chooseFolderOf,
  oneAtATime,
} from './download-folder.ts';
import type { EngineAccess } from './engine-access.ts';

const settings = {
  maxConcurrentDownloads: 3,
  connectionsPerDownload: 8,
  downloadDirectory: 'C:\\Users\\me\\Downloads',
  speedLimitBytesPerSecond: null,
  theme: 'black-tie',
  font: 'oxanium',
  betaUpdates: false,
};

function engineWith(fetch: EngineAccess['fetch']) {
  return { origin: 'http://127.0.0.1:47821', apiToken: 'token', fetch: vi.fn(fetch) };
}

const answering = (onPut: () => Response | Promise<Response>) =>
  engineWith(async (_url, init) =>
    init.method === 'PUT' ? onPut() : Response.json({ data: settings }),
  );

const silentUntilAborted = (init: { signal?: AbortSignal }) =>
  new Promise<Response>((_resolve, reject) => {
    init.signal?.addEventListener('abort', () => {
      reject(new Error('aborted'));
    });
  });

describe('chooseDownloadFolder', () => {
  it('opens the dialog on the folder in use, and tells the engine the one that was chosen', async () => {
    const engine = answering(() =>
      Response.json({ data: { ...settings, downloadDirectory: 'D:\\Films' } }),
    );
    const pick = vi.fn(async () => 'D:\\Films');

    expect(await chooseDownloadFolder(pick, engine, 1000, () => false)).toBe(FolderChange.Changed);

    expect(pick).toHaveBeenCalledExactlyOnceWith('C:\\Users\\me\\Downloads');
    const [url, init] = engine.fetch.mock.calls[1]!;
    expect(url).toBe('http://127.0.0.1:47821/api/v1/settings/download-directory');
    expect(init.method).toBe('PUT');
    expect(init.headers).toEqual({
      'content-type': 'application/json',
      authorization: 'Bearer token',
    });
    expect(init.body).toBe(JSON.stringify({ directory: 'D:\\Films' }));
  });

  it('asks the engine nothing more when the person closes the dialog', async () => {
    const engine = answering(() => Response.json({ data: settings }));

    expect(
      await chooseDownloadFolder(
        async () => undefined,
        engine,
        1000,
        () => false,
      ),
    ).toBe(FolderChange.Kept);

    expect(engine.fetch).toHaveBeenCalledTimes(1);
  });

  it('answers that the folder was refused when the engine says it cannot use it', async () => {
    const engine = answering(() =>
      Response.json({ error: { code: 'INVALID_REQUEST', message: 'no' } }, { status: 400 }),
    );

    expect(
      await chooseDownloadFolder(
        async () => 'D:\\Films',
        engine,
        1000,
        () => false,
      ),
    ).toBe(FolderChange.Refused);
  });

  it('fails, and does not call it a refusal, when the engine fails for a reason of its own', async () => {
    const broken = answering(() =>
      Response.json({ error: { code: 'INTERNAL_ERROR', message: 'no' } }, { status: 500 }),
    );
    const unread = engineWith(async () => Response.json({ error: {} }, { status: 401 }));
    const pick = vi.fn(async () => 'D:\\Films');

    await expect(chooseDownloadFolder(pick, broken, 1000, () => false)).rejects.toThrow();
    await expect(chooseDownloadFolder(pick, unread, 1000, () => false)).rejects.toThrow();
    expect(pick).toHaveBeenCalledTimes(1);
  });

  it('never waits on a silent engine, and shows no dialog it could not act on', async () => {
    const engine = engineWith((_url, init) => silentUntilAborted(init));
    const pick = vi.fn(async () => 'D:\\Films');

    await expect(chooseDownloadFolder(pick, engine, 20, () => false)).rejects.toThrow();

    expect(pick).not.toHaveBeenCalled();
  });

  it('never waits on an engine that goes silent once the folder is chosen', async () => {
    const engine = engineWith(async (_url, init) =>
      init.method === 'PUT' ? silentUntilAborted(init) : Response.json({ data: settings }),
    );

    await expect(
      chooseDownloadFolder(
        async () => 'D:\\Films',
        engine,
        20,
        () => false,
      ),
    ).rejects.toThrow();
  });

  it('opens no dialog, and asks the engine nothing, once a quit has begun', async () => {
    const engine = answering(() => Response.json({ data: settings }));
    const pick = vi.fn(async () => 'D:\\Films');

    expect(await chooseDownloadFolder(pick, engine, 1000, () => true)).toBe(FolderChange.Kept);

    expect(pick).not.toHaveBeenCalled();
    expect(engine.fetch).not.toHaveBeenCalled();
  });

  it('opens no dialog when a quit begins while the engine says its settings', async () => {
    let quitting = false;
    const engine = engineWith(async () => {
      quitting = true;
      return Response.json({ data: settings });
    });
    const pick = vi.fn(async () => 'D:\\Films');

    expect(await chooseDownloadFolder(pick, engine, 1000, () => quitting)).toBe(FolderChange.Kept);

    expect(pick).not.toHaveBeenCalled();
    expect(engine.fetch).toHaveBeenCalledTimes(1);
  });
});

describe('chooseFolderOf (#39)', () => {
  const download = {
    id: 'a-1',
    url: 'https://example.com/film.mkv',
    fileName: 'film.mkv',
    title: null,
    directory: '/home/me/Downloads',
    kind: 'video',
    status: 'ready',
    totalBytes: null,
    downloadedBytes: 0,
    bytesPerSecond: 0,
    smoothedBytesPerSecond: 0,
    stalled: false,
    etaSeconds: null,
    resumable: true,
    segments: [],
    failure: null,
    failureStatus: null,
    failures: 0,
    waiting: null,
    work: null,
    via: null,
    media: null,
    timeline: null,
    group: null,
    accountMagnet: null,
    createdAt: '2026-12-28T10:00:00.000Z',
    completedAt: null,
    folder: false,
    unmarked: false,
    speedLimitBytesPerSecond: null,
  };
  const engineOf = (status: number) =>
    engineWith(async (_url, init) =>
      Response.json({ data: download }, { status: init.method === 'PUT' ? status : 200 }),
    );
  const films = async () => '/home/me/Films';
  const going = () => false;

  it('opens the dialog on the folder of the download, and tells the engine the one chosen', async () => {
    const engine = engineOf(200);
    const pick = vi.fn(films);

    expect(await chooseFolderOf('a-1', pick, engine, 1000, going)).toBe(FolderChange.Changed);

    expect(pick).toHaveBeenCalledExactlyOnceWith('/home/me/Downloads');
    const [url, init] = engine.fetch.mock.calls[1]!;
    expect(url).toBe('http://127.0.0.1:47821/api/v1/downloads/a-1/directory');
    expect(init.body).toBe(JSON.stringify({ directory: '/home/me/Films' }));
  });

  it('says a download that began or left meanwhile, and a folder that cannot be used', async () => {
    expect(await chooseFolderOf('a-1', films, engineOf(409), 1000, going)).toBe(
      FolderChange.TooLate,
    );
    expect(await chooseFolderOf('a-1', films, engineOf(404), 1000, going)).toBe(
      FolderChange.TooLate,
    );
    expect(await chooseFolderOf('a-1', films, engineOf(400), 1000, going)).toBe(
      FolderChange.Refused,
    );
  });

  it('asks the engine of nothing but a download’s id, and opens no dialog as Scia quits', async () => {
    const engine = engineOf(200);
    const pick = vi.fn(films);

    await expect(chooseFolderOf('../settings', pick, engine, 1000, going)).rejects.toThrow();
    expect(await chooseFolderOf('a-1', pick, engine, 1000, () => true)).toBe(FolderChange.Kept);
    expect(engine.fetch).not.toHaveBeenCalled();
    expect(pick).not.toHaveBeenCalled();
  });
});

describe('chooseFolderForLinks (#757)', () => {
  const films = async () => '/home/me/Films';
  const going = () => false;
  const engineOf = (status: number, data: unknown = { id: 'f-1' }) =>
    engineWith(async (_url, init) =>
      init.method === 'POST'
        ? Response.json({ data }, { status })
        : Response.json({ data: settings }),
    );

  it('opens the dialog on the folder in use, and gives the page the engine’s id, never the path', async () => {
    const engine = engineOf(201);
    const pick = vi.fn(films);

    expect(await chooseFolderForLinks(pick, engine, 1000, going)).toEqual({ folder: 'f-1' });

    expect(pick).toHaveBeenCalledExactlyOnceWith('C:\\Users\\me\\Downloads');
    const [url, init] = engine.fetch.mock.calls[1]!;
    expect(url).toBe('http://127.0.0.1:47821/api/v1/folders');
    expect(init.method).toBe('POST');
    expect(init.body).toBe(JSON.stringify({ directory: '/home/me/Films' }));
  });

  it('says a folder that cannot be used, a dialog closed, and an engine that fails', async () => {
    expect(await chooseFolderForLinks(films, engineOf(400), 1000, going)).toBe(
      FolderChange.Refused,
    );
    const engine = engineOf(201);
    expect(await chooseFolderForLinks(async () => undefined, engine, 1000, going)).toBe(
      FolderChange.Kept,
    );
    expect(engine.fetch).toHaveBeenCalledTimes(1);
    await expect(chooseFolderForLinks(films, engineOf(500), 1000, going)).rejects.toThrow();
    await expect(chooseFolderForLinks(films, engineOf(201, {}), 1000, going)).rejects.toThrow();
  });

  it('opens no dialog once a quit has begun', async () => {
    const engine = engineOf(201);
    const pick = vi.fn(films);

    expect(await chooseFolderForLinks(pick, engine, 1000, () => true)).toBe(FolderChange.Kept);
    expect(pick).not.toHaveBeenCalled();
  });
});

describe('oneAtATime', () => {
  it('answers a second ask for the same folder with the first one’s, and keeps any other', async () => {
    let close: (value: FolderChange) => void = () => undefined;
    const ask = vi.fn(
      () =>
        new Promise<FolderChange>((resolve) => {
          close = resolve;
        }),
    );
    const once = oneAtATime();

    const first = once('a-1', ask);
    const second = once('a-1', ask);
    expect(await once('b-2', ask)).toBe(FolderChange.Kept);
    close(FolderChange.Changed);

    expect(await first).toBe(FolderChange.Changed);
    expect(await second).toBe(FolderChange.Changed);
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it('asks again once the first has been answered, also when it failed', async () => {
    const ask = vi
      .fn<() => Promise<FolderChange>>()
      .mockRejectedValueOnce(new Error('silent'))
      .mockResolvedValueOnce(FolderChange.Changed);
    const once = oneAtATime();

    await expect(once('a-1', ask)).rejects.toThrow('silent');
    expect(await once('a-1', ask)).toBe(FolderChange.Changed);
  });
});
