// A post as the popup lists it.
export interface PagePost {
  // What Scia is sent.
  readonly link: string;
  readonly title: string;
  readonly video: boolean;
  readonly picture: string | undefined;
}

// What the page at an address is of, by itself.
export interface PageOwn {
  readonly link: string;
  readonly thing: 'post' | 'story' | 'stories';
}

const TITLE_MOST = 200;
// Smaller, a picture is a face or an emoji.
const PICTURE_LEAST_PX = 120;

// What an element says, on one line, without the names of its icons.
export function wordsOf(element: Element | null | undefined): string {
  if (element === null || element === undefined) return '';
  const copy = element.cloneNode(true) as Element;
  for (const icon of copy.querySelectorAll('svg, style, script')) icon.remove();
  return copy.textContent.replace(/\s+/g, ' ').trim();
}

export function absolute(address: string, from: Element): string | undefined {
  return URL.canParse(address, from.baseURI) ? new URL(address, from.baseURI).href : undefined;
}

// How one site shows its posts (docs/adr/0037). A site is added by extending this, and by a line in
// `posts.ts` and in the manifest.
export abstract class PostReader {
  abstract readonly name: string;
  // The hosts of its pages, each with the names under it.
  abstract readonly hosts: readonly string[];
  // What a page marks as one item of a feed.
  readonly item: string = 'article, [role="article"], [aria-posinset]';

  // The pages of the site whose player shows no post Scia reads, such as a live: there, the files it
  // loads are all there is to offer. Reddit's `r/live` is none.
  readonly withoutPosts: RegExp =
    /^\/(?:stories|(?!r\/|user\/)[^/]+\/live|i\/(?:broadcasts|spaces)|watch\/live)(?:\/|$)/;

  // What the reader must know and the page writes nowhere: read by a function that runs among the
  // page's own scripts, as the person asks for a post, and handed to `told` (docs/adr/0042).
  readonly keptByPage:
    | {
        readonly read: (...args: string[]) => Readonly<Record<string, string>>;
        readonly args: readonly string[];
      }
    | undefined = undefined;

  // A page may answer anything.
  told(_kept: unknown): void {
    // Most sites link to their posts.
  }

  // What an item holds that is not of its own post: one it quotes, the card of a link, a comment.
  protected readonly apart: string | undefined = undefined;

  // The address of the post a link leads to, up to what names it: what follows — a comment, one
  // picture of several, who shared it — is dropped. One post has then one address.
  protected abstract postIn(address: URL): string | undefined;
  protected abstract authorOf(item: Element): string;
  protected abstract textOf(item: Element): string;

  isHere(link: string): boolean {
    if (!URL.canParse(link)) return false;
    const { protocol, hostname } = new URL(link);
    return (
      /^https?:$/.test(protocol) &&
      this.hosts.some((host) => hostname === host || hostname.endsWith(`.${host}`))
    );
  }

  postOf(link: string): string | undefined {
    return this.isHere(link) ? this.postIn(new URL(link)) : undefined;
  }

  // What a page shows, by its address: more than what a link in a feed may lead to.
  ownOf(address: string): PageOwn | undefined {
    const link = this.postOf(address);
    return link === undefined ? undefined : { link, thing: 'post' };
  }

  // The first post an item links to is its own, by its time, before one it quotes.
  linkOf(item: Element): string | undefined {
    for (const { href } of item.querySelectorAll('a')) {
      const post = this.postOf(href);
      if (post !== undefined) return post;
    }
    return undefined;
  }

  // Who posted it and what it says: these sites give a post no title.
  protected titleOf(item: Element): string {
    return [this.authorOf(item), this.textOf(item)].filter((words) => words !== '').join(' · ');
  }

  private ownIn<E extends Element = Element>(item: Element, selector: string): E[] {
    const all = [...item.querySelectorAll<E>(selector)];
    const { apart } = this;
    return apart === undefined ? all : all.filter((each) => each.closest(apart) === null);
  }

  protected isVideo(item: Element): boolean {
    return this.ownIn(item, 'video').length > 0;
  }

  protected pictureOf(item: Element): string | undefined {
    const poster = this.ownIn(item, '[poster]')[0]?.getAttribute('poster') ?? '';
    if (poster !== '') return absolute(poster, item);
    const [largest] = this.ownIn<HTMLImageElement>(item, 'img')
      .filter(({ width, height }) => Math.min(width, height) >= PICTURE_LEAST_PX)
      .sort((one, other) => other.width * other.height - one.width * one.height);
    return largest === undefined ? undefined : largest.currentSrc || largest.src;
  }

  // The posts of the page with something to download, those on the screen first.
  postsIn(page: Document): PagePost[] {
    const height = page.defaultView?.innerHeight ?? 0;
    const found = new Map<string, { post: PagePost; seen: boolean }>();
    for (const item of page.querySelectorAll(this.item)) {
      // An item in another is a part of it, as a comment is.
      if (item.parentElement?.closest(this.item)) continue;
      const link = this.linkOf(item);
      const video = this.isVideo(item);
      const picture = this.pictureOf(item);
      if (link === undefined || found.has(link) || (!video && picture === undefined)) continue;
      const { top, bottom } = item.getBoundingClientRect();
      const title = this.titleOf(item).slice(0, TITLE_MOST) || `A post of ${this.name}`;
      found.set(link, { post: { link, title, video, picture }, seen: bottom > 0 && top < height });
    }
    return [...found.values()]
      .sort((one, other) => Number(other.seen) - Number(one.seen))
      .map(({ post }) => post);
  }
}
