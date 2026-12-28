import { type FileHandle, open } from 'node:fs/promises';
import {
  PageFailure,
  WebmError,
  type WebmFrame,
  WebmReader,
  WebmRefusal,
  WebmWriter,
} from '@scia/core';
import { onDisk, readAt, writeAll } from './join-files.ts';
import { PageError } from './media-choice.ts';

const READ_BYTES = 1024 * 1024;

// The frames of one file, read as they are taken.
class Frames {
  readonly reader: WebmReader;
  readonly #file: FileHandle;
  #position = 0;
  #frames: WebmFrame[] = [];
  #at = 0;

  constructor(file: FileHandle, reader: WebmReader) {
    this.#file = file;
    this.reader = reader;
  }

  // The next one, left in its place; undefined once the file is read.
  async next(): Promise<WebmFrame | undefined> {
    while (this.#at >= this.#frames.length) {
      const bytes = await onDisk(() => readAt(this.#file, this.#position, READ_BYTES));
      if (bytes.length === 0) {
        this.reader.end();
        return undefined;
      }
      this.#position += bytes.length;
      this.#frames = this.reader.push(bytes);
      this.#at = 0;
    }
    return this.#frames[this.#at];
  }

  taken(): void {
    this.#at += 1;
  }
}

async function join(
  picture: Frames,
  sound: Frames,
  out: FileHandle,
  signal: AbortSignal,
): Promise<void> {
  let position = 0;
  const write = async (bytes: Uint8Array) => {
    signal.throwIfAborted();
    await onDisk(() => writeAll(out, bytes, position));
    position += bytes.length;
  };
  let shown = await picture.next();
  let heard = await sound.next();
  const writer = new WebmWriter(picture.reader, sound.reader);
  await write(writer.head);
  for (;;) {
    signal.throwIfAborted();
    // At the same time the picture comes first: a cluster starts at a picture a player starts from.
    const isPicture = shown !== undefined && (heard === undefined || shown.atMs <= heard.atMs);
    const frame = isPicture ? shown : heard;
    if (frame === undefined) break;
    const cluster = writer.add(frame);
    if (cluster !== undefined) await write(cluster);
    if (isPicture) {
      picture.taken();
      shown = await picture.next();
    } else {
      sound.taken();
      heard = await sound.next();
    }
  }
  const { bytes, patches } = writer.end();
  await write(bytes);
  for (const patch of patches) await onDisk(() => writeAll(out, patch.bytes, patch.at));
  await onDisk(() => out.datasync());
}

// The picture and the sound made into one webm at `outPath` (docs/adr/0040), synced to the disk:
// written anew, whatever was there. Rejects with a PageError for files Scia does not join, a
// DiskError for the disk, or the reason of `signal`.
export async function joinIntoWebm(
  picturePath: string,
  soundPath: string,
  outPath: string,
  signal: AbortSignal,
): Promise<void> {
  const files: FileHandle[] = [];
  const opened = async (path: string, flags: string) => {
    const file = await onDisk(() => open(path, flags));
    files.push(file);
    return file;
  };
  try {
    const picture = new Frames(await opened(picturePath, 'r'), new WebmReader('picture'));
    const sound = new Frames(await opened(soundPath, 'r'), new WebmReader('sound'));
    await join(picture, sound, await opened(outPath, 'w'), signal);
  } catch (error) {
    if (!(error instanceof WebmError)) throw error;
    const failure =
      error.refusal === WebmRefusal.Unsupported
        ? PageFailure.FormatUnsupported
        : PageFailure.Unreadable;
    throw new PageError(failure, error.message, { cause: error });
  } finally {
    await Promise.all(files.map((file) => file.close()));
  }
}
