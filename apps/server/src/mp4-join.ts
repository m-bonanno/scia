import { type FileHandle, open, stat } from 'node:fs/promises';
import {
  BOXES_READ,
  boxHeaderOf,
  joinPlan,
  Mp4Error,
  Mp4Refusal,
  type Mp4Source,
  PageFailure,
  type TopBox,
} from '@scia/core';
import { onDisk, readAt, writeAll } from './join-files.ts';
import { PageError } from './media-choice.ts';

// What is held in memory of a file, a site's file being as hostile as any.
export interface JoinLimits {
  // A movie or a fragment's header is read whole: tens of kilobytes, a few megabytes for hours
  // of a movie that is not fragmented.
  readonly mostReadBytes: number;
  // And all of them together: hours of fragments weigh tens of megabytes.
  readonly mostReadInAll: number;
}

const LIMITS: JoinLimits = { mostReadBytes: 64 * 1024 * 1024, mostReadInAll: 256 * 1024 * 1024 };
// What a file of the two may hold in boxes: hours of fragments of a second or two.
const MOST_BOXES = 1_000_000;
// What is copied at a time.
const COPY_BYTES = 1024 * 1024;

// An mp4 to join, wherever its bytes are.
export interface JoinSource {
  readonly size: number;
  readonly isOfPieces?: boolean;
  readAt(position: number, length: number): Promise<Uint8Array>;
  close(): Promise<void>;
}

async function fileSource(path: string): Promise<JoinSource> {
  const file = await onDisk(() => open(path, 'r'));
  return {
    size: (await onDisk(() => file.stat())).size,
    readAt: (position, length) => readAt(file, position, length),
    close: () => file.close(),
  };
}

// The mp4 that a stream's init segment and its pieces, each a file, are one after the other. One
// piece is open at a time: hours of a stream have thousands.
export async function piecesSource(
  init: Uint8Array,
  paths: readonly string[],
): Promise<JoinSource> {
  const parts: { readonly path: string; readonly start: number; readonly end: number }[] = [];
  let size = init.byteLength;
  for (const path of paths) {
    const start = size;
    size += (await onDisk(() => stat(path))).size;
    parts.push({ path, start, end: size });
  }
  let opened: { readonly path: string; readonly file: FileHandle } | undefined;
  let last = 0;
  const partAt = (position: number) => {
    // Read forward, but for the boxes read again as they are copied.
    if (position < (parts[last]?.start ?? 0)) last = 0;
    while (position >= (parts[last]?.end ?? Infinity)) last += 1;
    return parts[last];
  };
  const fileOf = async (path: string) => {
    if (opened?.path === path) return opened.file;
    await opened?.file.close();
    opened = undefined;
    const file = await open(path, 'r');
    opened = { path, file };
    return file;
  };
  return {
    size,
    isOfPieces: true,
    async readAt(position, length) {
      const bytes = new Uint8Array(length);
      let read = 0;
      while (read < length && position + read < size) {
        const at = position + read;
        const part = partAt(at);
        const wanted = length - read;
        const given =
          at < init.byteLength || part === undefined
            ? init.subarray(at, at + wanted)
            : await readAt(
                await fileOf(part.path),
                at - part.start,
                Math.min(wanted, part.end - at),
              );
        // A piece shorter than it was: the caller says the file is cut short.
        if (given.byteLength === 0) break;
        bytes.set(given, read);
        read += given.byteLength;
      }
      return bytes.subarray(0, read);
    },
    async close() {
      await opened?.file.close();
      opened = undefined;
    },
  };
}

// The boxes of a file, read by their headers, with the contents of those the plan reads.
async function sourceOf(file: JoinSource, limits: JoinLimits): Promise<Mp4Source> {
  const { size } = file;
  const boxes: TopBox[] = [];
  const contents = new Map<number, Uint8Array>();
  let start = 0;
  let read = 0;
  while (start < size) {
    if (boxes.length >= MOST_BOXES) throw new Mp4Error(Mp4Refusal.Unsupported, 'Too many boxes.');
    const header = boxHeaderOf(await file.readAt(start, 16), size - start);
    const box = { ...header, start };
    boxes.push(box);
    if (BOXES_READ.has(box.type)) {
      read += box.size;
      if (box.size > limits.mostReadBytes || read > limits.mostReadInAll) {
        throw new Mp4Error(Mp4Refusal.Unsupported, 'The boxes to read are too big.');
      }
      contents.set(start, await file.readAt(start, box.size));
    }
    start += box.size;
  }
  return { boxes, contents, isOfPieces: file.isOfPieces === true };
}

export function pageErrorOf(error: Mp4Error): PageError {
  return error.refusal === Mp4Refusal.Unsupported
    ? new PageError(PageFailure.FormatUnsupported, error.message, { cause: error })
    : new PageError(PageFailure.Unreadable, error.message, { cause: error });
}

// The picture and the sound made into one mp4 at `outPath` (docs/adr/0021), synced to the disk:
// written anew, whatever was there. Rejects with a PageError for files Scia does not join, a
// DiskError for the disk, or the reason of `signal`.
export async function joinIntoMp4(
  picturePath: string,
  soundPath: string,
  outPath: string,
  signal: AbortSignal,
  limits: JoinLimits = LIMITS,
): Promise<void> {
  const picture = await fileSource(picturePath);
  const sound = await fileSource(soundPath).catch(async (error: unknown) => {
    await picture.close();
    throw error;
  });
  await joinSources(picture, sound, outPath, signal, limits);
}

// The same of two mp4s wherever their bytes are, closed at the end whatever became of it.
export async function joinSources(
  picture: JoinSource,
  sound: JoinSource,
  outPath: string,
  signal: AbortSignal,
  limits: JoinLimits = LIMITS,
): Promise<void> {
  try {
    try {
      let plan;
      try {
        plan = joinPlan(
          await onDisk(() => sourceOf(picture, limits)),
          await onDisk(() => sourceOf(sound, limits)),
        );
      } catch (error) {
        if (error instanceof Mp4Error) throw pageErrorOf(error);
        throw error;
      }
      const out = await onDisk(() => open(outPath, 'w'));
      try {
        let position = 0;
        for (const written of plan) {
          signal.throwIfAborted();
          if (written.kind === 'bytes') {
            await onDisk(() => writeAll(out, written.bytes, position));
            position += written.bytes.byteLength;
            continue;
          }
          const from = written.from === 'picture' ? picture : sound;
          for (let at = written.start; at < written.end; at += COPY_BYTES) {
            signal.throwIfAborted();
            const length = Math.min(COPY_BYTES, written.end - at);
            const bytes = await onDisk(() => from.readAt(at, length));
            if (bytes.byteLength !== length) {
              throw new PageError(PageFailure.Unreadable, 'A file of the two is cut short.');
            }
            await onDisk(() => writeAll(out, bytes, position));
            position += length;
          }
        }
        await onDisk(() => out.datasync());
      } finally {
        await out.close();
      }
    } finally {
      await sound.close();
    }
  } finally {
    await picture.close();
  }
}
