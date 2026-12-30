import { createCipheriv } from 'node:crypto';
import type * as FsPromises from 'node:fs/promises';
import { cp, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { timelineSchema } from '@scia/contracts';
import { DownloadFailure, PageFailure } from '@scia/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VisitorCookie } from './cookies.ts';
import { HlsTask, type HlsTaskOptions, piecesOf } from './hls-task.ts';
import { HttpSource } from './http-source.ts';
import { PageError } from './media-choice.ts';
import { joinIntoMp4 } from './mp4-join.ts';
import { RemoteError } from './remote-source.ts';
import { writeApartStream } from './testing/apart-stream.ts';
import {
  type FolderServer,
  type FolderServerOptions,
  startFolderServer,
} from './testing/folder-server.ts';
import { lasting } from './testing/lasting.ts';
import { holdFile, letFilesGo } from './testing/held-files.ts';
import { scratchFolder, until } from './testing/scratch.ts';

vi.mock('node:fs/promises', async (original) => {
  const { refusingHeld } = await import('./testing/held-files.ts');
  return refusingHeld(await original<typeof FsPromises>());
});

const FIXTURES = join(import.meta.dirname, 'testing', 'hls');

// The top-level boxes of an mp4, by type, in order.
function boxesOf(bytes: Buffer): string[] {
  const types: string[] = [];
  let at = 0;
  while (at + 8 <= bytes.length) {
    const size = bytes.readUInt32BE(at);
    types.push(bytes.subarray(at + 4, at + 8).toString('latin1'));
    if (size < 8) break;
    at += size;
  }
  return types;
}

// A fragmented mp4 of pieces pieces: its header, then a fragment of picture and one of sound for
// each piece, each a moof and its mdat.
function expectAnMp4Of(bytes: Buffer, pieces: number): void {
  const boxes = boxesOf(bytes);
  expect(boxes.slice(0, 2)).toEqual(['ftyp', 'moov']);
  expect(boxes.slice(2)).toEqual(Array.from({ length: pieces * 2 }, () => ['moof', 'mdat']).flat());
}

// The timescale and the duration of the movie's header, both after its name, version and dates.
const TIMESCALE_AT = 16;

// What its header says it lasts, in seconds.
function lengthOf(bytes: Buffer): number {
  const at = bytes.indexOf('mvhd') + TIMESCALE_AT;
  return bytes.readUInt32BE(at + 4) / bytes.readUInt32BE(at);
}

const CONNECTIONS = 2;

describe('HlsTask against a real HTTP host', () => {
  const source = new HttpSource('scia-test');
  let folder: Awaited<ReturnType<typeof scratchFolder>>;
  let server: FolderServer | undefined;

  beforeEach(async () => {
    folder = await scratchFolder();
  });
  afterEach(async () => {
    await server?.close();
    server = undefined;
    await folder.remove();
    letFilesGo();
  });

  async function serve(options: Omit<FolderServerOptions, 'root'> = {}) {
    server = await startFolderServer({ root: FIXTURES, ...options });
    return server;
  }
  function task(playlistUrl: string, overrides: Partial<HlsTaskOptions> = {}): HlsTask {
    return new HlsTask({
      source,
      playlistUrl,
      headers: {},
      partPath: join(folder.path, 'video.mp4.scia'),
      connections: CONNECTIONS,
      onBytes: () => undefined,
      retryDelayMs: () => 1,
      ...overrides,
    });
  }
  const output = () => readFile(join(folder.path, 'video.mp4.scia'));

  it('makes one mp4 of a stream of MPEG-TS pieces, and keeps no piece behind', async () => {
    const host = await serve();
    let counted = 0;
    const stream = task(`${host.url}/ts/index.m3u8`, { onBytes: (count) => (counted += count) });

    await stream.run(new AbortController().signal);

    const mp4 = await output();
    expectAnMp4Of(mp4, 3);
    // mux.js writes that it does not know, which Windows reads as thirteen hours (#728).
    expect(lengthOf(mp4)).toBeCloseTo(3, 1);
    expect(counted).toBe(6580 + 6204 + 6204);
    expect(await readdir(folder.path)).toEqual(['video.mp4.scia']);
  });

  it('keeps a piece once the program that holds it lets it go, as an antivirus does on Windows (#634)', async () => {
    const host = await serve();
    const pieces = piecesOf(join(folder.path, 'video.mp4.scia'));
    const tries = holdFile(join(pieces, '1.piece.part'), (count) => count < 3);

    await task(`${host.url}/ts/index.m3u8`).run(new AbortController().signal);

    expectAnMp4Of(await output(), 3);
    expect(tries()).toBeGreaterThanOrEqual(3);
  });

  it('puts fragmented mp4 pieces as they are behind their init segment, which says how long they last (#728)', async () => {
    const host = await serve();

    await task(`${host.url}/fmp4/index.m3u8`).run(new AbortController().signal);

    const parts = await Promise.all(
      ['init.mp4', 'segment0.m4s', 'segment1.m4s', 'segment2.m4s'].map((name) =>
        readFile(join(FIXTURES, 'fmp4', name)),
      ),
    );
    const given = Buffer.concat(parts);
    expect(lengthOf(given)).toBe(0);
    expect(Buffer.compare(await output(), lasting(given, 3))).toBe(0);
  });

  // As Loom's are: the playlist signed in its address, and its pieces named with no signature.
  it.each(['ts', 'fmp4', 'aes'])(
    'asks for the pieces of a signed stream, its init segment and its key as its site signs them: %s (#872)',
    async (stream) => {
      const streamQueries = { pieces: 'Policy=a~b%2Bc_&Signature=s~1', key: 'Signature=k~1' };
      const host = await serve({
        signature: (path) => (path.endsWith('key.bin') ? streamQueries.key : streamQueries.pieces),
      });

      await task(`${host.url}/${stream}/index.m3u8?${streamQueries.pieces}`, {
        streamQueries,
      }).run(new AbortController().signal);

      expect((await output()).length).toBeGreaterThan(0);
      expect(await readdir(folder.path)).toEqual(['video.mp4.scia']);
    },
  );

  it('keeps what a piece is named with, but for what its site signs again (#872)', async () => {
    const root = join(folder.path, 'site');
    await cp(join(FIXTURES, 'ts'), root, { recursive: true });
    const playlist = await readFile(join(root, 'index.m3u8'), 'utf8');
    await writeFile(
      join(root, 'index.m3u8'),
      playlist.replaceAll('.mpegts', '.mpegts?part=a~b&Signature=old'),
    );
    const host = await startFolderServer({
      root,
      signature: (path) => (path.endsWith('.m3u8') ? '' : 'part=a~b&Signature=new'),
    });
    server = host;

    await task(`${host.url}/index.m3u8`, {
      streamQueries: { pieces: 'Signature=new', key: '' },
    }).run(new AbortController().signal);

    expectAnMp4Of(await output(), 3);
  });

  it('takes a stream that lasts less than half of its video for a notice, before a piece is asked (#876)', async () => {
    const host = await serve();
    const lasting = (videoSeconds: number | null) =>
      task(`${host.url}/ts/index.m3u8`, { videoSeconds }).run(new AbortController().signal);

    for (const videoSeconds of [6.5, 895, 5000]) {
      await expect(lasting(videoSeconds)).rejects.toMatchObject({
        failure: PageFailure.VideoUnavailable,
      });
    }
    expect(host.asked).toEqual(Array(3).fill('/ts/index.m3u8'));
    // Some of yt-dlp's readers give the milliseconds: 3000 is this stream's own length.
    for (const videoSeconds of [6, 3, 1, null, 3000, 3200]) await lasting(videoSeconds);
    expectAnMp4Of(await output(), 3);
  });

  describe('whose sound is in a playlist of its own (#877)', () => {
    let pieces: Awaited<ReturnType<typeof writeApartStream>>;
    async function site(options: Omit<FolderServerOptions, 'root'> = {}) {
      const root = join(folder.path, 'site');
      pieces = await writeApartStream(root);
      server = await startFolderServer({ root, ...options });
      return server;
    }
    const apart = (host: FolderServer, overrides: Partial<HlsTaskOptions> = {}) =>
      task(`${host.url}/picture.m3u8`, {
        sound: { playlistUrl: `${host.url}/sound.m3u8`, headers: {} },
        ...overrides,
      });

    it('makes the mp4 the two files joined are, and keeps no piece behind', async () => {
      const host = await site();
      const stream = apart(host);

      await stream.run(new AbortController().signal);

      const joined = join(folder.path, 'joined.mp4');
      const files = join(import.meta.dirname, 'testing', 'pair');
      await joinIntoMp4(
        join(files, 'picture-fragmented.mp4'),
        join(files, 'sound-fragmented.m4a'),
        joined,
        new AbortController().signal,
      );
      const made = await output();
      const fragmentsOf = (bytes: Buffer) => bytes.subarray(bytes.indexOf('moof') - 4);
      expect(boxesOf(made).filter((type) => type === 'moof')).toHaveLength(
        pieces.picture + pieces.sound,
      );
      expect(Buffer.compare(fragmentsOf(made), fragmentsOf(await readFile(joined)))).toBe(0);
      expect(lengthOf(made)).toBeCloseTo(3, 0);
      expect(await readdir(folder.path)).toEqual(['joined.mp4', 'site', 'video.mp4.scia']);
    });

    it('is as far as its picture and the sound that plays with it are', async () => {
      const host = await site();
      const seen: number[] = [];
      const stream: HlsTask = apart(host, {
        connections: 1,
        onBytes: () => {
          const { timeline, wholeBytes, downloadedBytes } = stream.progress();
          const done = timeline?.segments.reduce((sum, { downloaded }) => sum + downloaded, 0) ?? 0;
          seen.push(done);
          expect(downloadedBytes).toBeGreaterThanOrEqual(wholeBytes);
          // Something of the sound is still on its way or asked: never all there.
          if (timeline !== null) expect(done).toBeLessThan(timeline.totalMs);
        },
      });

      await stream.run(new AbortController().signal);

      expect(seen).toEqual(seen.toSorted((a, b) => a - b));
      expect(stream.progress().timeline).toMatchObject({ totalMs: pieces.picture * 1000 });
      expect(stream.covered().downloadedBytes).toBeGreaterThan(0);
      expect(
        stream
          .progress()
          .timeline?.segments.every(({ start, end, downloaded }) => downloaded === end - start),
      ).toBe(true);
    });

    it('goes on after a pause with the pieces of both', async () => {
      // The two playlists, the two init segments and three pieces of the six.
      const host = await site({ holdAfter: 7 });
      const pause = new AbortController();
      const first = apart(host, { connections: 1 });
      const running = first.run(pause.signal);
      // The one after them is asked once they are kept.
      await until(() => host.asked.length === 8);
      pause.abort(new Error('paused'));
      await expect(running).rejects.toThrow('paused');
      host.release();
      const kept = first.covered().downloadedBytes;

      let fetched = 0;
      const second = apart(host, { onBytes: (count) => (fetched += count) });
      await second.run(new AbortController().signal);

      expect(kept).toBeGreaterThan(0);
      expect(fetched).toBe(second.covered().downloadedBytes - kept);
    });

    describe("signed with a visitor's cookies (#882)", () => {
      const KEY = Buffer.from('000102030405060708090a0b0c0d0e0f', 'hex');
      const SENT = 'spec-visitor=spec-0000';
      const cookies: VisitorCookie[] = [
        {
          name: 'spec-visitor',
          value: 'spec-0000',
          domain: '127.0.0.1',
          path: '/',
          secure: false,
          hostOnly: true,
          expires: null,
        },
      ];
      const signed = (path: string) => (/\.(m3u8|bin)$/.test(path) ? SENT : undefined);
      let pieceHost: FolderServer | undefined;
      afterEach(async () => {
        await pieceHost?.close();
        pieceHost = undefined;
      });
      const withCookies = (host: FolderServer, ofSound: readonly VisitorCookie[] | undefined) =>
        apart(host, {
          cookies,
          sound: {
            playlistUrl: `${host.url}/sound.m3u8`,
            headers: {},
            ...(ofSound && { cookies: ofSound }),
          },
        });
      async function inTheClear(): Promise<Buffer> {
        const root = join(folder.path, 'clear');
        await writeApartStream(root);
        const host = await startFolderServer({ root });
        const partPath = join(folder.path, 'clear.mp4.scia');
        await apart(host, { partPath }).run(new AbortController().signal);
        await host.close();
        return readFile(partPath);
      }

      it('makes the mp4 when the playlists and the key are refused without them', async () => {
        const root = join(folder.path, 'site');
        await writeApartStream(root, { key: KEY });
        server = await startFolderServer({ root, cookie: signed });

        await withCookies(server, cookies).run(new AbortController().signal);

        expect(Buffer.compare(await output(), await inTheClear())).toBe(0);
        expect(server.asked).toContain('/key.bin');
        expect(server.cookies.every(({ cookie }) => cookie === SENT)).toBe(true);
      });

      it('sends none to the host of its pieces, which they are not for', async () => {
        const root = join(folder.path, 'site');
        await mkdir(root, { recursive: true });
        pieceHost = await startFolderServer({ root });
        const piecesAt = `${pieceHost.url.replace('127.0.0.1', 'localhost')}/`;
        await writeApartStream(root, { key: KEY, piecesAt });
        server = await startFolderServer({ root, cookie: signed });

        await withCookies(server, cookies).run(new AbortController().signal);

        expect(Buffer.compare(await output(), await inTheClear())).toBe(0);
        // Of each, its init segment and three pieces.
        expect(pieceHost.cookies).toHaveLength(8);
        expect(pieceHost.cookies.every(({ cookie }) => cookie === undefined)).toBe(true);
      });

      it("never sends the picture's with a request of the sound", async () => {
        const host = await site();

        await withCookies(host, undefined).run(new AbortController().signal);

        const ofPicture = host.cookies.filter(({ path }) => path.includes('picture'));
        const ofSound = host.cookies.filter(({ path }) => path.includes('sound'));
        expect(new Set(ofPicture.map(({ cookie }) => cookie))).toEqual(new Set([SENT]));
        expect(new Set(ofSound.map(({ cookie }) => cookie))).toEqual(new Set([undefined]));
      });
    });

    // The folder of the picture's pieces, or of the sound's, and what they are of.
    it.each([
      ['a stream that had both', '', '|1000,1000,1000'],
      ['another sound', 'sound', 'other|1000,1000,1000'],
    ])('takes no piece kept of %s', async (_of, inside, label) => {
      const host = await site();
      expect(pieces).toEqual({ picture: 3, sound: 3 });
      const kept = join(piecesOf(join(folder.path, 'video.mp4.scia')), inside);
      await mkdir(kept, { recursive: true });
      await writeFile(join(kept, '0.piece'), 'kept of another');
      await writeFile(join(kept, 'variant'), label);
      let fetched = 0;
      const stream = apart(host, { onBytes: (count) => (fetched += count) });

      await stream.run(new AbortController().signal);

      expect(fetched).toBe(stream.covered().downloadedBytes);
    });

    it('asks the pieces of both in the order they play', async () => {
      const host = await site();

      await apart(host, { connections: 1 }).run(new AbortController().signal);

      // After the two playlists and the two init segments.
      expect(host.asked.slice(4)).toEqual(
        [0, 1, 2].flatMap(() => ['/picture-fragmented.mp4', '/sound-fragmented.m4a']),
      );
    });

    it('goes on with the sound it kept at another address, told by what its reader calls it', async () => {
      const host = await site();
      const root = join(folder.path, 'site');
      await writeApartStream(join(root, 'again'));
      const soundAt = (path: string, formatId: string) => ({
        sound: { playlistUrl: `${host.url}${path}/sound.m3u8`, headers: {}, formatId },
      });
      const pause = new AbortController();
      let fetched = 0;
      // Stopped as its last piece arrives: every other is kept.
      const first = apart(host, {
        connections: 1,
        ...soundAt('', 'high'),
        onBytes: () => {
          if (host.asked.length === 4 + 6) pause.abort(new Error('paused'));
        },
      });
      await expect(first.run(pause.signal)).rejects.toThrow('paused');

      const again = apart(host, {
        ...soundAt('/again', 'high'),
        onBytes: (count) => (fetched += count),
      });
      await again.run(new AbortController().signal);
      expect(fetched).toBe(again.covered().downloadedBytes - first.covered().downloadedBytes);
      expect(first.covered().downloadedBytes).toBeGreaterThan(fetched);
    });

    it('asks each playlist for its pieces as its own site signs them', async () => {
      const host = await site({
        signature: (path) => (path.includes('picture') ? 'Signature=p~1' : 'Signature=s~1'),
      });

      await task(`${host.url}/picture.m3u8?Signature=p~1`, {
        streamQueries: { pieces: 'Signature=p~1', key: '' },
        sound: {
          playlistUrl: `${host.url}/sound.m3u8?Signature=s~1`,
          headers: {},
          streamQueries: { pieces: 'Signature=s~1', key: '' },
        },
      }).run(new AbortController().signal);

      expect((await output()).length).toBeGreaterThan(0);
    });

    it('is not joined, told before a piece is asked, when it is of MPEG-TS, of two pictures, or changes partway', async () => {
      const host = await site();
      const root = join(folder.path, 'site');
      await cp(join(FIXTURES, 'ts'), join(root, 'ts'), { recursive: true });
      const sound = await readFile(join(root, 'sound.m3u8'), 'utf8');
      await writeFile(
        join(root, 'jumps.m3u8'),
        sound.replace(/(#EXTINF:1,[^]*?)#EXTINF:1,/, '$1#EXT-X-DISCONTINUITY\n#EXTINF:1,'),
      );
      for (const other of ['ts/index.m3u8', 'picture.m3u8', 'jumps.m3u8']) {
        await expect(
          apart(host, { sound: { playlistUrl: `${host.url}/${other}`, headers: {} } }).run(
            new AbortController().signal,
          ),
        ).rejects.toMatchObject({ failure: PageFailure.NotJoined });
      }
      const initsAlone = host.asked.filter((path) => !path.endsWith('.m3u8'));
      expect(initsAlone.every((path) => path === '/picture-fragmented.mp4')).toBe(true);
      expect(initsAlone.length).toBeLessThanOrEqual(3);
    });
  });

  it('opens pieces encrypted with AES-128 with the key the playlist names', async () => {
    const host = await serve();

    await task(`${host.url}/aes/index.m3u8`).run(new AbortController().signal);

    expectAnMp4Of(await output(), 3);
    expect(host.asked.filter((path) => path === '/aes/key.bin')).toHaveLength(1);
  });

  it('says that it makes the file from the first byte written of it (#817)', async () => {
    const host = await serve();
    const during: (readonly [string, boolean])[] = [];
    // The init segment is asked for as the file is begun, once every piece is here.
    const stream: HlsTask = task(`${host.url}/fmp4/index.m3u8`, {
      source: {
        probe: (...asked) => source.probe(...asked),
        open: (url, ...asked) => {
          during.push([url.split('/').at(-1) ?? '', stream.isMaking]);
          return source.open(url, ...asked);
        },
      },
    });

    await stream.run(new AbortController().signal);

    expect(during.at(-1)).toEqual(['init.mp4', true]);
    expect(during.slice(0, -1).every(([, isMaking]) => !isMaking)).toBe(true);
  });

  it('says how far it is by the pieces and how long each lasts', async () => {
    const host = await serve();
    const stream = task(`${host.url}/ts/index.m3u8`);

    await stream.run(new AbortController().signal);

    expect(stream.progress().timeline).toEqual({
      totalMs: 3000,
      segments: [
        { start: 0, end: 1000, downloaded: 1000 },
        { start: 1000, end: 2000, downloaded: 1000 },
        { start: 2000, end: 3000, downloaded: 1000 },
      ],
    });
    expect(stream.progress().downloadedBytes).toBe(6580 + 6204 + 6204);
    // What the row is sent passes the contract the page and main read it with.
    expect(() => timelineSchema.parse(stream.progress().timeline)).not.toThrow();
  });

  it('counts as kept the bytes of whole pieces alone, never of the one on its way (#794)', async () => {
    const host = await serve();
    const seen: { fetched: number; kept: number }[] = [];
    const stream: HlsTask = task(`${host.url}/ts/index.m3u8`, {
      connections: 1,
      onBytes: () => {
        seen.push({
          fetched: stream.progress().downloadedBytes,
          kept: stream.covered().downloadedBytes,
        });
      },
    });

    await stream.run(new AbortController().signal);

    expect(seen.some(({ fetched, kept }) => fetched > kept)).toBe(true);
    expect([0, 6580, 6580 + 6204]).toEqual(
      expect.arrayContaining([...new Set(seen.map(({ kept }) => kept))]),
    );
    expect(stream.covered().downloadedBytes).toBe(6580 + 6204 + 6204);
  });

  it('goes on after a pause with the pieces it has, asking for none of them again', async () => {
    const host = await serve({ delayMs: 150 });
    const first = task(`${host.url}/ts/index.m3u8`, { connections: 1 });
    const pause = new AbortController();
    const running = first.run(pause.signal);
    await until(
      () => first.progress().timeline?.segments.some((piece) => piece.downloaded > 0) === true,
    );
    pause.abort(new Error('paused'));
    await expect(running).rejects.toThrow('paused');
    const kept = (first.progress().timeline?.segments ?? []).flatMap((piece, index) =>
      piece.downloaded > 0 ? [index] : [],
    );

    // A host of its own: a request the first task sent before the pause can reach its host after it
    // (#127), and here every request is the second's.
    const later = await startFolderServer({ root: FIXTURES });
    try {
      await task(`${later.url}/ts/index.m3u8`).run(new AbortController().signal);
    } finally {
      await later.close();
    }

    expect(kept.length).toBeGreaterThan(0);
    const lacked = [0, 1, 2].filter((index) => !kept.includes(index));
    expect(later.asked.toSorted()).toEqual(
      ['/ts/index.m3u8', ...lacked.map((index) => `/ts/segment${String(index)}.mpegts`)].toSorted(),
    );
    expectAnMp4Of(await output(), 3);
  });

  it('says its pieces only once it has read what it kept: never every piece at nothing on a resume', async () => {
    const host = await serve({ delayMs: 100 });
    const first = task(`${host.url}/ts/index.m3u8`, { connections: 1 });
    const pause = new AbortController();
    const running = first.run(pause.signal);
    await until(
      () => first.progress().timeline?.segments.some((piece) => piece.downloaded > 0) === true,
    );
    pause.abort(new Error('paused'));
    await expect(running).rejects.toThrow('paused');

    const second = task(`${host.url}/ts/index.m3u8`);
    const resumed = second.run(new AbortController().signal);
    let firstSeen: ReturnType<HlsTask['progress']>['timeline'] = null;
    while (firstSeen === null) {
      await new Promise((resolve) => setImmediate(resolve));
      firstSeen = second.progress().timeline;
    }
    await resumed;

    expect(firstSeen.segments.some((piece) => piece.downloaded > 0)).toBe(true);
  });

  it('asks a host that failed a piece again', async () => {
    const host = await serve({ failOnce: ['/ts/segment1.mpegts'] });

    await task(`${host.url}/ts/index.m3u8`).run(new AbortController().signal);

    expect(host.asked.filter((path) => path === '/ts/segment1.mpegts')).toHaveLength(2);
    expectAnMp4Of(await output(), 3);
  });

  it('asks a piece again whose connection was cut on the way', async () => {
    const host = await serve({ cutOnce: ['/ts/segment1.mpegts'] });

    await task(`${host.url}/ts/index.m3u8`).run(new AbortController().signal);

    expect(host.asked.filter((path) => path === '/ts/segment1.mpegts')).toHaveLength(2);
    expectAnMp4Of(await output(), 3);
  });

  it('reads every piece against the speed limit, and gives back what it booked', async () => {
    const host = await serve();
    let took = 0;
    let settled = 0;
    const stream = task(`${host.url}/ts/index.m3u8`, {
      allowance: () => ({
        next: () => ({ ms: 0, over: async () => undefined }),
        took: (count: number) => {
          took += count;
        },
        settle: () => {
          settled += 1;
        },
      }),
    });

    await stream.run(new AbortController().signal);

    expect(took).toBe(
      6580 + 6204 + 6204 + (await readFile(join(FIXTURES, 'ts', 'index.m3u8'))).length,
    );
    expect(settled).toBe(4);
  });

  // A stream whose init segment and pieces are ranges of one file, and that file's bytes.
  // `past`: how many bytes the last piece's range goes past the end of the file. `tail`: what the
  // file has after the last piece.
  async function rangesOfOneFile(
    past = 0,
    tail = Buffer.alloc(0),
  ): Promise<{ readonly site: string; readonly whole: Buffer }> {
    const parts = await Promise.all(
      ['init.mp4', 'segment0.m4s', 'segment1.m4s', 'segment2.m4s'].map((name) =>
        readFile(join(FIXTURES, 'fmp4', name)),
      ),
    );
    const [init, a, b, c] = parts as [Buffer, Buffer, Buffer, Buffer];
    const site = join(folder.path, 'site');
    await cp(join(FIXTURES, 'fmp4'), site, { recursive: true });
    await writeFile(join(site, 'all.mp4'), Buffer.concat([...parts, tail]));
    await writeFile(
      join(site, 'ranges.m3u8'),
      [
        '#EXTM3U',
        '#EXT-X-TARGETDURATION:1',
        `#EXT-X-MAP:URI="all.mp4",BYTERANGE="${String(init.length)}@0"`,
        '#EXTINF:1,',
        `#EXT-X-BYTERANGE:${String(a.length)}@${String(init.length)}`,
        'all.mp4',
        '#EXTINF:1,',
        `#EXT-X-BYTERANGE:${String(b.length)}`,
        'all.mp4',
        '#EXTINF:1,',
        `#EXT-X-BYTERANGE:${String(c.length + past)}`,
        'all.mp4',
        '#EXT-X-ENDLIST',
      ].join('\n'),
    );
    return { site, whole: Buffer.concat(parts) };
  }

  it('fetches pieces and an init segment that are ranges of one file, with and without an offset', async () => {
    const { site, whole } = await rangesOfOneFile();
    server = await startFolderServer({ root: site });

    await task(`${server.url}/ranges.m3u8`).run(new AbortController().signal);

    expect(Buffer.compare(await output(), lasting(whole, 3))).toBe(0);
  });

  it('asks again for a piece that came shorter than its range', async () => {
    const { site, whole } = await rangesOfOneFile();
    server = await startFolderServer({ root: site, missesRange: { by: 10, times: 2 } });

    await task(`${server.url}/ranges.m3u8`).run(new AbortController().signal);

    expect(Buffer.compare(await output(), lasting(whole, 3))).toBe(0);
  });

  it('waits as long as a busy host asks before it asks for a piece again (#656)', async () => {
    const host = await serve();
    let busyUntil: number | undefined;
    const busy: HlsTaskOptions['source'] = {
      probe: (...asked) => source.probe(...asked),
      open: (url, ...asked) => {
        if (url.endsWith('/segment0.mpegts')) {
          busyUntil ??= performance.now() + 900;
          if (performance.now() < busyUntil) {
            const said = { status: 503, retryAfterMs: 1000 };
            return Promise.reject(new RemoteError(DownloadFailure.HttpStatus, true, 'Busy.', said));
          }
        }
        return source.open(url, ...asked);
      },
    };

    await task(`${host.url}/ts/index.m3u8`, { source: busy }).run(new AbortController().signal);

    expectAnMp4Of(await output(), 3);
  });

  it('asks again for a short piece also when the host will not say how long its file is', async () => {
    const { site, whole } = await rangesOfOneFile();
    server = await startFolderServer({ root: site, missesRange: { by: 10, times: 1 } });
    const refusing: HlsTaskOptions['source'] = {
      probe: () => Promise.reject(new RemoteError(DownloadFailure.HttpStatus, false, 'Refused.')),
      open: (...asked) => source.open(...asked),
    };

    await task(`${server.url}/ranges.m3u8`, { source: refusing }).run(new AbortController().signal);

    expect(Buffer.compare(await output(), lasting(whole, 3))).toBe(0);
  });

  it('keeps of a piece that came longer than its range the bytes of the range, asked once and read no further', async () => {
    const TAIL = 16 * 1024 * 1024;
    const { site, whole } = await rangesOfOneFile(0, Buffer.alloc(TAIL));
    server = await startFolderServer({ root: site, missesRange: { by: -TAIL, times: Infinity } });
    let read = 0;

    await task(`${server.url}/ranges.m3u8`, {
      onBytes: (count) => {
        read += count;
      },
    }).run(new AbortController().signal);

    expect(Buffer.compare(await output(), lasting(whole, 3))).toBe(0);
    // A read or two of each piece, not the file's tail.
    expect(read).toBeLessThan(TAIL / 8);
    // The three pieces and the init segment.
    expect(server.asked.filter((path) => path === '/all.mp4')).toHaveLength(4);
  });

  it('takes a last piece whose range goes past the end of its file up to that end', async () => {
    const { site, whole } = await rangesOfOneFile(10);
    server = await startFolderServer({ root: site });

    await task(`${server.url}/ranges.m3u8`).run(new AbortController().signal);

    expect(Buffer.compare(await output(), lasting(whole, 3))).toBe(0);
  });

  it('fails a stream whose host goes on sending less than a range of it', async () => {
    const { site } = await rangesOfOneFile();
    server = await startFolderServer({ root: site, missesRange: { by: 10, times: Infinity } });

    const failure = await task(`${server.url}/ranges.m3u8`)
      .run(new AbortController().signal)
      .catch((error: unknown) => error);

    expect(failure).toMatchObject({ failure: DownloadFailure.Incomplete });
  });

  it('opens encrypted fragmented pieces behind an init segment named before the key, which is clear', async () => {
    const site = join(folder.path, 'site');
    await cp(join(FIXTURES, 'fmp4'), site, { recursive: true });
    const key = Buffer.from('000102030405060708090a0b0c0d0e0f', 'hex');
    const iv = Buffer.alloc(16, 7);
    for (const name of ['segment0.m4s', 'segment1.m4s', 'segment2.m4s']) {
      const clear = await readFile(join(site, name));
      const cipher = createCipheriv('aes-128-cbc', key, iv);
      await writeFile(join(site, name), Buffer.concat([cipher.update(clear), cipher.final()]));
    }
    await writeFile(join(site, 'key.bin'), key);
    const playlist = await readFile(join(site, 'index.m3u8'), 'utf8');
    await writeFile(
      join(site, 'locked.m3u8'),
      playlist.replace(
        /(#EXT-X-MAP:[^\n]*\n)/,
        `$1#EXT-X-KEY:METHOD=AES-128,URI="key.bin",IV=0x${iv.toString('hex')}\n`,
      ),
    );
    server = await startFolderServer({ root: site });

    await task(`${server.url}/locked.m3u8`).run(new AbortController().signal);

    const plain = await Promise.all(
      ['init.mp4', 'segment0.m4s', 'segment1.m4s', 'segment2.m4s'].map((name) =>
        readFile(join(FIXTURES, 'fmp4', name)),
      ),
    );
    expect(Buffer.compare(await output(), lasting(Buffer.concat(plain), 3))).toBe(0);
  });

  it('opens pieces with a key the playlist holds itself, and asks nobody for it (#821)', async () => {
    const site = join(folder.path, 'site');
    await cp(join(FIXTURES, 'aes'), site, { recursive: true });
    const key = await readFile(join(site, 'key.bin'));
    const playlist = await readFile(join(site, 'index.m3u8'), 'utf8');
    const held = `data:application/octet-stream;base64,${key.toString('base64')}`;
    await writeFile(join(site, 'held.m3u8'), playlist.replace('key.bin', held));
    server = await startFolderServer({ root: site });

    await task(`${server.url}/held.m3u8`).run(new AbortController().signal);

    expectAnMp4Of(await output(), 3);
    expect(server.asked).not.toContain('/key.bin');
  });

  it('says that a key the playlist holds is no key, when it is not one (#821)', async () => {
    const site = join(folder.path, 'site');
    await cp(join(FIXTURES, 'aes'), site, { recursive: true });
    const playlist = await readFile(join(site, 'index.m3u8'), 'utf8');
    await writeFile(join(site, 'held.m3u8'), playlist.replace('key.bin', 'data:,short'));
    server = await startFolderServer({ root: site });

    await expect(
      task(`${server.url}/held.m3u8`).run(new AbortController().signal),
    ).rejects.toMatchObject({ failure: PageFailure.Unreadable });
  });

  it('says the failure of the piece that failed, not the end of a wait to ask again', async () => {
    const site = join(folder.path, 'site');
    await cp(join(FIXTURES, 'ts'), site, { recursive: true });
    await writeFile(
      join(site, 'index.m3u8'),
      '#EXTM3U\n#EXT-X-TARGETDURATION:1\n#EXTINF:1,\nsegment0.mpegts\n#EXTINF:1,\ngone.mpegts\n#EXT-X-ENDLIST\n',
    );
    // The first piece answers 503, and its connection waits to ask again, while the second's is
    // refused for good.
    server = await startFolderServer({ root: site, failOnce: ['/segment0.mpegts'], delayMs: 50 });

    const failure = await task(`${server.url}/index.m3u8`, { retryDelayMs: () => 10_000 })
      .run(new AbortController().signal)
      .then(
        () => undefined,
        (error: unknown) => error,
      );

    expect(failure).toBeInstanceOf(RemoteError);
    expect((failure as RemoteError).status).toBe(404);
  });

  it('stops every connection when a piece fails for good, and fetches nothing after', async () => {
    const copy = join(folder.path, 'site');
    await cp(join(FIXTURES, 'ts'), copy, { recursive: true });
    const names = [
      'segment0',
      'gone',
      'segment1',
      'segment2',
      'segment0',
      'segment1',
      'segment2',
      'segment0',
    ];
    await writeFile(
      join(copy, 'index.m3u8'),
      `#EXTM3U\n#EXT-X-TARGETDURATION:1\n${names.map((name) => `#EXTINF:1,\n${name}.mpegts`).join('\n')}\n#EXT-X-ENDLIST\n`,
    );
    server = await startFolderServer({ root: copy, delayMs: 100 });

    await expect(
      task(`${server.url}/index.m3u8`).run(new AbortController().signal),
    ).rejects.toThrow();
    const askedAtStop = server.asked.length;
    // A stretch in which a connection that went on would ask for piece after piece, at the host's
    // 100 ms a piece: the wait is the case itself.
    // eslint-disable-next-line scia/no-fixed-sleep -- the case itself: a stretch to watch
    await new Promise((resolve) => setTimeout(resolve, 800));

    // A request a connection sent just before the stop can reach the host after the task ended:
    // in flight, not a connection that went on (#162). The failed connection has none, and each
    // other one at most one, since a connection fetches one piece at a time.
    expect(server.asked.length - askedAtStop).toBeLessThanOrEqual(CONNECTIONS - 1);
    // The other connection stopped at the piece it had: not every piece was asked for.
    expect(server.asked.filter((path) => path.endsWith('.mpegts')).length).toBeLessThan(
      names.length,
    );
  });

  // Unlike a file, which begins with one connection (#870): a host sends a stream no faster than
  // it plays, and its pieces are cut already.
  it.each([8, 3])('asks for %i pieces at once from the start, as Settings says', async (count) => {
    const site = join(folder.path, 'site');
    await cp(join(FIXTURES, 'ts'), site, { recursive: true });
    const pieces = Array.from({ length: 10 }, (_, index) => index % 3);
    await writeFile(
      join(site, 'index.m3u8'),
      `#EXTM3U\n#EXT-X-TARGETDURATION:1\n${pieces.map((piece) => `#EXTINF:1,\nsegment${String(piece)}.mpegts`).join('\n')}\n#EXT-X-ENDLIST\n`,
    );
    // The playlist is answered, and every piece is held.
    const host = await startFolderServer({ root: site, holdAfter: 1 });
    server = host;
    const askedPieces = () => host.asked.filter((path) => path.endsWith('.mpegts')).length;

    const running = task(`${host.url}/index.m3u8`, { connections: count }).run(
      new AbortController().signal,
    );
    await until(() => askedPieces() >= count);
    // eslint-disable-next-line scia/no-fixed-sleep -- the case itself: a stretch in which one more would be asked
    await new Promise((resolve) => setTimeout(resolve, 200));
    const whileHeld = askedPieces();
    host.release();
    await running;

    expect(whileHeld).toBe(count);
    expectAnMp4Of(await output(), pieces.length);
  });

  it('stops waiting to ask again when it is told to stop', async () => {
    const host = await serve({ failOnce: ['/ts/segment0.mpegts'] });
    const stopped = new AbortController();
    const running = task(`${host.url}/ts/index.m3u8`, { retryDelayMs: () => 10_000 }).run(
      stopped.signal,
    );
    await until(() => host.asked.includes('/ts/segment0.mpegts'));

    const startedAt = Date.now();
    stopped.abort(new Error('paused'));
    await expect(running).rejects.toThrow('paused');
    expect(Date.now() - startedAt).toBeLessThan(2000);
  });

  it('refuses, before fetching a piece, a stream that changes partway: Scia cannot make one mp4 of it yet', async () => {
    const copy = join(folder.path, 'site');
    await cp(FIXTURES, copy, { recursive: true });
    const ts = await readFile(join(copy, 'ts', 'index.m3u8'), 'utf8');
    await writeFile(
      join(copy, 'ts', 'jump.m3u8'),
      ts.replace(
        '#EXTINF:1.000000,\nsegment1',
        '#EXT-X-DISCONTINUITY\n#EXTINF:1.000000,\nsegment1',
      ),
    );
    const fmp4 = await readFile(join(copy, 'fmp4', 'index.m3u8'), 'utf8');
    await writeFile(
      join(copy, 'fmp4', 'two-inits.m3u8'),
      fmp4.replace(
        '#EXTINF:1.000000,\nsegment2',
        '#EXT-X-MAP:URI="other-init.mp4"\n#EXTINF:1.000000,\nsegment2',
      ),
    );
    // An init segment under a key: encrypted, it would be no mp4's as fetched (#123).
    await writeFile(
      join(copy, 'fmp4', 'locked-init.m3u8'),
      fmp4.replace('#EXT-X-MAP', '#EXT-X-KEY:METHOD=AES-128,URI="key.bin"\n#EXT-X-MAP'),
    );
    server = await startFolderServer({ root: copy });
    const failureOf = (path: string) =>
      task(`${server!.url}/${path}`)
        .run(new AbortController().signal)
        .then(
          () => undefined,
          (error: unknown) => (error instanceof PageError ? error.failure : error),
        );

    expect(await failureOf('ts/jump.m3u8')).toBe(PageFailure.FormatUnsupported);
    expect(await failureOf('fmp4/two-inits.m3u8')).toBe(PageFailure.FormatUnsupported);
    expect(await failureOf('fmp4/locked-init.m3u8')).toBe(PageFailure.FormatUnsupported);
    expect(server.asked.filter((path) => !path.endsWith('.m3u8'))).toEqual([]);
  });

  it('says a stream that does not end is live, and a protected or unreadable one why not', async () => {
    const copy = join(folder.path, 'site');
    await cp(join(FIXTURES, 'ts'), copy, { recursive: true });
    const playlist = await readFile(join(copy, 'index.m3u8'), 'utf8');
    await writeFile(join(copy, 'live.m3u8'), playlist.replace('#EXT-X-ENDLIST', ''));
    await writeFile(
      join(copy, 'drm.m3u8'),
      playlist.replace('#EXTINF', '#EXT-X-KEY:METHOD=SAMPLE-AES,URI="skd://k"\n#EXTINF'),
    );
    await writeFile(join(copy, 'page.m3u8'), '<!doctype html><title>no</title>');
    server = await startFolderServer({ root: copy });
    const failureOf = (path: string) =>
      task(`${server!.url}/${path}`)
        .run(new AbortController().signal)
        .then(
          () => undefined,
          (error: unknown) => (error instanceof PageError ? error.failure : error),
        );

    expect(await failureOf('live.m3u8')).toBe(PageFailure.Live);
    expect(await failureOf('drm.m3u8')).toBe(PageFailure.Drm);
    expect(await failureOf('page.m3u8')).toBe(PageFailure.Unreadable);
  });
});
