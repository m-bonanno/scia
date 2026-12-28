import { linkHostsOf, SITE_NAME, SiteId } from '@scia/contracts/site-sessions';
import { type PageOwn, PostReader, wordsOf } from './post-reader.ts';

const POST = /^\/(?:(?!share\/)[\w.]+\/)?(?:p|reels?|tv)\/(?!audio\/)[\w-]+/;
// One story, or those of a person. Not the highlights of a profile, which Scia does not read.
const STORY = /^\/stories\/(?!highlights(?:\/|$))[\w.]+(?:\/(\d+))?(?=\/?$)/;
const PROFILE = /^\/[\w.]+\/?$/;

export class InstagramReader extends PostReader {
  readonly name = SITE_NAME[SiteId.Instagram];
  readonly hosts = linkHostsOf(SiteId.Instagram);

  protected postIn({ origin, pathname }: URL): string | undefined {
    const path = POST.exec(pathname)?.[0];
    return path === undefined ? undefined : `${origin}${path}`;
  }

  override ownOf(address: string): PageOwn | undefined {
    if (!this.isHere(address)) return undefined;
    const { origin, pathname } = new URL(address);
    const [path, id] = STORY.exec(pathname) ?? [];
    if (path === undefined) return super.ownOf(address);
    return { link: `${origin}${path}`, thing: id === undefined ? 'stories' : 'story' };
  }

  // The links to whoever posted it: beside the picture of their face, then before what they wrote.
  // Instagram gives its elements no name that lasts.
  private authorLinks(item: Element): Element[] {
    const profiles = [...item.querySelectorAll('a')].filter(
      (link) => PROFILE.test(link.pathname) && wordsOf(link) !== '',
    );
    return profiles.filter((link) => link.pathname === profiles[0]?.pathname);
  }

  protected authorOf(item: Element): string {
    return wordsOf(this.authorLinks(item)[0]);
  }

  protected textOf(item: Element): string {
    const [first, again] = this.authorLinks(item);
    const author = wordsOf(first);
    let around: Element | null | undefined = again;
    while (around && around !== item && wordsOf(around) === author) around = around.parentElement;
    if (!around || around === item) return '';
    const words = wordsOf(around).slice(author.length).trim();
    // Cut by the page, it ends with "… more", in the language of the person: an element of its own.
    const [, start = '', more = ''] = /^(.*?)\s*(?:…|\.\.\.)\s*(\S+)$/.exec(words) ?? [];
    const isCut = [...around.querySelectorAll('*')].some((each) => wordsOf(each) === more);
    return more !== '' && isCut ? `${start}…` : words;
  }
}
