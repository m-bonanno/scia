import { extractLinks, extractMagnets, isCutAtSpace } from '@scia/contracts/links';

// What a text holds that Scia takes: links, and magnets (#137).
export interface Pasted {
  readonly links: string[];
  readonly magnets: string[];
  // A link of it may go on after a space: there only when so.
  readonly cut?: true;
}

// An address as sites and chats write it: a host, then what it is asked for, or a name that begins
// with "www.".
const BARE_ADDRESS =
  /^(?:www\.[\p{L}\p{N}]|(?:[\p{L}\p{N}-]+\.)+(?:xn--[a-z\d-]+|\p{L}{2,})(?::\d+)?\/\S)/iu;

// The text with the `https://` its addresses lack, as a browser's address bar adds it: only in a line
// that holds nothing but these, since any other is a text, or a link cut at a space.
function withSchemes(text: string): string {
  return text
    .split(/[\r\n]+/)
    .map((line) => {
      if (line.includes('://')) return line;
      const words = line.split(/\s+/).filter((word) => word !== '');
      return words.every((word) => BARE_ADDRESS.test(word))
        ? words.map((word) => `https://${word}`).join(' ')
        : line;
    })
    .join('\n');
}

export function pastedIn(given: string): Pasted {
  const text = withSchemes(given);
  return {
    links: extractLinks(text),
    magnets: extractMagnets(text),
    ...(isCutAtSpace(text) && { cut: true }),
  };
}
