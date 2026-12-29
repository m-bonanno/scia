import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { completedDownloadPath, fileToOpen, groupFolderPath } from './download-location.ts';
import type { EngineAccess } from './engine-access.ts';

const download = {
  id: 'a1b2',
  url: 'https://example.com/film.mkv',
  fileName: 'film.mkv',
  title: null,
  directory: join('home', 'Downloads'),
  kind: 'video',
  status: 'completed',
  totalBytes: 10,
  downloadedBytes: 10,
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
  via: null,
  media: null,
  timeline: null,
  group: null,
  accountMagnet: null,
  createdAt: '2026-11-19T10:00:00.000Z',
  completedAt: '2026-11-19T10:01:00.000Z',
  unmarked: false,
  speedLimitBytesPerSecond: null,
};

function engineAnswering(body: unknown, status = 200) {
  const fetch = vi.fn<EngineAccess['fetch']>(async () => Response.json(body, { status }));
  return { origin: 'http://127.0.0.1:47821', apiToken: 'token', fetch };
}

describe('completedDownloadPath', () => {
  it('asks the engine, with main’s token, where the file is', async () => {
    const engine = engineAnswering({ data: download });

    expect(await completedDownloadPath('a1b2', engine, 1000)).toBe(
      join('home', 'Downloads', 'film.mkv'),
    );
    const [url, init] = engine.fetch.mock.calls[0]!;
    expect(url).toBe('http://127.0.0.1:47821/api/v1/downloads/a1b2');
    expect(init.headers).toEqual({ authorization: 'Bearer token' });
  });

  it('never puts in a request what is not an id', async () => {
    const engine = engineAnswering({ data: download });

    for (const id of ['../settings', 'a/b', '', 'x'.repeat(65), 42, null, { id: 'a1b2' }]) {
      await expect(completedDownloadPath(id, engine, 1000)).rejects.toThrow('Not a download id.');
    }
    expect(engine.fetch).not.toHaveBeenCalled();
  });

  it('shows no file for a download that is not finished', async () => {
    const engine = engineAnswering({ data: { ...download, status: 'downloading' } });

    await expect(completedDownloadPath('a1b2', engine, 1000)).rejects.toThrow('finished');
  });

  it('refuses a download the engine does not know, and an answer that is not a download', async () => {
    await expect(
      completedDownloadPath('a1b2', engineAnswering({ data: download }, 404), 1000),
    ).rejects.toThrow('does not know');
    await expect(
      completedDownloadPath('a1b2', engineAnswering({ data: {} }), 1000),
    ).rejects.toThrow();
  });

  it('stops waiting for an engine that accepts the question and never answers', async () => {
    const silent: EngineAccess = {
      origin: 'http://127.0.0.1:47821',
      apiToken: 'token',
      fetch: (_url, init) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => {
            reject(new Error('aborted'));
          });
        }),
    };

    await expect(completedDownloadPath('a1b2', silent, 20)).rejects.toThrow('aborted');
  });
});

describe('fileToOpen', () => {
  const path = join('home', 'Downloads', 'film.mkv');

  it('is where the finished download is', async () => {
    const engine = engineAnswering({ data: download });

    expect(await fileToOpen('a1b2', engine, 1000, async () => true)).toBe(path);
  });

  it('refuses a file that is no longer on the disk', async () => {
    const isFile = vi.fn(async () => false);

    await expect(
      fileToOpen('a1b2', engineAnswering({ data: download }), 1000, isFile),
    ).rejects.toThrow('The file is gone.');
    expect(isFile).toHaveBeenCalledExactlyOnceWith(path);
  });
});

describe('groupFolderPath', () => {
  const folder = { data: { directory: join('home', 'Downloads', 'Python course') } };
  const aFolder = async () => true;

  // A file can take the folder's name before the group's first byte makes it: "Open folder" never
  // runs it.
  it('refuses what is not a folder on the disk now', async () => {
    const isFolder = vi.fn(async () => false);

    await expect(groupFolderPath('g-1', engineAnswering(folder), 1000, isFolder)).rejects.toThrow(
      'The group’s folder is not a folder.',
    );
    expect(isFolder).toHaveBeenCalledExactlyOnceWith(join('home', 'Downloads', 'Python course'));
  });

  it('looks on the disk itself, unless told how', async () => {
    const here = import.meta.dirname;

    expect(await groupFolderPath('g-1', engineAnswering({ data: { directory: here } }), 1000)).toBe(
      here,
    );
    await expect(
      groupFolderPath('g-1', engineAnswering({ data: { directory: import.meta.filename } }), 1000),
    ).rejects.toThrow('The group’s folder is not a folder.');
  });

  it('asks the engine, with main’s token, where a group’s folder is', async () => {
    const engine = engineAnswering(folder);

    expect(await groupFolderPath('g-1', engine, 1000, aFolder)).toBe(
      join('home', 'Downloads', 'Python course'),
    );
    const [url, init] = engine.fetch.mock.calls[0]!;
    expect(url).toBe('http://127.0.0.1:47821/api/v1/groups/g-1/folder');
    expect(init.headers).toEqual({ authorization: 'Bearer token' });
  });

  it('never puts in a request what is not an id', async () => {
    const engine = engineAnswering(folder);

    for (const id of ['../settings', 'a/b', '..', '', 'x'.repeat(65), 42, null, { id: 'g-1' }]) {
      await expect(groupFolderPath(id, engine, 1000, aFolder)).rejects.toThrow('Not a group id.');
    }
    expect(engine.fetch).not.toHaveBeenCalled();
  });

  it('refuses a group the engine does not know, and an answer that is not a folder', async () => {
    await expect(
      groupFolderPath('g-1', engineAnswering(folder, 404), 1000, aFolder),
    ).rejects.toThrow('The engine does not know this group.');
    await expect(
      groupFolderPath('g-1', engineAnswering({ data: { directory: '' } }), 1000, aFolder),
    ).rejects.toThrow();
  });

  it('stops waiting for an engine that accepts the question and never answers', async () => {
    const silent: EngineAccess = {
      origin: 'http://127.0.0.1:47821',
      apiToken: 'token',
      fetch: (_url, init) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => {
            reject(new Error('aborted'));
          });
        }),
    };

    await expect(groupFolderPath('g-1', silent, 20, aFolder)).rejects.toThrow('aborted');
  });
});
