import { createHash } from 'node:crypto';
import { titleOfVideo } from '@scia/core';

// What a .torrent file says of itself (#597): its name, when it has one, and its hash, the SHA-1
// of the bytes of its `info`, which a magnet of the same torrent carries.
export interface TorrentFile {
  readonly name: string | null;
  readonly hash: string;
}

// A folder of a torrent is a level, and no disk takes this many. What nests further is not read.
const DEEPEST = 256;
// No string of a file is longer than the file: more digits than these are of no length.
const MOST_DIGITS = 10;

// "i", "l", "d", "e" and ":", as bencode writes them.
const INTEGER = 0x69;
const LIST = 0x6c;
const DICTIONARY = 0x64;
const END = 0x65;
const COLON = 0x3a;

const INFO = Buffer.from('info');
const NAME = Buffer.from('name');

interface Span {
  readonly start: number;
  readonly end: number;
}

const isDigit = (byte: number | undefined) => byte !== undefined && byte >= 0x30 && byte <= 0x39;

function stringAt(bytes: Uint8Array, at: number): Span | null {
  let colon = at;
  while (colon - at < MOST_DIGITS && isDigit(bytes[colon])) colon += 1;
  if (colon === at || bytes[colon] !== COLON) return null;
  const start = colon + 1;
  const end = start + Number(String.fromCharCode(...bytes.subarray(at, colon)));
  return end <= bytes.length ? { start, end } : null;
}

// Where the value that begins at `at` ends, or null for what is not bencode (BEP 3). `entry` hears
// the entries of a dictionary, and of none inside it.
function endOf(
  bytes: Uint8Array,
  at: number,
  depth: number,
  entry?: (key: Span, value: Span) => void,
): number | null {
  const kind = bytes[at];
  if (kind === INTEGER) {
    const end = bytes.indexOf(END, at);
    return end === -1 ? null : end + 1;
  }
  if (kind !== LIST && kind !== DICTIONARY) return stringAt(bytes, at)?.end ?? null;
  if (depth > DEEPEST) return null;
  let next = at + 1;
  while (bytes[next] !== END) {
    const key = kind === DICTIONARY ? stringAt(bytes, next) : { start: next, end: next };
    if (key === null) return null;
    const end = endOf(bytes, key.end, depth + 1);
    if (end === null) return null;
    entry?.(key, { start: key.end, end });
    next = end;
  }
  return next + 1;
}

export function readTorrent(bytes: Uint8Array): TorrentFile | null {
  // By its bytes: a file can hold a million keys.
  const isKey = ({ start, end }: Span, key: Buffer) =>
    end - start === key.length && key.equals(bytes.subarray(start, end));
  if (bytes[0] !== DICTIONARY) return null;
  let info: Span | undefined;
  const whole = endOf(bytes, 0, 0, (key, value) => {
    if (isKey(key, INFO)) info = value;
  });
  if (whole === null || info === undefined || bytes[info.start] !== DICTIONARY) return null;
  let name: string | null = null;
  endOf(bytes, info.start, 0, (key, value) => {
    if (!isKey(key, NAME)) return;
    const said = stringAt(bytes, value.start);
    if (said === null) return;
    // Written by a stranger, as the title of a page's video is, and as long as they please.
    name = titleOfVideo(new TextDecoder().decode(bytes.subarray(said.start, said.end))) ?? null;
  });
  const { start, end } = info;
  return { name, hash: createHash('sha1').update(bytes.subarray(start, end)).digest('hex') };
}
