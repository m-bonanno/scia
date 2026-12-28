import { linkHostsOf, SITE_NAME, SiteId } from '@scia/contracts/site-sessions';
import { PostReader, wordsOf } from './post-reader.ts';

// A post of photos is none: it is not read.
const POST = /^\/@[\w.-]+\/video\/\d+/;

export class TikTokReader extends PostReader {
  readonly name = SITE_NAME[SiteId.TikTok];
  readonly hosts = linkHostsOf(SiteId.TikTok);
  override readonly item =
    'article, [data-e2e="recommend-list-item-container"], [data-e2e="user-post-item"]';

  protected postIn({ origin, pathname }: URL): string | undefined {
    const path = POST.exec(pathname)?.[0];
    return path === undefined ? undefined : `${origin}${path}`;
  }

  // The feed links to no video: its player's box carries the number.
  override linkOf(item: Element): string | undefined {
    const number = /-(\d{15,})$/.exec(item.querySelector('[id^="xgwrapper-"]')?.id ?? '')?.[1];
    const author = this.authorOf(item);
    return (
      super.linkOf(item) ??
      (number === undefined || author === ''
        ? undefined
        : `https://www.tiktok.com/${author}/video/${number}`)
    );
  }

  protected authorOf(item: Element): string {
    for (const { pathname } of item.querySelectorAll('a')) {
      const author = /^\/(@[\w.-]+)/.exec(pathname)?.[1];
      if (author !== undefined) return author;
    }
    return '';
  }

  protected textOf(item: Element): string {
    return wordsOf(item.querySelector('[data-e2e$="video-desc"], [data-e2e$="item-desc"]'));
  }

  // The feed draws a still where the video will play.
  protected override isVideo(): boolean {
    return true;
  }
}
