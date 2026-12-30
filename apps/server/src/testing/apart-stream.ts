import { createCipheriv } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const FIXTURES = join(import.meta.dirname, 'pair');

interface Range {
  readonly start: number;
  readonly end: number;
}

// Where the start of a fragmented mp4 ends — its movie included — and where each fragment stands.
function rangesOf(bytes: Buffer): { readonly init: Range; readonly pieces: readonly Range[] } {
  let init = { start: 0, end: 0 };
  const pieces: Range[] = [];
  let start = 0;
  for (let at = 0; at + 8 <= bytes.length;) {
    const end = at + bytes.readUInt32BE(at);
    const type = bytes.toString('latin1', at + 4, at + 8);
    if (type === 'moov') init = { start: 0, end };
    if (type === 'moof') start = at;
    if (type === 'mdat') pieces.push({ start, end });
    at = end;
  }
  return { init, pieces };
}

const IV = Buffer.alloc(16, 7);

// The same file with each piece encrypted by itself, its init segment in the clear.
function encrypted(bytes: Buffer, key: Buffer): { bytes: Buffer; pieces: readonly Range[] } {
  const { init, pieces } = rangesOf(bytes);
  const parts = [bytes.subarray(0, init.end)];
  const ranges: Range[] = [];
  let start = init.end;
  for (const piece of pieces) {
    const cipher = createCipheriv('aes-128-cbc', key, IV);
    const locked = Buffer.concat([
      cipher.update(bytes.subarray(piece.start, piece.end)),
      cipher.final(),
    ]);
    parts.push(locked);
    ranges.push({ start, end: start + locked.length });
    start += locked.length;
  }
  return { bytes: Buffer.concat(parts), pieces: ranges };
}

const rangeSaid = ({ start, end }: Range) => `${String(end - start)}@${String(start)}`;

function playlistOf(
  file: string,
  init: Range,
  pieces: readonly Range[],
  isEncrypted: boolean,
): string {
  return [
    '#EXTM3U',
    '#EXT-X-TARGETDURATION:1',
    `#EXT-X-MAP:URI="${file}",BYTERANGE="${rangeSaid(init)}"`,
    ...(isEncrypted ? [`#EXT-X-KEY:METHOD=AES-128,URI="key.bin",IV=0x${IV.toString('hex')}`] : []),
    ...pieces.flatMap((piece) => ['#EXTINF:1,', `#EXT-X-BYTERANGE:${rangeSaid(piece)}`, file]),
    '#EXT-X-ENDLIST',
  ].join('\n');
}

// A site that plays a picture and its sound from a playlist each, `picture.m3u8` and `sound.m3u8`,
// as SVT Play does: the fragmented files of the pairs' specs, their pieces named by where they
// stand. Answers how many pieces each has. With `key`, its pieces are encrypted and it is served as
// `key.bin`; with `piecesAt`, the playlists name them, and their init segments, at that address.
export async function writeApartStream(
  root: string,
  { key, piecesAt = '' }: { readonly key?: Buffer; readonly piecesAt?: string } = {},
): Promise<{ readonly picture: number; readonly sound: number }> {
  await mkdir(root, { recursive: true });
  if (key !== undefined) await writeFile(join(root, 'key.bin'), key);
  const counts = { picture: 0, sound: 0 };
  for (const [name, file] of [
    ['picture', 'picture-fragmented.mp4'],
    ['sound', 'sound-fragmented.m4a'],
  ] as const) {
    const clear = await readFile(join(FIXTURES, file));
    const { init, pieces } = rangesOf(clear);
    const served = key === undefined ? { bytes: clear, pieces } : encrypted(clear, key);
    await writeFile(join(root, file), served.bytes);
    await writeFile(
      join(root, `${name}.m3u8`),
      playlistOf(`${piecesAt}${file}`, init, served.pieces, key !== undefined),
    );
    counts[name] = pieces.length;
  }
  return counts;
}
