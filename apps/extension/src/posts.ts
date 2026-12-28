import { SiteId, siteOfLink } from '@scia/contracts/site-sessions';

// The address of a post on each site, among those Scia's reader takes, up to what names it: what
// follows — a comment, one picture of several, who shared it — is dropped. One post has then one
// address, however a page links to it. A post of photos on TikTok is none: it is not read.
const POST: Readonly<Record<SiteId, RegExp>> = {
  [SiteId.Instagram]: /^\/(?:(?!share\/)[\w.]+\/)?(?:p|reels?|tv)\/(?!audio\/)[\w-]+/,
  [SiteId.TikTok]: /^\/@[\w.-]+\/video\/\d+/,
  [SiteId.Facebook]:
    /^\/(?:reel\/\d+|[^/]+\/videos\/(?:[^/]+\/)?\d+|(?:[^/]+\/posts|groups\/[^/]+\/(?:posts|permalink))\/(?:pfbid\w+|\d+))/,
  [SiteId.X]: /^\/(?:i\/web|\w+)\/status\/\d+/,
};
// Those Facebook names in the query of the address.
const IN_QUERY: readonly { readonly path: RegExp; readonly names: readonly string[] }[] = [
  { path: /^\/watch(?:\/live)?\/?$/, names: ['v'] },
  { path: /^\/(?:permalink|story)\.php$/, names: ['story_fbid', 'id'] },
];

export function postOf(link: string | undefined): string | undefined {
  const site = link === undefined ? undefined : siteOfLink(link);
  if (link === undefined || site === undefined) return undefined;
  const { origin, pathname, searchParams } = new URL(link);
  const query = IN_QUERY.find(({ path }) => site === SiteId.Facebook && path.test(pathname));
  if (query !== undefined) {
    const values = query.names.map((name) => [name, searchParams.get(name) ?? '']);
    return values.every(([, value = '']) => /^\w+$/.test(value))
      ? `${origin}${pathname}?${String(new URLSearchParams(values))}`
      : undefined;
  }
  const path = POST[site].exec(pathname)?.[0];
  return path === undefined ? undefined : `${origin}${path}`;
}

// A story or a live is no post: there, the files its player loads are all there is to offer.
const STORY_OR_LIVE = /^\/(?:stories|[^/]+\/live|i\/(?:broadcasts|spaces)|watch\/live)(?:\/|$)/;

// Whether the files loaded by the page at this address are offered. Elsewhere on the four sites they
// are pieces, of posts nobody asked for (docs/adr/0035).
export const listsFiles = (address: string): boolean =>
  siteOfLink(address) === undefined || STORY_OR_LIVE.test(new URL(address).pathname);

// What a page marks as one item of a feed.
const ITEM = 'article, [role="article"], [aria-posinset]';

// The post under the pointer, on a page at `address`: the link it is in; or that of the item of a
// feed it is in, whose first post is its own, by its time, before one it quotes; or the page's own.
// An item of a feed that links to no post, as an advertisement, is never taken for the one beside it.
export function postAt(target: Element, address: string): string | undefined {
  const linked = postOf(target.closest('a')?.href);
  if (linked !== undefined) return linked;
  for (const { href } of target.closest(ITEM)?.querySelectorAll('a') ?? []) {
    const post = postOf(href);
    if (post !== undefined) return post;
  }
  return postOf(address);
}

// What the extension's own parts ask the page's script.
export const WHICH_POST = 'which-post';
