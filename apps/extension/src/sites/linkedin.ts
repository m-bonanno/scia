import { PostReader, wordsOf } from './post-reader.ts';

const SITE = 'https://www.linkedin.com';
const POST = /^\/posts\/[^/]+-\d{10,20}-[\w-]{4}(?=\/?$)/;
const URN = /^urn:li:(?:activity|ugcPost):\d{10,20}$/;
// The attribute LinkedIn marks an item of its feed with.
const MARK = 'componentkey';

// Runs in the page's own world (docs/adr/0042), so it holds all it needs: LinkedIn writes the number
// of a post nowhere in the page, only in what its React keeps beside each element. The number of
// each item with exactly one; of an advertisement there is none, and of two none is chosen.
export function numbersOfItems(items: string, mark: string): Record<string, string> {
  interface Fiber {
    readonly memoizedProps?: unknown;
    readonly child?: Fiber | null;
    readonly sibling?: Fiber | null;
  }
  const PARTS_MOST = 6000;
  const VALUES_MOST = 3000;
  const DEPTH_MOST = 7;
  const numbersIn = (own: Fiber): Set<string> => {
    const found = new Set<string>();
    const parts: (Fiber | null | undefined)[] = [own.child];
    for (let count = 0; parts.length > 0 && count < PARTS_MOST; count++) {
      const part = parts.pop();
      if (!part) continue;
      parts.push(part.sibling, part.child);
      const seen = new Set<object>();
      const values: [unknown, number][] = [[part.memoizedProps, 0]];
      for (let read = 0; values.length > 0 && read < VALUES_MOST; read++) {
        const [value, depth] = values.pop() ?? [undefined, 0];
        if (typeof value === 'string') {
          for (const [urn] of value.matchAll(/urn:li:(?:activity|ugcPost):\d{10,20}/g)) {
            found.add(urn);
          }
        } else if (typeof value === 'object' && value !== null && depth < DEPTH_MOST) {
          if (seen.has(value) || value instanceof Node) continue;
          seen.add(value);
          for (const [name, held] of Object.entries(value)) {
            // Parts of the page in their turn, each read by itself.
            if (name !== 'children' && name !== '_owner') values.push([held, depth + 1]);
          }
        }
      }
    }
    return found;
  };
  const numbers: Record<string, string> = {};
  for (const item of document.querySelectorAll(items)) {
    const name = item.getAttribute(mark);
    const key = Object.keys(item).find((each) => each.startsWith('__reactFiber$'));
    if (name === null || key === undefined) continue;
    try {
      const [number, another] = numbersIn((item as unknown as Record<string, Fiber>)[key] ?? {});
      if (number !== undefined && another === undefined) numbers[name] = number;
    } catch {
      // What a page keeps may refuse to be read: that item has no number, the others keep theirs.
    }
  }
  return numbers;
}

export class LinkedInReader extends PostReader {
  readonly name = 'LinkedIn';
  readonly hosts = ['linkedin.com'];
  override readonly item = `[role="listitem"][${MARK}*="FeedType"]`;
  // A lesson, a live, an event, a message.
  override readonly withoutPosts = /^\/(?:learning|video|events|messaging)(?:\/|$)/;
  override readonly keptByPage = { read: numbersOfItems, args: [this.item, MARK] as const };
  #numbers: Readonly<Record<string, unknown>> = {};

  override told(kept: unknown): void {
    this.#numbers = typeof kept === 'object' && kept !== null ? { ...kept } : {};
  }

  protected postIn({ pathname }: URL): string | undefined {
    const [post] = POST.exec(pathname) ?? [];
    if (post !== undefined) return `${SITE}${post}`;
    const [, update] = /^\/feed\/update\/([^/]+)\/?$/.exec(pathname.replace(/%3A/gi, ':')) ?? [];
    return update !== undefined && URN.test(update) ? `${SITE}/feed/update/${update}` : undefined;
  }

  // Never by the links it holds: they lead to other posts.
  override linkOf(item: Element): string | undefined {
    const name = item.getAttribute(MARK) ?? '';
    const number = Object.hasOwn(this.#numbers, name) ? this.#numbers[name] : undefined;
    return typeof number === 'string' ? this.postOf(`${SITE}/feed/update/${number}`) : undefined;
  }

  // The first name in an item may be of who liked the post.
  protected authorOf(): string {
    return '';
  }

  protected textOf(item: Element): string {
    return wordsOf(item.querySelector('[data-testid="expandable-text-box"]'));
  }

  // Of a post with no video there is nothing Scia downloads.
  protected override pictureOf(item: Element): string | undefined {
    return this.isVideo(item) ? super.pictureOf(item) : undefined;
  }
}
