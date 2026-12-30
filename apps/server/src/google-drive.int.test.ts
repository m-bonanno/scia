import { randomBytes } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { DownloadFailure, DownloadStatus, PageFailure } from '@scia/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DownloadManager } from './download-manager.ts';
import { HttpSource } from './http-source.ts';
import type { RemoteFile, RemoteSource } from './remote-source.ts';
import { JsonStateStore } from './state-store.ts';
import { type RangeServer, startRangeServer } from './testing/range-server.ts';
import { scratchFolder, silentLogger, until } from './testing/scratch.ts';

const ID = '1aB_cD-eF2gH3iJ4kL5mN6oP7qR8sT9u';
const LINK = `https://drive.google.com/file/d/${ID}/view?usp=sharing`;
const FILE = `https://drive.usercontent.google.com/download?id=${ID}&export=download&confirm=t`;

let folder: Awaited<ReturnType<typeof scratchFolder>>;
let server: RangeServer | undefined;
let manager: DownloadManager | undefined;
let asked: string[];

beforeEach(async () => {
  folder = await scratchFolder();
  asked = [];
});
afterEach(async () => {
  await manager?.close();
  await server?.close();
  manager = undefined;
  server = undefined;
  await folder.remove();
});

// Google's address, answered by a host on this computer.
function google(url: () => string, says: Partial<RemoteFile> = {}): RemoteSource {
  const source = new HttpSource('scia-test');
  const here = (address: string) => {
    asked.push(address);
    return url();
  };
  return {
    probe: async (address, headers, signal) => ({
      ...(await source.probe(here(address), headers, signal)),
      ...says,
    }),
    open: (address, headers, range, signal) => source.open(here(address), headers, range, signal),
  };
}

async function download(source: RemoteSource, link = LINK) {
  manager = await DownloadManager.open({
    source,
    store: new JsonStateStore(join(folder.path, 'data', 'state.json')),
    defaultDirectory: join(folder.path, 'downloads'),
    logger: silentLogger,
    retryDelayMs: () => 1,
    pageReader: {
      read: () => Promise.reject(new Error('The page of a file of Drive is never read.')),
      readTitle: () => Promise.resolve(undefined),
    },
  });
  const downloads = manager;
  const [added] = downloads.add({ urls: [link] });
  const now = () => downloads.find(added!.id);
  await until(
    () => now().status === DownloadStatus.Completed || now().status === DownloadStatus.Failed,
  );
  return now();
}

describe('a file of Google Drive (docs/adr/0038)', () => {
  it('is fetched from where Google gives it, with its own name', async () => {
    const body = randomBytes(3 * 1024 * 1024 + 5);
    server = await startRangeServer({ body, fileName: 'setup.zip' });
    const { url } = server;
    const done = await download(google(() => url));

    expect(done).toMatchObject({ status: DownloadStatus.Completed, fileName: 'setup.zip' });
    expect(Buffer.compare(await readFile(join(done.directory, done.fileName)), body)).toBe(0);
    expect(new Set(asked)).toEqual(new Set([FILE]));
  });

  it.each([
    ['https://accounts.google.com/v3/signin', PageFailure.SignIn],
    [FILE, PageFailure.SiteBusy],
    ['https://support.google.com/drive/answer.html', PageFailure.SiteBusy],
  ])('is never a page answered in its place, at %s', async (landed, failure) => {
    server = await startRangeServer({ body: Buffer.from('<html></html>') });
    const { url } = server;
    const failed = await download(
      google(() => url, {
        isPage: true,
        fileName: landed === FILE ? undefined : 'answer.html',
        url: landed,
      }),
    );

    expect(failed).toMatchObject({ status: DownloadStatus.Failed, failure });
    expect(await readdir(join(folder.path, 'downloads')).catch(() => [])).toEqual([]);
  });

  it('may be a page itself, when that is the file', async () => {
    server = await startRangeServer({ body: Buffer.from('<html></html>') });
    const { url } = server;
    const done = await download(
      google(() => url, { isPage: true, fileName: 'notes.html', url: FILE }),
    );
    expect(done).toMatchObject({ status: DownloadStatus.Completed, fileName: 'notes.html' });
  });

  it.each([403, 404])('says the host’s own refusal, %i', async (status) => {
    server = await startRangeServer({ body: Buffer.from('x'), status });
    const { url } = server;
    expect(await download(google(() => url))).toMatchObject({
      failure: DownloadFailure.HttpStatus,
      failureStatus: status,
    });
    expect(asked).toEqual([FILE]);
  });
});
