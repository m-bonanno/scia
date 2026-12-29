import { z } from 'zod';

// An address the engine takes: http or https, nothing else.
export const httpUrl = z.url({ protocol: /^https?$/ });

const LINK = /https?:\/\/[^\s<>"'`]+/gi;
// Punctuation that ends a sentence around a link, not the link: the Latin, then the Chinese, the
// Japanese and the Arabic.
const TRAILING =
  '.,;:!?)]}\u3001\u3002\uff0c\uff01\uff1a\uff1b\uff1f\uff09\u300d\u300f\u3011\u060c\u061b\u061f';
const OPENED_BY: Readonly<Record<string, string>> = {
  ')': '(',
  ']': '[',
  '}': '{',
  '\uff09': '\uff08',
  '\u300d': '\u300c',
  '\u300f': '\u300e',
  '\u3011': '\u3010',
};
const BRACKETS = Object.entries(OPENED_BY).flat().join('');
// In Chinese, Japanese and Arabic no space follows such a mark: in an address of plain characters
// it is the text around it, and in one written in those letters it may be a title's own.
const FOREIGN = /[^\x21-\x7e]/;

function withoutText(link: string): string {
  const at = link.search(FOREIGN);
  return at >= 0 && TRAILING.includes(link.charAt(at)) ? link.slice(0, at) : link;
}

// A bracket opened inside the link closes there: ".../Mercury_(planet)". Read once, from its end.
function withoutSentence(found: string): string {
  const link = withoutText(found);
  const count = new Map<string, number>();
  for (const mark of link) if (BRACKETS.includes(mark)) count.set(mark, (count.get(mark) ?? 0) + 1);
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

// Three digits are a part of an archive (".001"); a number alone is a version or a price.
const EXTENSION = /\.(?:\d{3}|(?=\d*[a-z])[a-z\d]{1,8})$/i;

// Whether a link that begins a line of a text may go on after its first space: its last step names
// no file, and the end of the line does. It may as well be a link and a title beside it, so this is
// only told.
export function isCutAtSpace(text: string): boolean {
  return text.split(/[\r\n]+/).some((line) => {
    const [, link, rest] = /^(https?:\/\/[^\s/]+\/\S*[^\s/])\s+(\S.*)$/i.exec(line.trim()) ?? [];
    if (link === undefined || rest === undefined || /:\/\/|magnet:/i.test(rest)) return false;
    return !EXTENSION.test(link) && EXTENSION.test(rest);
  });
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
