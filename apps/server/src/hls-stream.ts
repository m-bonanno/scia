import { createDecipheriv } from 'node:crypto';
import { mkdir, open, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  DownloadFailure,
  HlsError,
  HlsRefusal,
  type HlsSegment,
  ivOfSegment,
  movieLasting,
  PageFailure,
  parsePlaylist,
  whenFree,
} from '@scia/core';
import type { VisitorCookie } from './cookies.ts';
import { PageError, type StreamQueries } from './media-choice.ts';
import {
  DiskError,
  RemoteError,
  type RemoteSource,
  type RequestHeaders,
  retryWaitMs,
} from './remote-source.ts';
import type { Allowance } from './throttle.ts';

const MOST_ATTEMPTS = 5;
const MOST_PLAYLIST_BYTES = 8 * 1024 * 1024;
// A piece is held whole while it is opened and written: a few seconds of video, never this.
const MOST_PIECE_BYTES = 256 * 1024 * 1024;

// Where a playlist is, and what it and its pieces are asked with.
export interface Playlist {
  readonly playlistUrl: string;
  readonly headers: RequestHeaders;
  readonly cookies?: readonly VisitorCookie[] | undefined;
  readonly streamQueries?: StreamQueries | null;
}

export interface HlsStreamOptions extends Playlist {
  readonly source: RemoteSource;
  // How long the page says the video lasts, when it does.
  readonly videoSeconds?: number | null;
  readonly onBytes: (count: number) => void;
  // As a connection of a file books against the one speed limit, every read of a piece does.
  readonly allowance?: (expectedBytes: number | null) => Allowance;
  readonly retryDelayMs?: (attempt: number) => number;
  // Where its pieces are kept, and what they are of, written beside them: pieces kept of another
  // stream are thrown away, not put into this one's mp4.
  readonly folder: string;
  readonly label: string;
}

export interface Piece {
  readonly index: number;
  readonly url: string;
  readonly startMs: number;
  readonly endMs: number;
  readonly segment: HlsSegment;
}

const pieceName = (index: number) => `${String(index)}.piece`;

function refusalOf(error: HlsError): PageError {
  return error.refusal === HlsRefusal.Protected
    ? new PageError(PageFailure.Drm, 'The stream is protected.')
    : new PageError(PageFailure.Unreadable, 'The stream is not a playlist.');
}

// The bytes an address holds itself: nobody is asked.
const heldIn = async (url: string): Promise<Buffer> =>
  Buffer.from(
    await fetch(url).then(
      (answer) => answer.arrayBuffer(),
      () => new ArrayBuffer(0),
    ),
  );

// A site that plays a video in some countries only gives the others a notice of a few seconds in its
// place (#876). A playlist that does not say how long its pieces last says nothing of it, and some of
// yt-dlp's readers give the length of a video in milliseconds, as servus.com's.
function isNotice(lasts: number, videoSeconds: number): boolean {
  const fromMilliseconds = videoSeconds / 1000;
  const isTheVideo = Math.abs(lasts - fromMilliseconds) <= fromMilliseconds / 10;
  return lasts > 0 && lasts < videoSeconds / 2 && !isTheVideo;
}

// One playlist of a stream, its pieces, and those kept of them in their folder.
export class HlsStream {
  readonly #options: HlsStreamOptions;
  #pieces: readonly Piece[] = [];
  readonly #done = new Map<number, number>();
  #inFlight = 0;
  readonly #keys = new Map<string, Promise<Buffer>>();

  constructor(options: HlsStreamOptions) {
    this.#options = options;
  }

  get pieces(): readonly Piece[] {
    return this.#pieces;
  }

  // What the playlist says its pieces last.
  get lengthMs(): number {
    return this.#pieces.at(-1)?.endMs ?? 0;
  }

  // Its pieces are fragments of an mp4, behind an init segment; else they are MPEG-TS.
  get isFragmented(): boolean {
    return (this.#pieces[0]?.segment.map ?? null) !== null;
  }

  has(piece: Piece): boolean {
    return this.#done.has(piece.index);
  }

  // The bytes of the pieces kept whole, and of those on their way.
  get wholeBytes(): number {
    let bytes = 0;
    for (const each of this.#done.values()) bytes += each;
    return bytes;
  }

  get bytesOnTheWay(): number {
    return this.#inFlight;
  }

  pathOf(piece: Piece): string {
    return join(this.#options.folder, pieceName(piece.index));
  }

  // The playlist read, and what its folder keeps of it.
  async prepare(signal: AbortSignal): Promise<void> {
    const { folder } = this.#options;
    const pieces = await this.#readPlaylist(signal);
    await this.#keepOnlyPiecesOf(folder, pieces);
    for (const name of await disk(() => readdir(folder))) {
      const index = /^(\d+)\.piece$/.exec(name)?.[1];
      if (index !== undefined) {
        const size = (await disk(() => stat(join(folder, name)))).size;
        this.#done.set(Number(index), size);
      }
    }
    this.#pieces = pieces;
  }

  // Every connection has ended: nothing is on its way.
  settle(): void {
    this.#inFlight = 0;
  }

  // Its init segment, saying how long the stream lasts, which it does not by itself.
  async init(signal: AbortSignal): Promise<Uint8Array> {
    const map = this.#pieces[0]?.segment.map ?? null;
    if (map === null)
      throw new PageError(PageFailure.Unreadable, 'The stream has no init segment.');
    const range =
      map.byteRange === null
        ? null
        : { start: map.byteRange.offset, end: map.byteRange.offset + map.byteRange.length };
    const init = await this.#fetch(this.#addressOf(map.uri), range, signal, null);
    return movieLasting(init, this.lengthMs);
  }

  async #keepOnlyPiecesOf(folder: string, pieces: readonly Piece[]): Promise<void> {
    const labelPath = join(folder, 'variant');
    const durations = pieces.map((piece) => String(piece.endMs - piece.startMs)).join(',');
    const wanted = `${this.#options.label}|${durations}`;
    const kept = await readFile(labelPath, 'utf8').catch(() => undefined);
    if (kept !== undefined && kept !== wanted) {
      await disk(() => rm(folder, { recursive: true, force: true }));
    }
    await disk(() => mkdir(folder, { recursive: true }));
    await disk(() => writeFile(labelPath, wanted));
  }

  async #readPlaylist(signal: AbortSignal): Promise<Piece[]> {
    const text = (
      await this.#fetch(this.#options.playlistUrl, null, signal, MOST_PLAYLIST_BYTES)
    ).toString('utf8');
    let playlist;
    try {
      playlist = parsePlaylist(text);
    } catch (error) {
      if (error instanceof HlsError) throw refusalOf(error);
      throw error;
    }
    // A video's own address is the playlist of one quality: yt-dlp chose it.
    if (playlist.kind === 'master' || playlist.segments.length === 0) {
      throw new PageError(PageFailure.Unreadable, 'The stream names no piece of one quality.');
    }
    if (!playlist.ends) throw new PageError(PageFailure.Live, 'The stream is live.');
    // A stream that jumps — stitched ads or intros — would be one broken mp4: refused for now
    // (the owner, on #98; #123).
    const [head] = playlist.segments;
    const sameMap = (map: HlsSegment['map']) =>
      JSON.stringify(map) === JSON.stringify(head?.map ?? null);
    // An init segment under a key is encrypted, and written as fetched it would be no mp4's (#123).
    const changes = (segment: HlsSegment) =>
      segment.discontinuity || !sameMap(segment.map) || segment.map?.keyed === true;
    if (playlist.segments.some(changes)) {
      throw new PageError(PageFailure.FormatUnsupported, 'The stream changes partway.');
    }
    const lasts = playlist.segments.reduce((total, { duration }) => total + duration, 0);
    if (isNotice(lasts, this.#options.videoSeconds ?? 0)) {
      throw new PageError(PageFailure.VideoUnavailable, 'The stream is not as long as the video.');
    }
    let at = 0;
    return playlist.segments.map((segment, index) => {
      const startMs = at;
      at += Math.round(segment.duration * 1000);
      return {
        index,
        url: this.#addressOf(segment.uri),
        startMs,
        endMs: at,
        segment,
      };
    });
  }

  // Where the playlist names `uri`, with what its site asks beside. A signature goes as it was
  // written, never encoded again: a host may compare its letters. A key held in its own address
  // takes none.
  #addressOf(uri: string, of: keyof StreamQueries = 'pieces'): string {
    const address = new URL(uri, this.#options.playlistUrl);
    const query = this.#options.streamQueries?.[of] ?? '';
    if (query === '' || address.protocol === 'data:') return address.href;
    const given = new URLSearchParams(query);
    const own = address.search
      .slice(1)
      .split('&')
      .filter(
        (part) =>
          part !== '' && ![...new URLSearchParams(part).keys()].some((name) => given.has(name)),
      );
    address.search = [...own, query].join('&');
    return address.href;
  }

  async fetchPiece(piece: Piece, signal: AbortSignal): Promise<void> {
    const { byteRange, key } = piece.segment;
    const range =
      byteRange === null
        ? null
        : { start: byteRange.offset, end: byteRange.offset + byteRange.length };
    let bytes = await this.#fetch(piece.url, range, signal, MOST_PIECE_BYTES, true);
    if (key !== null) {
      const secret = await this.#key(this.#addressOf(key.uri, 'key'), signal);
      const decipher = createDecipheriv(
        'aes-128-cbc',
        secret,
        ivOfSegment(key, piece.segment.sequence),
      );
      try {
        bytes = Buffer.concat([decipher.update(bytes), decipher.final()]);
      } catch (error) {
        throw new PageError(PageFailure.Unreadable, 'A piece did not open with its key.', {
          cause: error,
        });
      }
    }
    const path = this.pathOf(piece);
    // On the disk before it is renamed: a piece counted as kept after a power cut holds its bytes.
    await disk(async () => {
      const piecefile = await open(`${path}.part`, 'w');
      try {
        await piecefile.writeFile(bytes);
        await piecefile.datasync();
      } finally {
        await piecefile.close();
      }
      await whenFree(() => rename(`${path}.part`, path), sleep);
    });
    this.#done.set(piece.index, bytes.byteLength);
  }

  #key(url: string, signal: AbortSignal): Promise<Buffer> {
    let key = this.#keys.get(url);
    if (key === undefined) {
      const read = url.startsWith('data:') ? heldIn(url) : this.#fetch(url, null, signal, 1024);
      key = read.then((bytes) => {
        if (bytes.byteLength !== 16) {
          throw new PageError(PageFailure.Unreadable, 'The key of the stream is not a key.');
        }
        return bytes;
      });
      // A key that failed is asked again by the next piece that needs it.
      key.catch(() => this.#keys.delete(url));
      this.#keys.set(url, key);
    }
    return key;
  }

  // The whole answer at `url`, against the speed limit, asked again a few times when the host
  // failed in a way that heals.
  async #fetch(
    url: string,
    range: { readonly start: number; readonly end: number } | null,
    signal: AbortSignal,
    mostBytes: number | null,
    counted = false,
  ): Promise<Buffer> {
    const asked = range === null ? null : range.end - range.start;
    for (let attempt = 1; ; attempt += 1) {
      const allowance = this.#options.allowance?.(null);
      const chunks: Buffer[] = [];
      let size = 0;
      try {
        await allowance?.next().over(signal);
        for await (const chunk of await this.#options.source.open(
          url,
          this.#options.headers,
          range,
          signal,
          this.#options.cookies,
        )) {
          size += chunk.byteLength;
          if (mostBytes !== null && size > mostBytes) {
            throw new PageError(PageFailure.Unreadable, 'The stream said far too much.');
          }
          chunks.push(Buffer.from(chunk));
          if (counted) {
            this.#inFlight += chunk.byteLength;
            this.#options.onBytes(chunk.byteLength);
          }
          allowance?.took(chunk.byteLength);
          // A host that sends past the range: leaving the loop closes the connection.
          if (asked !== null && size > asked) break;
          await allowance?.next().over(signal);
        }
        if (range !== null && size < range.end - range.start) {
          // Less than the range is a whole piece only where the file ends before the range does.
          const file = await this.#options.source
            .probe(url, this.#options.headers, signal, this.#options.cookies)
            .catch(() => null);
          if (range.start + size !== file?.totalBytes) {
            throw new RemoteError(DownloadFailure.Incomplete, true, 'The piece came short.');
          }
        }
        if (counted) this.#inFlight -= size;
        return Buffer.concat(chunks).subarray(0, asked ?? size);
      } catch (error) {
        if (counted) this.#inFlight -= size;
        const failure = asRemote(error);
        const heals = failure instanceof RemoteError && failure.retryable;
        if (signal.aborted || !heals || attempt >= MOST_ATTEMPTS) {
          throw signal.aborted ? signal.reason : failure;
        }
        // A pause in the wait ends it, with the reason it was given: the download's, or the failure
        // of another piece that ended every connection.
        const ownMs = this.#options.retryDelayMs?.(attempt) ?? 1000 * attempt;
        await sleep(retryWaitMs(attempt, failure, ownMs), undefined, { signal }).catch(() => {
          throw signal.reason;
        });
      } finally {
        allowance?.settle();
      }
    }
  }
}

function asRemote(error: unknown): unknown {
  if (error instanceof RemoteError || error instanceof PageError || error instanceof DiskError) {
    return error;
  }
  // A connection cut while a piece's bytes arrive, as a file's segment has it (download-task.ts).
  return new RemoteError(DownloadFailure.Network, true, 'The stream could not be fetched.', {
    cause: error,
  });
}

export async function disk<T>(action: () => Promise<T>): Promise<T> {
  try {
    return await action();
  } catch (error) {
    throw new DiskError('The pieces of the stream could not be kept.', { cause: error });
  }
}
