import type { FileHandle } from 'node:fs/promises';
import { Mp4Error, WebmError } from '@scia/core';
import { PageError } from './media-choice.ts';
import { DiskError } from './remote-source.ts';

// What the joins of a picture and its sound do with their files.
export async function onDisk<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    // What the files say is not the disk's fault: the plan reads it as a refusal of its own.
    if (error instanceof PageError || error instanceof Mp4Error || error instanceof WebmError)
      throw error;
    throw new DiskError('The joined file could not be made.', { cause: error });
  }
}

export async function readAt(
  file: FileHandle,
  position: number,
  length: number,
): Promise<Uint8Array> {
  const bytes = new Uint8Array(length);
  let offset = 0;
  while (offset < length) {
    const { bytesRead } = await file.read(bytes, offset, length - offset, position + offset);
    if (bytesRead === 0) break;
    offset += bytesRead;
  }
  return bytes.subarray(0, offset);
}

export async function writeAll(
  file: FileHandle,
  bytes: Uint8Array,
  position: number,
): Promise<void> {
  let offset = 0;
  while (offset < bytes.byteLength) {
    const { bytesWritten } = await file.write(
      bytes,
      offset,
      bytes.byteLength - offset,
      position + offset,
    );
    offset += bytesWritten;
  }
}
