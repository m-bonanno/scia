import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { readTorrent } from './torrent-file.ts';

const bytes = (text: string) => Buffer.from(text);
const INFO = 'd6:lengthi1024e4:name8:film.mkv12:piece lengthi16384ee';
const HASH = createHash('sha1').update(INFO).digest('hex');

describe('readTorrent', () => {
  it('gives the name of a torrent and its hash, wherever its info stands', () => {
    const last = readTorrent(bytes(`d8:announce17:http://t.example/4:info${INFO}e`));
    const middle = readTorrent(bytes(`d1:ali1el1:xee4:info${INFO}5:nodesle8:url-list0:e\n`));

    expect(last).toEqual({ name: 'film.mkv', hash: HASH });
    expect(middle).toEqual({ name: 'film.mkv', hash: HASH });
  });

  it('counts the bytes of a string, not its letters', () => {
    const name = 'Città 🎬';
    const length = bytes(name).length;

    expect(readTorrent(bytes(`d4:infod4:name${String(length)}:${name}ee`))?.name).toBe(name);
  });

  it('reads one that says no name, or an empty one, or one that is no text', () => {
    for (const info of ['d6:lengthi1ee', 'd4:name0:e', 'd4:name3:   e', 'd4:namei7ee']) {
      expect(readTorrent(bytes(`d4:info${info}e`))).toMatchObject({ name: null });
    }
  });

  it('cuts a name longer than any row shows, as the row goes to the page at every change', () => {
    const name = readTorrent(bytes(`d4:infod4:name9000000:${'x'.repeat(9_000_000)}ee`))?.name;

    expect(name).toMatch(/^x+…$/);
    expect(name).toHaveLength(200);
  });

  it('is nothing for what is not a torrent', () => {
    for (const text of [
      '',
      'not a torrent',
      '<!doctype html>',
      'd',
      'de',
      'i7e',
      'l4:infoe',
      'd8:announce1:ae',
      'd4:info1:ae',
      'd4:infole',
      `d4:info${INFO}`,
      `d4:info${INFO.slice(0, -3)}e`,
      'd4:infod4:name999:film.mkvee',
      'd4:infod4:name99999999999999999999:xee',
      'd4:infod4:name-1:xee',
      'd4:infodi1ei2eee',
      'd4:infod1:ai1ee',
    ]) {
      expect(readTorrent(bytes(text)), text).toBeNull();
    }
  });

  // Held by the spec's own limit, not by a clock: a read that is not linear takes minutes over these.
  it(
    'ends on one nested without end, of numbers without end or of a million entries',
    { timeout: 30_000 },
    () => {
      const deep = bytes(`d4:info${'l'.repeat(5_000_000)}`);
      const long = bytes(`d4:infod4:name${'1'.repeat(5_000_000)}`);
      const entries = bytes(`d4:infod${'4:abcd0:'.repeat(1_200_000)}ee`);

      expect(readTorrent(deep)).toBeNull();
      expect(readTorrent(long)).toBeNull();
      expect(readTorrent(entries)).toMatchObject({ name: null });
    },
  );
});
