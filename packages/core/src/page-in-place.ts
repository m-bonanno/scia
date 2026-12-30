import { FileKind, fileKindOfName, lastExtension } from './file-kind.ts';

// What tells a page from the file it is answered in the place of (docs/adr/0009, #851).

// Ends of a name that are a program's once it is on the disk, and in an address something else: a
// site's own name, as a page about it ends, a page's script, a shortcut (#802).
const NOT_A_FILE_TO_HAVE = /\.(com|js|lnk|url)[. ]*$/i;

export const isFileInAddress = (name: string) => !NOT_A_FILE_TO_HAVE.test(name);

export interface NamesOfFile {
  // What the host's header calls it, or the name that came with the download.
  readonly given: readonly string[];
  // Those an address ends with, or the file already has.
  readonly fromAddress: readonly string[];
}

export function knownNamesOf({ given, fromAddress }: NamesOfFile): string[] {
  return [...given, ...fromAddress.filter(isFileInAddress)].filter(
    (name) => fileKindOfName(name) !== FileKind.Other,
  );
}

// How much of an answer is read to tell.
export const HEAD_BYTES = 4096;

// The files whose bytes may all be letters.
const MAY_BE_TEXT: ReadonlySet<string> = new Set([
  ...['txt', 'svg', 'doc', 'xls'],
  ...['bat', 'cmd', 'ps1', 'vbs', 'vbe', 'js', 'jse', 'wsf', 'wsh', 'sh'],
  ...['reg', 'inf', 'url', 'scf', 'msc', 'sct', 'wsc', 'application', 'appref-ms', 'appinstaller'],
]);
const GZIP: ReadonlySet<string> = new Set(['gz', 'tgz']);

// The doctype, and the tags a browser knows a page by.
const BEGINS_AS_HTML =
  /^<(!doctype html|html|head|body|title|meta|link|script|style|iframe|h1|div|font|table|a|b|br|p|center)[\s/>]/i;
const WHITE = /\S/;

const isUtf16 = ([first, second]: Uint8Array) =>
  (first === 0xff && second === 0xfe) || (first === 0xfe && second === 0xff);

// A letter for each byte, or for each two in UTF-16: enough for what a page begins with.
function lettersOf(head: Uint8Array): string {
  if (!isUtf16(head)) {
    const isMarked = head[0] === 0xef && head[1] === 0xbb && head[2] === 0xbf;
    return String.fromCharCode(...head.subarray(isMarked ? 3 : 0, HEAD_BYTES));
  }
  const [low, high] = head[0] === 0xff ? [0, 1] : [1, 0];
  let letters = '';
  for (let at = 2; at + 1 < Math.min(head.length, HEAD_BYTES); at += 2) {
    letters += String.fromCharCode((head[at + low] ?? 0) | ((head[at + high] ?? 0) << 8));
  }
  return letters;
}

// Past the white space, the comments and the XML line a page may begin with. A host wrote it: it is
// read once, forward (`.claude/gotchas/engine.md`, #228).
function startOf(letters: string): string {
  let rest = letters;
  for (;;) {
    const at = rest.search(WHITE);
    rest = at === -1 ? '' : rest.slice(at);
    const end = rest.startsWith('<!--') ? '-->' : rest.startsWith('<?xml') ? '?>' : undefined;
    const closed = end === undefined ? -1 : rest.indexOf(end);
    if (end === undefined || closed === -1) return rest;
    rest = rest.slice(closed + end.length);
  }
}

// The controls no text holds.
const isOfNoText = (byte: number) =>
  byte < 9 || byte === 11 || (byte > 13 && byte < 27) || (byte > 27 && byte < 32);

// Whether an answer its host declares a page is one, from how it begins, or the file these names are
// of: some hosts label their files as pages.
export function isPageInPlace(head: Uint8Array, knownNames: readonly string[]): boolean {
  const letters = lettersOf(head);
  if (BEGINS_AS_HTML.test(startOf(letters))) return true;
  const extensions = knownNames.map(lastExtension);
  // Some hosts compress a page though they are asked not to.
  if (head[0] === 0x1f && head[1] === 0x8b) return !extensions.some((each) => GZIP.has(each));
  if (letters.startsWith('%PDF-')) return false;
  if (!isUtf16(head) && head.subarray(0, HEAD_BYTES).some(isOfNoText)) return false;
  return !extensions.every((each) => MAY_BE_TEXT.has(each));
}
