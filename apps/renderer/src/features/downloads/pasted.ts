import { extractLinks, extractMagnets, isCutAtSpace } from '@scia/contracts/links';

// What a text holds that Scia takes: links, and magnets (#137).
export interface Pasted {
  readonly links: string[];
  readonly magnets: string[];
  // Its one link may go on after a space: there only when so.
  readonly cut?: true;
}

export function pastedIn(text: string): Pasted {
  return {
    links: extractLinks(text),
    magnets: extractMagnets(text),
    ...(isCutAtSpace(text) && { cut: true }),
  };
}
