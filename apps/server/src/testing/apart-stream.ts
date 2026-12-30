import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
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

const rangeSaid = ({ start, end }: Range) => `${String(end - start)}@${String(start)}`;

function playlistOf(file: string, bytes: Buffer): string {
  const { init, pieces } = rangesOf(bytes);
  return [
    '#EXTM3U',
    '#EXT-X-TARGETDURATION:1',
    `#EXT-X-MAP:URI="${file}",BYTERANGE="${rangeSaid(init)}"`,
    ...pieces.flatMap((piece) => ['#EXTINF:1,', `#EXT-X-BYTERANGE:${rangeSaid(piece)}`, file]),
    '#EXT-X-ENDLIST',
  ].join('\n');
}

// A site that plays a picture and its sound from a playlist each, `picture.m3u8` and `sound.m3u8`,
// as SVT Play does: the fragmented files of the pairs' specs, their pieces named by where they
// stand. Answers how many pieces each has.
export async function writeApartStream(
  root: string,
): Promise<{ readonly picture: number; readonly sound: number }> {
  await mkdir(root, { recursive: true });
  const counts = { picture: 0, sound: 0 };
  for (const [name, file] of [
    ['picture', 'picture-fragmented.mp4'],
    ['sound', 'sound-fragmented.m4a'],
  ] as const) {
    const bytes = await readFile(join(FIXTURES, file));
    await copyFile(join(FIXTURES, file), join(root, file));
    await writeFile(join(root, `${name}.m3u8`), playlistOf(file, bytes));
    counts[name] = rangesOf(bytes).pieces.length;
  }
  return counts;
}
