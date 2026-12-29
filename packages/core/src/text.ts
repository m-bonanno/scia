// A text without the run of `characters` it ends with, read once from its end. `/[…]+$/` is tried
// again from each character of a run that something else follows, and a text a site hands over
// can make that take seconds (#383).
export function withoutTrailing(text: string, characters: string): string {
  let end = text.length;
  while (end > 0 && characters.includes(text.charAt(end - 1))) end -= 1;
  return text.slice(0, end);
}

// How many bytes a text takes in UTF-8, as a disk of Linux's counts a name.
export function utf8Length(text: string): number {
  let bytes = 0;
  for (const character of text) {
    const code = character.codePointAt(0) ?? 0;
    bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
  }
  return bytes;
}

export interface TextRoom {
  // In UTF-16 units, as Windows and JavaScript count.
  readonly length: number;
  readonly bytes: number;
}

const characters = new Intl.Segmenter('en', { granularity: 'grapheme' });

function* drawnCharactersOf(text: string): Generator<string> {
  for (const { segment } of characters.segment(text)) yield segment;
}

function startOf(parts: Iterable<string>, room: TextRoom): string {
  let start = '';
  let bytes = 0;
  for (const part of parts) {
    bytes += utf8Length(part);
    if (start.length + part.length > room.length || bytes > room.bytes) break;
    start += part;
  }
  return start;
}

// The start of a text that fits, never ending inside a character as it is drawn: an emoji can be
// several joined. One that alone does not fit is cut between those it is made of.
export function cutToFit(text: string, room: TextRoom): string {
  return startOf(drawnCharactersOf(text), room) || startOf(text, room);
}
