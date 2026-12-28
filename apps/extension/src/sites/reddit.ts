import { absolute, PostReader } from './post-reader.ts';

const POST = /^\/(?:r|user)\/[\w-]+\/comments\/\w+/;
// Where Reddit keeps the picture of a post: a plain file.
const PICTURES = 'https://i.redd.it';

export class RedditReader extends PostReader {
  readonly name = 'Reddit';
  readonly hosts = ['reddit.com'];
  override readonly item = 'shreddit-post';

  protected postIn({ origin, pathname }: URL): string | undefined {
    const path = POST.exec(pathname)?.[0];
    return path === undefined ? undefined : `${origin}${path}`;
  }

  override postOf(link: string): string | undefined {
    if (!URL.canParse(link)) return undefined;
    const { origin, pathname } = new URL(link);
    return origin === PICTURES ? `${origin}${pathname}` : super.postOf(link);
  }

  // A picture is its file. A video is the post: its files keep picture and sound apart.
  override linkOf(item: Element): string | undefined {
    const content = this.postOf(item.getAttribute('content-href') ?? '');
    if (content?.startsWith(PICTURES) === true) return content;
    return this.postOf(absolute(item.getAttribute('permalink') ?? '', item) ?? '');
  }

  protected override titleOf(item: Element): string {
    return item.getAttribute('post-title')?.trim() ?? '';
  }

  protected authorOf(item: Element): string {
    return item.getAttribute('author') ?? '';
  }

  protected textOf(): string {
    return '';
  }

  protected override isVideo(item: Element): boolean {
    return item.getAttribute('post-type') === 'video';
  }

  // Of a text, a link or several pictures there is nothing Scia downloads.
  protected override pictureOf(item: Element): string | undefined {
    const type = item.getAttribute('post-type') ?? '';
    return ['video', 'image', 'gif'].includes(type) ? super.pictureOf(item) : undefined;
  }
}
