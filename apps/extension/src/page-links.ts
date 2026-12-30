import { FileKind, fileKindOfName, fileNameFromUrl } from '@scia/core';

export interface PageLink {
  readonly link: string;
  // The addresses of the pictures inside it.
  readonly pictures: readonly string[];
}

// Runs in the page: the browser is given its text alone, so it refers to nothing outside itself.
export function linksHere(): PageLink[] {
  return [...document.querySelectorAll<HTMLAnchorElement | HTMLAreaElement>('a[href], area[href]')]
    .filter(({ href }) => typeof href === 'string')
    .map((link) => ({
      link: link.href,
      pictures: [...link.querySelectorAll('img')].map((img) => img.currentSrc || img.src),
    }));
}

// The most files listed of those a page links to: the first ones.
export const LINKED_MOST = 1000;

const KINDS = [FileKind.Image, FileKind.Video, FileKind.Audio] as const;
type LinkedKind = (typeof KINDS)[number];

export interface LinkedFile {
  readonly url: string;
  readonly kind: LinkedKind;
  readonly fileName: string;
  // The small one the page shows in the link.
  readonly picture: string | undefined;
}

export interface LinkedFiles {
  readonly files: readonly LinkedFile[];
  // Whether the page links to others.
  readonly more: boolean;
}

const isWeb = (address: string) => /^https?:/i.test(address) && URL.canParse(address);
const withoutPlace = (address: string) => address.split('#', 1).join('');

// A wiki's page about a file, "File:Cranes.jpg" in any language: its address ends as the file's.
function isAboutAFile(address: string): boolean {
  const last = new URL(address).pathname.split('/').at(-1) ?? '';
  let read = last;
  try {
    read = decodeURIComponent(last);
  } catch {
    // Read as written.
  }
  // A title with a colon of its own, "Dune: Part Two.mkv", has a space after it.
  return /^[^\d:]*:(?![\s_+])/.test(read);
}

function kindOf(address: string): LinkedKind | undefined {
  if (!isWeb(address) || isAboutAFile(address)) return undefined;
  const kind = fileKindOfName(fileNameFromUrl(address));
  return KINDS.find((one) => one === kind);
}

// The pictures, videos and sounds among a page's links, by what their address says, but for those
// the page has loaded.
export function linkedFiles(links: readonly PageLink[], loaded: readonly string[]): LinkedFiles {
  const known = new Set(loaded.map(withoutPlace));
  const files = new Map<string, LinkedFile>();
  let more = false;
  for (const { link, pictures } of links) {
    const own = withoutPlace(link);
    if (known.has(own)) continue;
    const before = files.get(own);
    const kind = before?.kind ?? kindOf(link);
    if (kind === undefined) continue;
    if (before === undefined && files.size === LINKED_MOST) {
      more = true;
      continue;
    }
    const picture =
      before?.picture ?? pictures.find((one) => isWeb(one) && withoutPlace(one) !== own);
    files.set(
      own,
      before
        ? { ...before, picture }
        : { url: link, kind, fileName: fileNameFromUrl(link), picture },
    );
  }
  return { files: [...files.values()], more };
}
