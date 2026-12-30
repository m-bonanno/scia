import { randomBytes } from 'node:crypto';
import { readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Segment } from '@scia/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { HttpSource } from './http-source.ts';
import { PairTask, pictureOf, soundOf } from './pair-task.ts';
import { DiskError } from './remote-source.ts';
import { startRangeServer } from './testing/range-server.ts';
import { scratchFolder } from './testing/scratch.ts';

it('says that it makes the file while the two are joined, and not before (#817)', async () => {
  const folder = await scratchFolder();
  const server = await startRangeServer({ body: randomBytes(1000) });
  const file = {
    url: server.url,
    headers: {},
    totalBytes: 1000,
    resumable: true,
    requestBytes: null,
  };
  const during: boolean[] = [];
  const pair: PairTask = new PairTask({
    source: new HttpSource('scia-test'),
    picture: file,
    sound: file,
    partPath: join(folder.path, 'Made.mp4.scia'),
    join: () => {
      during.push(pair.isMaking);
      return Promise.resolve();
    },
    connections: 1,
    segments: [{ start: 0, end: 2000, downloaded: 0 }],
    onBytes: () => during.push(pair.isMaking),
  });
  try {
    await pair.run(new AbortController().signal);
  } finally {
    await server.close();
    await folder.remove();
  }

  expect(during.length).toBeGreaterThan(2);
  expect(during.pop()).toBe(true);
  expect(during).not.toContain(true);
});

describe('the room a picture and its sound need, joined too (#920)', () => {
  const picture = randomBytes(3000);
  const sound = randomBytes(1000);
  const whole = picture.length + sound.length;
  let folder: Awaited<ReturnType<typeof scratchFolder>>;
  let hosts: Awaited<ReturnType<typeof startRangeServer>>[];
  let asked: string[];
  let partPath: string;

  beforeEach(async () => {
    folder = await scratchFolder();
    partPath = join(folder.path, 'Made.mp4.scia');
    asked = [];
    hosts = [await startRangeServer({ body: picture }), await startRangeServer({ body: sound })];
  });

  afterEach(async () => {
    await Promise.all(hosts.map((host) => host.close()));
    await folder.remove();
  });

  const run = (
    freeBytes: () => Promise<number>,
    segments: readonly Segment[] = [{ start: 0, end: whole, downloaded: 0 }],
  ) => {
    const http = new HttpSource('scia-test');
    const fileOf = (host: number, totalBytes: number) => ({
      url: hosts[host]?.url ?? '',
      headers: {},
      totalBytes,
      resumable: true,
      requestBytes: null,
    });
    return new PairTask({
      source: {
        probe: (...given) => http.probe(...given),
        open: (...given) => {
          asked.push(given[0] === hosts[0]?.url ? 'picture' : 'sound');
          return http.open(...given);
        },
      },
      picture: fileOf(0, picture.length),
      sound: fileOf(1, sound.length),
      partPath,
      join: () => Promise.resolve(),
      connections: 1,
      segments,
      onBytes: () => undefined,
      freeBytes,
    })
      .run(new AbortController().signal)
      .then(
        () => 'joined',
        (error: unknown) => error,
      );
  };

  it('asks for no byte on a disk with room for the two and not for the joined one', async () => {
    expect(await run(() => Promise.resolve(2 * whole - 1))).toBeInstanceOf(DiskError);
    expect(asked).toEqual([]);
    expect(await readdir(folder.path)).toEqual([]);
  });

  it('goes on with just the room for the three, looked at again without the picture', async () => {
    const free = [2 * whole, 2 * whole - picture.length];

    expect(await run(() => Promise.resolve(free.shift() ?? 0))).toBe('joined');
    expect(asked).toEqual(['picture', 'sound']);
    expect(free).toEqual([]);
  });

  it('asks for no byte of the sound when the disk filled up while the picture came', async () => {
    const free = [2 * whole, sound.length + whole - 1];

    expect(await run(() => Promise.resolve(free.shift() ?? 0))).toBeInstanceOf(DiskError);
    expect(asked).toEqual(['picture']);
    expect(await readdir(folder.path)).toEqual(['Made.mp4.scia.picture']);
  });

  it('does not look again at files it kept', async () => {
    await writeFile(pictureOf(partPath), picture);
    await writeFile(soundOf(partPath), Buffer.alloc(sound.length));

    const kept = [
      { start: 0, end: picture.length, downloaded: picture.length },
      { start: picture.length, end: whole, downloaded: 0 },
    ];
    expect(await run(() => Promise.resolve(0), kept)).toBe('joined');
    expect(asked).toEqual(['sound']);
  });
});
