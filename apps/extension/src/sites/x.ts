import { linkHostsOf, SITE_NAME, SiteId } from '@scia/contracts/site-sessions';
import { PostReader, wordsOf } from './post-reader.ts';

const POST = /^\/(?:i\/web|\w+)\/status\/\d+/;

export class XReader extends PostReader {
  readonly name = SITE_NAME[SiteId.X];
  readonly hosts = linkHostsOf(SiteId.X);

  protected override readonly apart = 'div[role="link"], [data-testid="card.wrapper"]';

  protected postIn({ origin, pathname }: URL): string | undefined {
    const path = POST.exec(pathname)?.[0];
    return path === undefined ? undefined : `${origin}${path}`;
  }

  protected authorOf(item: Element): string {
    return wordsOf(item.querySelector('[data-testid="User-Name"] a'));
  }

  protected textOf(item: Element): string {
    return wordsOf(item.querySelector('[data-testid="tweetText"]'));
  }
}
