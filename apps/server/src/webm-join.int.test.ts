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

  // Each frame of one kind: when it plays, whether a player may start there, and its bytes but for
  // its track and its place in its cluster.
  async function framesOf(name: string, kind: WebmKind): Promise<string[]> {
    const reader = new WebmReader(kind);
    const frames = reader.push(await readFile(at(name)));
    reader.end();
    return frames.map(
      ({ atMs, key, bytes, timeAt }) =>
        `${String(atMs)} ${String(key)} ${Buffer.from(bytes.subarray(timeAt + 2)).toString('hex')}`,
    );
  }

  it('writes one webm anew, whatever stood at its path, with every frame of both as it was', async () => {
    await writeFile(at('joined'), Buffer.alloc(1024 * 1024, 7));

    await joinThem();

    const joined = await readFile(at('joined'));
    const { size: pictureSize } = await stat(at('picture'));
    const { size: soundSize } = await stat(at('sound'));
    expect(joined.byteLength).toBeLessThan(pictureSize + soundSize + 4096);
    const heldIn = (frames: string[]) =>
      frames.filter((frame) => joined.includes(Buffer.from(frame.split(' ')[2] ?? '', 'hex')));
    const pictures = await framesOf('picture', 'picture');
    const sounds = await framesOf('sound', 'sound');
    expect(pictures).toHaveLength(30);
    expect(sounds.length).toBeGreaterThan(100);
    expect(heldIn(pictures)).toEqual(pictures);
    expect(heldIn(sounds)).toEqual(sounds);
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
