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
const BARE_ADDRESS = /^(?:www\.\S|(?:[\p{L}\p{N}-]+\.)+\p{L}[\p{L}\p{N}-]+(?::\d+)?\/\S)/iu;
const WHOLE = /^(?:https?:\/\/|magnet:)/i;

// The text with the `https://` its addresses lack, as a browser's address bar adds it: only in a line
// that holds nothing but addresses, since any other is a text.
function withSchemes(text: string): string {
  return text
    .split(/[\r\n]+/)
    .map((line) => {
      const words = line.split(/\s+/).filter((word) => word !== '');
      if (!words.every((word) => WHOLE.test(word) || BARE_ADDRESS.test(word))) return line;
      return words.map((word) => (WHOLE.test(word) ? word : `https://${word}`)).join(' ');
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
