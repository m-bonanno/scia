import type { SessionCookie } from '@scia/contracts';
import type { PageFailure } from '@scia/core';
import type { PageFormat } from './media-choice.ts';

// What a reader of sites found in a page.
export interface PageMedia {
  // What the site calls the video: a name from a host, as hostile as any.
  readonly title: string | undefined;
  readonly formats: readonly PageFormat[];
}

// One item of a post of several (#208): its id and its place in the post, and what it is — its
// media, or why it cannot be taken. It has no address of its own: it is read again from the post.
export type PostItem = { readonly id: string; readonly place: number } & (
  { readonly media: PageMedia } | { readonly failure: PageFailure }
);

// A post of several items, a carousel (#208): what it is called, and its items in its order.
export interface PagePost {
  readonly title: string | undefined;
  readonly items: readonly PostItem[];
}

export function isPagePost(found: PageMedia | PagePost): found is PagePost {
  return 'items' in found;
}

// The PORT a reader of sites plugs into (docs/adr/0009): a step after the host said a link is a
// page, or turned Scia away from it (#869), which finds the video the page plays. `YtDlp` is its
// adapter; a manager with no reader fetches every page as it stands.
export interface PageReader {
  // The video of the page, or the items of a post of several; undefined when the page is not of a
  // site the reader knows, which is then fetched as it stands. Rejects with a PageError that says
  // why not, and the page's title when it was read, or with the reason of `signal`. Read as the
  // person whose `session` of the site is given, else as anyone (docs/adr/0034).
  read(
    url: string,
    signal: AbortSignal,
    session?: readonly SessionCookie[],
  ): Promise<PageMedia | PagePost | undefined>;
  // What the page's site calls its video, alone, for a row that has not started (#285): one line
  // of text, cut to what a row shows (`titleOfVideo`); undefined when the site is not one the
  // reader knows or gives none. Rejects as `read` does.
  readTitle(url: string, signal: AbortSignal): Promise<string | undefined>;
}
