import { randomBytes, randomUUID } from 'node:crypto';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { DownloadStatus } from '@scia/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DownloadManager } from './download-manager.ts';
import { HttpSource } from './http-source.ts';
import { JsonStateStore } from './state-store.ts';
import { type RangeServer, startRangeServer } from './testing/range-server.ts';
import { scratchFolder, silentLogger, until } from './testing/scratch.ts';

// What "Download all" of the extension sends from a page, from the request to the files on disk.
describe('the folder of a page (#940)', () => {
  const NAME = 'A trip to the lake';
  const bodies = [randomBytes(9_000), randomBytes(70_000), randomBytes(300)];
  let folder: Awaited<ReturnType<typeof scratchFolder>>;
  let hosts: RangeServer[];
  let manager: DownloadManager;

  const open = () =>
    DownloadManager.open({
      source: new HttpSource('scia-test'),
      store: new JsonStateStore(join(folder.path, 'data', 'state.json')),
      defaultDirectory: join(folder.path, 'downloads'),
      logger: silentLogger,
      retryDelayMs: () => 1,
    });
  const inDownloads = (...names: string[]) => join(folder.path, 'downloads', ...names);

  beforeEach(async () => {
    folder = await scratchFolder();
    hosts = [];
    manager = await open();
  });
  afterEach(async () => {
    await manager.close();
    await Promise.all(hosts.map((host) => host.close()));
    await folder.remove();
  });

  // Each file on a host of its own, called as given.
  async function links(...names: string[]): Promise<string[]> {
    const started = await Promise.all(
      names.map((fileName, at) => startRangeServer({ body: bodies[at]!, fileName })),
    );
    hosts.push(...started);
    return started.map(({ url }) => url);
  }
  const press = (name = NAME) => ({ name, press: randomUUID() });
  const completed = (count: number) =>
    until(() => {
      const { downloads } = manager.snapshot();
      return (
        downloads.length === count &&
        downloads.every(({ status }) => status === DownloadStatus.Completed)
      );
    });
  const madeUp = (count: number) =>
    Array.from({ length: count }, (_, at) => `https://files.example/${String(at)}.jpg`);

  it('holds the files of one press, which are one group', async () => {
    const names = ['a.mp4', 'b.mp4', 'c.mp4'];

    manager.add({ urls: await links(...names), pageFolder: press() });
    await completed(3);

    expect(await readdir(inDownloads())).toEqual([NAME]);
    for (const [at, name] of names.entries()) {
      expect(await readFile(inDownloads(NAME, name))).toEqual(bodies[at]);
    }
    const { downloads, groups } = manager.snapshot();
    expect(groups.map(({ name }) => name)).toEqual([NAME]);
    expect(downloads.map(({ group }) => group)).toEqual(Array(3).fill(groups[0]!.id));
  });

  it.each(['../../x', '..', 'C:\\x', '/etc', 'con', ' ', 'x'.repeat(300)])(
    'is directly inside the download folder: %j',
    (name) => {
      const [one] = manager.add({ urls: madeUp(2), start: false, pageFolder: press(name) });

      const directory = manager.groupFolder(one!.group!);
      expect(dirname(directory)).toBe(inDownloads());
      expect(directory).not.toBe(inDownloads());
    },
  );

  it('is shared by a second press, which is a group of its own and overwrites nothing', async () => {
    const [first, second] = await links('a.mp4', 'a.mp4');

    manager.add({ urls: [first!], pageFolder: press() });
    await completed(1);
    manager.add({ urls: [second!], pageFolder: press() });
    await completed(2);

    expect((await readdir(inDownloads(NAME))).toSorted()).toEqual(['a (1).mp4', 'a.mp4']);
    expect(await readFile(inDownloads(NAME, 'a.mp4'))).toEqual(bodies[0]);
    expect(await readFile(inDownloads(NAME, 'a (1).mp4'))).toEqual(bodies[1]);
    const { downloads, groups } = manager.snapshot();
    expect(groups.map(({ name }) => name)).toEqual([NAME, NAME]);
    expect(new Set(downloads.map(({ group }) => group)).size).toBe(2);
  });

  it('leaves its name to a file that has it', async () => {
    await mkdir(inDownloads(), { recursive: true });
    await writeFile(inDownloads(NAME), 'a file');

    const [one] = manager.add({ urls: madeUp(2), start: false, pageFolder: press() });

    expect(manager.groupFolder(one!.group!)).toBe(inDownloads(`${NAME} (1)`));
    expect(await readFile(inDownloads(NAME), 'utf8')).toBe('a file');
  });

  it('takes the links of one press that come in several requests, in their place', async () => {
    const pageFolder = press();
    const [before] = manager.add({ urls: ['https://files.example/before.zip'], start: false });
    const first = manager.add({ urls: madeUp(200), start: false, pageFolder });
    await until(() => new Date().toISOString() > first[0]!.createdAt);
    const [between] = manager.add({ urls: ['https://files.example/between.zip'], start: false });
    const elsewhere = join(folder.path, 'elsewhere');
    await mkdir(elsewhere);
    await manager.setDownloadDirectory(elsewhere);

    const last = manager.add({
      urls: ['https://files.example/last.jpg'],
      start: false,
      pageFolder,
    });

    const { downloads, groups } = manager.snapshot();
    expect(groups).toHaveLength(1);
    const ids = [before, ...first, ...last, between].map((download) => download!.id);
    expect(downloads.map(({ id }) => id)).toEqual(ids);
    expect(downloads.filter(({ group }) => group === groups[0]!.id)).toHaveLength(201);
    expect(manager.groupFolder(groups[0]!.id)).toBe(inDownloads(NAME));
  });

  it('is made again where the files of the press before have left the list', async () => {
    const pageFolder = press();
    const [gone] = manager.add({ urls: madeUp(1), start: false, pageFolder });
    await manager.removeMany([gone!.id]);

    const [one] = manager.add({ urls: madeUp(1), start: false, pageFolder });

    expect(manager.snapshot().groups.map(({ id }) => id)).toEqual([one!.group]);
  });

  it('is still one group once Scia is closed and opened again', async () => {
    manager.add({ urls: madeUp(3), start: false, pageFolder: press() });
    const before = manager.snapshot();
    await manager.close();

    manager = await open();

    const { downloads, groups } = manager.snapshot();
    expect(groups).toEqual(before.groups);
    expect(downloads.map(({ group }) => group)).toEqual(Array(3).fill(before.groups[0]!.id));
  });

  it('is not made for links with none', async () => {
    manager.add({ urls: await links('a.mp4', 'b.mp4') });
    await completed(2);

    expect((await readdir(inDownloads())).toSorted()).toEqual(['a.mp4', 'b.mp4']);
    const { downloads, groups } = manager.snapshot();
    expect(groups).toEqual([]);
    expect(downloads.map(({ group }) => group)).toEqual([null, null]);
  });
});
