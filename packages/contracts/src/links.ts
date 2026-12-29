import { FileKind, fileKindOfName } from '@scia/core';
import { z } from 'zod';

// An address the engine takes: http or https, nothing else.
export const httpUrl = z.url({ protocol: /^https?$/ });

// The marks that end a sentence in Japanese, Chinese and Arabic end a link too, with no space after
// them; an address copied from a browser has them encoded.
const LINK = /https?:\/\/[^\s<>"'`\u3001\u3002\uff0c\u300d\u300f\u3011\u060c\u061b\u061f]+/gi;
// Punctuation that ends a sentence around a link, not the link.
const TRAILING = '.,;:!?)]}';
const OPENED_BY: Readonly<Record<string, string>> = { ')': '(', ']': '[', '}': '{' };

// A bracket opened inside the link closes there: ".../Mercury_(planet)". Read once, from its end.
function withoutSentence(link: string): string {
  const count = new Map<string, number>();
  for (const mark of link) if ('()[]{}'.includes(mark)) count.set(mark, (count.get(mark) ?? 0) + 1);
  let end = link.length;
  while (end > 0) {
    const mark = link.charAt(end - 1);
    if (!TRAILING.includes(mark)) break;
    const opening = OPENED_BY[mark];
    if (opening !== undefined) {
      const closed = count.get(mark) ?? 0;
      if (closed <= (count.get(opening) ?? 0)) break;
      count.set(mark, closed - 1);
    }
    end -= 1;
  }
  return link.slice(0, end);
}

// Every http(s) address in a text — pasted in the page, or copied and read by main — once each,
// in the order they appear, each one the engine takes.
export function extractLinks(text: string): string[] {
  const links = new Set<string>();
  // A magnet's trackers are its own, never links of their own.
  for (const match of text.replace(MAGNET_IN_TEXT, ' ').matchAll(LINK)) {
    const link = withoutSentence(match[0]);
    if (httpUrl.safeParse(link).success) links.add(link);
  }
  return [...links];
}

// Whether the one link of a text may go on after its first space: its last step names no file, and
// what follows it does. It may as well be a link and a title beside it, so this is only told.
export function isCutAtSpace(text: string): boolean {
  const [, link, rest] = /^(https?:\/\/[^\s/]+\/\S*[^\s/]) ([^\r\n]+)$/i.exec(text.trim()) ?? [];
  if (link === undefined || rest === undefined || rest.includes('://')) return false;
  return fileKindOfName(link) === FileKind.Other && fileKindOfName(rest) !== FileKind.Other;
}

// A magnet Scia can hand to a service (#137): the hash of its torrent — 40 hexadecimal digits, or
// 32 of base 32 — among its parameters, and nothing that is not part of a link. Long enough for
// many trackers, not for a text.
const MAGNET = /^magnet:\?(?:[^\s&]*&)*xt=urn:btih:(?:[0-9a-f]{40}|[a-z2-7]{32})(?:&\S*)?$/i;
export const MAX_MAGNET_LENGTH = 8192;
export const magnetUri = z.string().max(MAX_MAGNET_LENGTH).regex(MAGNET);

const MAGNET_IN_TEXT = /magnet:\?[^\s<>"'`]+/gi;

// Every magnet in a text, once each, in the order they appear: what the page takes from a paste,
// and what main takes from a copy (#139; docs/adr/0017).
export function extractMagnets(text: string): string[] {
  const magnets = new Set<string>();
  for (const match of text.matchAll(MAGNET_IN_TEXT)) {
    const magnet = withoutSentence(match[0]);
    if (magnetUri.safeParse(magnet).success) magnets.add(magnet);
  }
  return [...magnets];
}
