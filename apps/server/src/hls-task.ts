import { open, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { Mp4Error, movieLasting, PageFailure, requireInitsJoined, type Segment } from '@scia/core';
import { disk, HlsStream, type HlsStreamOptions, type Piece, type Playlist } from './hls-stream.ts';
import { PageError } from './media-choice.ts';
import { joinSources, pageErrorOf, piecesSource } from './mp4-join.ts';
import { createTransmuxer } from './transmuxer.ts';

export interface HlsTaskOptions
  extends Playlist, Omit<HlsStreamOptions, keyof Playlist | 'folder' | 'label'> {
  // The sound, when its site gives it in a playlist of its own.
  readonly sound?: (Playlist & { readonly formatId?: string | null }) | null;
  // Where the mp4 is made; its pieces wait beside it, in a folder of their own, until then.
  readonly partPath: string;
  // What the pieces are of: the quality chosen.
  readonly variant?: string;
  readonly connections: number;
}

// The pieces of the stream on a line of time: each lasts what the playlist says.
export interface Timeline {
  readonly totalMs: number;
  readonly segments: Segment[];
}

export const piecesOf = (partPath: string) => `${partPath}.pieces`;

// A playlist with its init segment, which the join reads before its pieces.
interface JoinPart {
  readonly stream: HlsStream;
  readonly init: Uint8Array;
}

const sourceOf = ({ stream, init }: JoinPart) =>
  piecesSource(
    init,
    stream.pieces.map((piece) => stream.pathOf(piece)),
  );

// One video offered as an HLS stream (docs/adr/0010): its playlist read, its pieces fetched over
// several connections into a folder beside the part file — what is there is not asked for again
// after a pause or a restart — opened when AES-128 with a key the playlist names, then made into
// one mp4 in the part file: fragmented mp4 pieces put as they are behind their init segment, MPEG-TS
// pieces transmuxed, nothing re-encoded. The header says how long the stream lasts: neither does.
// A picture and a sound in a playlist each are fetched together, in the order of time, and joined
// from their pieces (#877).
export class HlsTask {
  readonly #options: HlsTaskOptions;
  readonly #picture: HlsStream;
  readonly #sound: HlsStream | undefined;
  #isPrepared = false;
  #isMaking = false;

  constructor(options: HlsTaskOptions) {
    this.#options = options;
    const { sound, partPath, variant = '' } = options;
    const folder = piecesOf(partPath);
    // Pieces of a stream that holds both are not pieces of a picture alone.
    this.#picture = new HlsStream({
      ...options,
      folder,
      label: sound ? `${variant}, no sound` : variant,
    });
    // In the picture's folder: what removes the one removes both.
    this.#sound = sound
      ? new HlsStream({
          ...options,
          ...sound,
          // Its own, or none: never the picture's.
          cookies: sound.cookies,
          folder: join(folder, 'sound'),
          // Read again, a page may offer another sound, in pieces that last as long.
          label: sound.formatId ?? '',
        })
      : undefined;
  }

  get #streams(): readonly HlsStream[] {
    return this.#sound === undefined ? [this.#picture] : [this.#picture, this.#sound];
  }

  // Every piece is here, and the file is being made of them.
  get isMaking(): boolean {
    return this.#isMaking;
  }

  // What is on the disk whole: a resume reads the piece on its way again from its first byte.
  covered(): { readonly downloadedBytes: number; readonly timeline: Timeline | null } {
    const { wholeBytes, timeline } = this.progress();
    return { downloadedBytes: wholeBytes, timeline };
  }

  // `wholeBytes` are those of the pieces kept whole: what the time left is reckoned from. The line of
  // time is the picture's, and a piece of it is here once the sound of its moments is too.
  progress(): {
    readonly downloadedBytes: number;
    readonly wholeBytes: number;
    readonly timeline: Timeline | null;
  } {
    let wholeBytes = 0;
    let onTheWay = 0;
    for (const stream of this.#streams) {
      wholeBytes += stream.wholeBytes;
      onTheWay += stream.bytesOnTheWay;
    }
    const downloadedBytes = wholeBytes + onTheWay;
    // Said only once every folder was read: before, every piece would read as nothing kept.
    if (!this.#isPrepared) return { downloadedBytes, wholeBytes, timeline: null };
    const isHeard = this.#soundKeptFrom();
    return {
      downloadedBytes,
      wholeBytes,
      timeline: {
        totalMs: this.#picture.lengthMs,
        segments: this.#picture.pieces.map((piece) => ({
          start: piece.startMs,
          end: piece.endMs,
          downloaded: this.#picture.has(piece) && isHeard(piece) ? piece.endMs - piece.startMs : 0,
        })),
      },
    };
  }

  // Of the picture's pieces, asked in their order, whether every piece of a sound apart that plays
  // with one is kept; the last waits for whatever sound comes after it.
  #soundKeptFrom(): (piece: Piece) => boolean {
    const sound = this.#sound;
    if (sound === undefined) return () => true;
    const last = this.#picture.pieces.length - 1;
    let from = 0;
    return ({ index, startMs, endMs }) => {
      while ((sound.pieces[from]?.endMs ?? Infinity) <= startMs) from += 1;
      for (let at = from; at < sound.pieces.length; at += 1) {
        const piece = sound.pieces[at];
        if (piece === undefined || (index !== last && piece.startMs >= endMs)) break;
        if (!sound.has(piece)) return false;
      }
      return true;
    };
  }

  // Rejects with `NotJoined` for a picture and a sound that hold what Scia does not join: asked
  // again, they would hold the same.
  async run(signal: AbortSignal): Promise<void> {
    try {
      await this.#make(signal);
    } catch (error) {
      const isRefused =
        this.#sound !== undefined &&
        error instanceof PageError &&
        (error.failure === PageFailure.FormatUnsupported ||
          (this.#isMaking && error.failure === PageFailure.Unreadable));
      if (!isRefused) throw error;
      throw new PageError(PageFailure.NotJoined, error.message, { cause: error });
    }
  }

  async #make(signal: AbortSignal): Promise<void> {
    for (const stream of this.#streams) await stream.prepare(signal);
    if (this.#sound !== undefined && !this.#streams.every((stream) => stream.isFragmented)) {
      throw new PageError(PageFailure.FormatUnsupported, 'The pieces are no fragments of an mp4.');
    }
    const inits = this.#sound === undefined ? null : await this.#initsOf(this.#sound, signal);
    this.#isPrepared = true;
    await this.#fetchPieces(signal);
    this.#isMaking = true;
    await this.#assemble(inits, signal);
    const folder = piecesOf(this.#options.partPath);
    await disk(() => rm(folder, { recursive: true, force: true }));
  }

  // Read before a piece is asked for: what Scia does not join is known from them.
  async #initsOf(
    sound: HlsStream,
    signal: AbortSignal,
  ): Promise<{ readonly picture: JoinPart; readonly sound: JoinPart }> {
    const picture = { stream: this.#picture, init: await this.#picture.init(signal) };
    const heard = { stream: sound, init: await sound.init(signal) };
    try {
      requireInitsJoined(picture.init, heard.init);
    } catch (error) {
      throw error instanceof Mp4Error ? pageErrorOf(error) : error;
    }
    return { picture, sound: heard };
  }

  // The pieces are written as files: what is there is on disk.
  sync(): Promise<void> {
    return Promise.resolve();
  }

  async #fetchPieces(signal: AbortSignal): Promise<void> {
    const waiting = this.#streams
      .flatMap((stream) => stream.pieces.map((piece) => ({ stream, piece })))
      .filter(({ stream, piece }) => !stream.has(piece))
      .toSorted((a, b) => a.piece.startMs - b.piece.startMs);
    // A piece that fails for good ends every connection, and the task waits for them all: nothing
    // is fetched or written for a download that has failed, and the limit is not booked for it.
    const failure = new AbortController();
    const both = AbortSignal.any([signal, failure.signal]);
    const workers = Array.from(
      { length: Math.max(1, Math.min(this.#options.connections, waiting.length)) },
      async () => {
        for (let next = waiting.shift(); next !== undefined; next = waiting.shift()) {
          await next.stream.fetchPiece(next.piece, both);
        }
      },
    );
    const ended = await Promise.allSettled(
      workers.map((worker) =>
        worker.catch((error: unknown) => {
          failure.abort(error);
          throw error;
        }),
      ),
    );
    for (const stream of this.#streams) stream.settle();
    signal.throwIfAborted();
    // Every connection ended by a failure rejects with that failure (its wait's reason): the first
    // rejection is the piece that failed.
    const first = ended.find((outcome) => outcome.status === 'rejected');
    if (first !== undefined) throw first.reason;
  }

  async #assemble(
    inits: { readonly picture: JoinPart; readonly sound: JoinPart } | null,
    signal: AbortSignal,
  ): Promise<void> {
    signal.throwIfAborted();
    if (inits !== null) {
      // Joined as a pair of files is (docs/adr/0021), read from their pieces: no file is made of
      // either first, which would take their room once more.
      const [picture, sound] = [await sourceOf(inits.picture), await sourceOf(inits.sound)];
      await joinSources(picture, sound, this.#options.partPath, signal);
      return;
    }
    const output = await disk(() => open(this.#options.partPath, 'w'));
    try {
      if (this.#picture.isFragmented) {
        const init = await this.#picture.init(signal);
        await disk(() => output.write(init));
        for (const piece of this.#picture.pieces) {
          const bytes = await this.#read(piece);
          await disk(() => output.write(bytes));
        }
      } else {
        await this.#transmux(output, signal);
      }
      // On the disk before the manager marks it, renames it and says it is complete.
      await disk(() => output.datasync());
    } finally {
      await output.close();
    }
  }

  #read(piece: Piece): Promise<Buffer> {
    return disk(() => readFile(this.#picture.pathOf(piece)));
  }

  // MPEG-TS into fragmented mp4, one piece at a time: what mux.js gives back for a piece is
  // written before the next is read.
  async #transmux(output: Awaited<ReturnType<typeof open>>, signal: AbortSignal): Promise<void> {
    const transmuxer = createTransmuxer();
    // Its init segment once, before the first fragment: mux.js gives it with every one.
    const written = { init: false };
    let made: Buffer[] = [];
    transmuxer.on('data', (segment) => {
      if (!written.init) {
        made.push(Buffer.from(movieLasting(segment.initSegment, this.#picture.lengthMs)));
        written.init = true;
      }
      made.push(Buffer.from(segment.data));
    });
    for (const piece of this.#picture.pieces) {
      signal.throwIfAborted();
      transmuxer.push(await this.#read(piece));
      transmuxer.flush();
      const bytes = Buffer.concat(made);
      made = [];
      await disk(() => output.write(bytes));
    }
    if (!written.init) {
      throw new PageError(PageFailure.Unreadable, 'The pieces of the stream hold no video.');
    }
  }
}
