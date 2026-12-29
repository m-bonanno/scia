import { createReadStream } from 'node:fs';
import { resolve } from 'node:path';
import { buffer } from 'node:stream/consumers';
import { fileURLToPath } from 'node:url';
import { isFile } from './download-location.ts';

const EXTENSION = '.torrent';
const MAGNET = /^magnet:/i;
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

// Something a person opened with Scia: a .torrent file, or a magnet clicked in the browser.
export type Opened = { readonly path: string } | { readonly magnet: string };

// What Scia was started with for it to open (docs/adr/0033, docs/adr/0041): the system starts it
// with the .torrent files a person opened with it, each a path or, on Linux, an address, or with a
// magnet, which the engine judges. `folder` is where it was started from. A web page writes a magnet,
// and a quote in it makes several arguments of one: after a magnet nothing is a path.
export function openedIn(args: readonly string[], folder: string): Opened[] {
  const firstMagnet = args.findIndex((argument) => MAGNET.test(argument));
  return args.flatMap((argument, index): Opened[] => {
    if (MAGNET.test(argument)) return [{ magnet: argument }];
    if (firstMagnet !== -1 && index > firstMagnet) return [];
    const path = pathOf(argument, folder);
    return path?.toLowerCase().endsWith(EXTENSION) === true ? [{ path }] : [];
  });
}

// After it, on a command line, nothing is an option.
const END_OF_OPTIONS = '--';

// The options of a command line that may hold a magnet, which a web page writes: none after it.
export function optionsIn(argv: readonly string[]): string[] {
  const end = argv.findIndex((argument) => argument === END_OF_OPTIONS || MAGNET.test(argument));
  return argv.slice(0, end === -1 ? undefined : end);
}

// What a start that follows this one is given: its own options and what is still to be opened, not
// what this one was started with, which was opened once: past the end of the options, the paths before
// the magnets.
export function argumentsAfter(
  args: readonly string[],
  folder: string,
  waiting: readonly Opened[],
): string[] {
  const own = optionsIn(args).filter((argument) => openedIn([argument], folder).length === 0);
  if (waiting.length === 0) return own;
  return [
    ...own,
    END_OF_OPTIONS,
    ...waiting.flatMap((opened) => ('path' in opened ? [opened.path] : [])),
    ...waiting.flatMap((opened) => ('magnet' in opened ? [opened.magnet] : [])),
  ];
}

// The end of a quit during which something may have been opened: with it, the update waiting for that
// quit is not installed, as its installer would end the Scia that starts with it. Answers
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
  try {
    // Asked first: a pipe named so would never end.
    if (!(await isFile(path))) return new Uint8Array();
    return await buffer(createReadStream(path, { end: most }));
  } catch {
    return new Uint8Array();
  }
}
