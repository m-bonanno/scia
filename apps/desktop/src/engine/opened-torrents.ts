import { createReadStream } from 'node:fs';
import { resolve } from 'node:path';
import { buffer } from 'node:stream/consumers';
import { fileURLToPath } from 'node:url';
import { isFile } from './download-location.ts';

const EXTENSION = '.torrent';
// Two letters at least: one is a Windows drive.
const ADDRESS = /^[a-z][a-z\d+.-]+:/i;

function pathOf(argument: string, folder: string): string | undefined {
  if (argument.startsWith('-')) return undefined;
  if (!ADDRESS.test(argument)) return resolve(folder, argument);
  try {
    // Throws for the address of anything but a file of the disk.
    return fileURLToPath(argument);
  } catch {
    return undefined;
  }
}

// The .torrent files among what Scia was started with (#598, docs/adr/0033): the system starts it
// with the files a person opened with it, each a path or, on Linux, an address. `folder` is where
// it was started from.
export function torrentsIn(args: readonly string[], folder: string): string[] {
  return args.flatMap((argument) => {
    const path = pathOf(argument, folder);
    return path?.toLowerCase().endsWith(EXTENSION) === true ? [path] : [];
  });
}

// What a start that follows this one is given: a file was opened once.
export function withoutTorrents(args: readonly string[], folder: string): string[] {
  return args.filter((argument) => torrentsIn([argument], folder).length === 0);
}

// The end of a quit during which files may have been opened: with one, the update waiting for that
// quit is not installed, as its installer would end the Scia that starts with the file. Answers
// whether Scia is owed a start.
export async function finishWithOpened(
  install: boolean,
  isOneOpened: () => boolean,
  finish: (install: boolean) => Promise<boolean>,
): Promise<boolean> {
  const owed = await finish(install && !isOneOpened());
  return owed || isOneOpened();
}

// The bytes of an opened file for the page, which hands them on as it does those of a dropped one:
// of a file larger than `most` one byte more than that, by which the page refuses it, and none of
// one that cannot be read.
export async function readOpened(path: string, most: number): Promise<Uint8Array> {
  // Asked first: a pipe named so would never end.
  if (!(await isFile(path))) return new Uint8Array();
  try {
    return await buffer(createReadStream(path, { end: most }));
  } catch {
    return new Uint8Array();
  }
}
