import { copyFile, readFile, stat, truncate, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PageFailure, WebmReader, type WebmKind } from '@scia/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PageError } from './media-choice.ts';
import { joinIntoWebm } from './webm-join.ts';
import { scratchFolder } from './testing/scratch.ts';

const FIXTURES = join(import.meta.dirname, 'testing', 'pair');

describe('joinIntoWebm', () => {
  let folder: Awaited<ReturnType<typeof scratchFolder>>;
  const at = (name: string) => join(folder.path, name);
  const joinThem = (picture = 'picture', sound = 'sound') =>
    joinIntoWebm(at(picture), at(sound), at('joined'), new AbortController().signal);

  beforeEach(async () => {
    folder = await scratchFolder();
    await copyFile(join(FIXTURES, 'picture.webm'), at('picture'));
    await copyFile(join(FIXTURES, 'sound.webm'), at('sound'));
  });
  afterEach(async () => {
    await folder.remove();
  });

  const failureOf = (attempt: Promise<unknown>) =>
    attempt.then(
      () => undefined,
      (error: unknown) => (error instanceof PageError ? error.failure : error),
    );

  // Each frame of a file: when it plays, and its bytes from after its place in its cluster.
  async function framesOf(name: string, kind: WebmKind): Promise<string[]> {
    const reader = new WebmReader(kind);
    const frames = reader.push(await readFile(at(name)));
    reader.end();
    return frames.map(
      ({ atMs, bytes, timeAt }) =>
        `${String(atMs)} ${Buffer.from(bytes.subarray(timeAt + 2)).toString('hex')}`,
    );
  }

  // The same of the joined file, by track, read here and not by what wrote it.
  function framesByTrack(file: Buffer): Map<number, string[]> {
    const tracks = new Map<number, string[]>();
    let clusterMs = 0;
    const walk = (from: number, to: number) => {
      for (let at = from; at < to;) {
        const idAt = at + Math.clz32(file.readUInt8(at)) - 23;
        const width = Math.clz32(file.readUInt8(idAt)) - 23;
        const start = idAt + width;
        const size = file.readUIntBE(idAt, Math.min(width, 6)) % 2 ** (7 * Math.min(width, 6));
        const end = start + (width === 8 ? file.readUIntBE(idAt + 2, 6) : size);
        const id = file.subarray(at, idAt).toString('hex');
        if (id === '18538067' || id === '1f43b675') walk(start, end);
        if (id === 'e7') clusterMs = file.readUIntBE(start + 2, 6);
        if (id === 'a3' || id === 'a0') {
          // A group's block comes first in it, its own header before it.
          const inner =
            id === 'a0' ? start + 1 + Math.clz32(file.readUInt8(start + 1)) - 23 : start;
          const track = file.readUInt8(inner) & 0x7f;
          const frame = `${String(clusterMs + file.readInt16BE(inner + 1))} ${file.subarray(inner + 3, end).toString('hex')}`;
          tracks.set(track, [...(tracks.get(track) ?? []), frame]);
        }
        at = end;
      }
    };
    walk(0, file.byteLength);
    return tracks;
  }

  it('writes one webm anew, whatever stood at its path, with every frame of both at its time', async () => {
    await writeFile(at('joined'), Buffer.alloc(1024 * 1024, 7));

    await joinThem();

    const joined = framesByTrack(await readFile(at('joined')));
    const pictures = await framesOf('picture', 'picture');
    const sounds = await framesOf('sound', 'sound');
    expect(pictures).toHaveLength(30);
    expect(sounds.length).toBeGreaterThan(100);
    expect(joined.get(1)).toEqual(pictures);
    expect(joined.get(2)).toEqual(sounds);
  });

  it('stops when it is told to', async () => {
    const stopped = new AbortController();
    stopped.abort(new Error('paused'));

    await expect(
      joinIntoWebm(at('picture'), at('sound'), at('joined'), stopped.signal),
    ).rejects.toThrow('paused');
  });

  it('refuses a file cut short as unreadable, and what is not a picture and a sound of a webm as a format it does not join', async () => {
    expect(await failureOf(joinThem('picture', 'picture'))).toBe(PageFailure.FormatUnsupported);
    expect(await failureOf(joinThem('sound', 'picture'))).toBe(PageFailure.FormatUnsupported);
    await copyFile(join(FIXTURES, 'picture.mp4'), at('mp4'));
    expect(await failureOf(joinThem('mp4'))).toBe(PageFailure.Unreadable);

    const { size } = await stat(at('sound'));
    await truncate(at('sound'), size - 100);
    expect(await failureOf(joinThem())).toBe(PageFailure.Unreadable);
  });
});
