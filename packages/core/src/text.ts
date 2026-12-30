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

// The characters of a text as a person sees them, the same in every language.
export function* drawnCharactersOf(text: string): Generator<string> {
  for (const { segment } of characters.segment(text)) yield segment;
}

function thoseThatFit(parts: Iterable<string>, room: TextRoom): string[] {
  const kept: string[] = [];
  let length = 0;
  let bytes = 0;
  for (const part of parts) {
    length += part.length;
    bytes += utf8Length(part);
    if (length > room.length || bytes > room.bytes) break;
    kept.push(part);
  }
  return kept;
}

const CUT = '\u2026';

// A text that fits, cut before its end when it does not: "Holiday films\u2026 Day 2". Never cut inside a
// character as it is drawn: an emoji can be several joined.
export function cutBeforeItsEnd(text: string, room: TextRoom, endRoom: TextRoom): string {
  if (text.length <= room.length && utf8Length(text) <= room.bytes) return text;
  const drawn = [...drawnCharactersOf(text)];
  const end = thoseThatFit(drawn.toReversed(), endRoom).reverse().join('').trimStart();
  const start = thoseThatFit(drawn, {
    length: room.length - CUT.length - end.length,
    bytes: room.bytes - utf8Length(CUT) - utf8Length(end),
  });
  return `${start.join('').trimEnd()}${CUT}${end}`;
}
