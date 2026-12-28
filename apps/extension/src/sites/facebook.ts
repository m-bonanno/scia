import { linkHostsOf, SITE_NAME, SiteId } from '@scia/contracts/site-sessions';
import { PostReader, wordsOf } from './post-reader.ts';

const POST =
  /^\/(?:reel\/\d+|[^/]+\/videos\/(?:[^/]+\/)?\d+|(?:[^/]+\/posts|groups\/[^/]+\/(?:posts|permalink))\/(?:pfbid\w+|\d+))/;
// Those named in the query of the address.
const IN_QUERY: readonly { readonly path: RegExp; readonly names: readonly string[] }[] = [
  { path: /^\/watch(?:\/live)?\/?$/, names: ['v'] },
  { path: /^\/(?:permalink|story)\.php$/, names: ['story_fbid', 'id'] },
];

export class FacebookReader extends PostReader {
  readonly name = SITE_NAME[SiteId.Facebook];
  readonly hosts = linkHostsOf(SiteId.Facebook);

  // A comment is named by its label, a post by its author's.
  protected override readonly apart =
    '[role="article"][aria-label], a[href^="https://l.facebook.com/"]';

  protected postIn({ origin, pathname, searchParams }: URL): string | undefined {
    const query = IN_QUERY.find(({ path }) => path.test(pathname));
    if (query !== undefined) {
      const values = query.names.map((name) => [name, searchParams.get(name) ?? '']);
      return values.every(([, value = '']) => /^\w+$/.test(value))
        ? `${origin}${pathname}?${String(new URLSearchParams(values))}`
        : undefined;
    }
    const path = POST.exec(pathname)?.[0];
    return path === undefined ? undefined : `${origin}${path}`;
  }

  protected authorOf(item: Element): string {
    return wordsOf(item.querySelector(':is(h2, h3, h4) a'));
  }

  protected textOf(item: Element): string {
    return wordsOf(
      item.querySelector('[data-ad-preview="message"], [data-ad-comet-preview="message"]'),
    );
  }
}
