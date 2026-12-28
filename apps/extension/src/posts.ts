import { FacebookReader } from './sites/facebook.ts';
import { InstagramReader } from './sites/instagram.ts';
import type { PageOwn, PagePost, PostReader } from './sites/post-reader.ts';
import { RedditReader } from './sites/reddit.ts';
import { TikTokReader } from './sites/tiktok.ts';
import { XReader } from './sites/x.ts';

// The sites of posts, whose pages the extension reads (`content_scripts` in the manifest).
export const READERS: readonly PostReader[] = [
  new InstagramReader(),
  new TikTokReader(),
  new FacebookReader(),
  new XReader(),
  new RedditReader(),
];

export function readerOf(address: string | undefined): PostReader | undefined {
  return address === undefined ? undefined : READERS.find((reader) => reader.isHere(address));
}

export function postOf(link: string | undefined): string | undefined {
  if (link === undefined) return undefined;
  for (const reader of READERS) {
    const post = reader.postOf(link);
    if (post !== undefined) return post;
  }
  return undefined;
}

export function ownOf(address: string | undefined): PageOwn | undefined {
  if (address === undefined) return undefined;
  for (const reader of READERS) {
    const own = reader.ownOf(address);
    if (own !== undefined) return own;
  }
  return undefined;
}

// A story Scia does not read, or a live: there, the files its player loads are all there is to
// offer. Reddit's `r/live` is neither.
const STORY_OR_LIVE =
  /^\/(?:stories|(?!r\/|user\/)[^/]+\/live|i\/(?:broadcasts|spaces)|watch\/live)(?:\/|$)/;

// Whether the files loaded by the page at this address are offered. Elsewhere on the sites of posts
// they are pieces, of posts nobody asked for (docs/adr/0035).
export const listsFiles = (address: string): boolean =>
  readerOf(address) === undefined ||
  (ownOf(address) === undefined && STORY_OR_LIVE.test(new URL(address).pathname));

// The nearest ancestor that matches, out of the shadow trees a page's own elements draw in.
function around(target: Element, selector: string): Element | undefined {
  for (let from: Element | undefined = target; from !== undefined;) {
    const found = from.closest(selector);
    if (found !== null) return found;
    const root = from.getRootNode();
    from = root instanceof ShadowRoot ? root.host : undefined;
  }
  return undefined;
}

// The post under the pointer, on a page at `address`: the link it is in; or that of the item of a
// feed it is in; or what the page itself is of. An item of a feed that links to no post, as an advertisement, is
// never taken for the one beside it.
export function postAt(target: Element, address: string): string | undefined {
  const reader = readerOf(address);
  const linked = postOf(target.closest('a')?.href);
  if (linked !== undefined) return linked;
  const item = reader && around(target, reader.item);
  return (item && reader.linkOf(item)) ?? ownOf(address)?.link;
}

// A person reads no longer list, and Scia takes 200 links in one send.
export const POSTS_MOST = 100;

// The posts a page's script told of, as far as they can be believed: a page may write any link.
export function believed(said: unknown): PagePost[] {
  if (!Array.isArray(said)) return [];
  return said.slice(0, POSTS_MOST).flatMap((each: unknown) => {
    const { link, title, video, picture } = (each ?? {}) as Partial<
      Record<keyof PagePost, unknown>
    >;
    if (typeof link !== 'string' || postOf(link) !== link) return [];
    if (typeof title !== 'string' || title === '') return [];
    const isPicture = typeof picture === 'string' && picture.startsWith('https://');
    return [{ link, title, video: video === true, picture: isPicture ? picture : undefined }];
  });
}

// What the extension's own parts ask the page's script.
export const WHICH_POST = 'which-post';
export const POSTS_HERE = 'posts-here';
