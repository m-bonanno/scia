import type { SessionCookie } from '@scia/contracts';
import { PageFailure } from '@scia/core';
import { z } from 'zod';
import { oneFileOf, PageError } from './media-choice.ts';
import type { PageMedia, PagePost, PageReader, PostItem } from './page-reader.ts';

// Instagram's stories (docs/adr/0034, point 12), which yt-dlp reads without their pictures. The
// story's own page holds what it shows, as seen on 28 December 2026: it is the one request made.
const SITE = 'https://www.instagram.com';
const HOSTS = new Set(['instagram.com', 'www.instagram.com']);
const STORY = /^\/stories\/(?!highlights(?:\/|$))([\w.]+)(?:\/(\d+))?\/?$/;
const READ_LIMIT_MS = 30_000;
// The page was half a megabyte.
const MOST_PAGE_BYTES = 16 * 1024 * 1024;

export interface Story {
  readonly name: string;
  // Of one of the person's stories; undefined for an address that names them all.
  readonly id: string | undefined;
}

export function storyOf(link: string): Story | undefined {
  if (!URL.canParse(link)) return undefined;
  const { protocol, hostname, pathname } = new URL(link);
  if (!HOSTS.has(hostname) || !/^https?:$/.test(protocol)) return undefined;
  const [, name, id] = STORY.exec(pathname) ?? [];
  return name === undefined ? undefined : { name, id };
}

const versionSchema = z.object({ url: z.url() });
const itemSchema = z.object({
  pk: z.string(),
  media_type: z.number().nullish(),
  // Each the same video, the first the one the page plays.
  video_versions: z.array(versionSchema).nullish(),
  image_versions2: z
    .object({ candidates: z.array(versionSchema.extend({ width: z.number() })) })
    .nullish(),
});
const reelSchema = z.object({
  user: z.object({ username: z.string().nullish() }).nullish(),
  items: z.array(z.unknown()),
});
type Reel = z.infer<typeof reelSchema>;

const SCRIPT = '<script type="application/json"';
const REELS = 'reels_media';
const VIDEO = 2;

function reelsUnder(value: unknown): unknown[] | undefined {
  // By a list of its own, not by recursion: how deep the page goes is the page's to say.
  const left = [value];
  for (let next = left.pop(); next !== undefined; next = left.pop()) {
    if (typeof next !== 'object' || next === null) continue;
    const found = (next as Record<string, unknown>)[REELS];
    if (found === null) return [];
    if (Array.isArray(found)) return found as unknown[];
    for (const each of Object.values(next)) if (each !== undefined) left.push(each);
  }
  return undefined;
}

// The people's stories a page holds; undefined for a page whose stories Scia cannot read.
function reelsIn(page: string): Reel[] | undefined {
  for (let at = page.indexOf(SCRIPT); at !== -1; at = page.indexOf(SCRIPT, at + 1)) {
    const end = page.indexOf('</script>', at);
    if (end === -1) break;
    const text = page.slice(page.indexOf('>', at) + 1, end);
    if (!text.includes(REELS)) continue;
    try {
      const reels = reelsUnder(JSON.parse(text));
      if (reels !== undefined) return z.array(reelSchema).parse(reels);
    } catch {
      // Not what Scia reads: another script may be.
    }
  }
  return undefined;
}

function mediaOf(item: unknown, title: string): PageMedia {
  const {
    media_type: kind,
    video_versions: videos,
    image_versions2: images,
  } = itemSchema.parse(item);
  const [video] = videos ?? [];
  const [largest] = (images?.candidates ?? []).toSorted((a, b) => b.width - a.width);
  const format =
    video === undefined ? largest && oneFileOf(largest.url) : oneFileOf(video.url, 'mp4');
  // The picture of a video is its cover, never the story.
  if (format === undefined || (kind === VIDEO && video === undefined)) {
    throw new PageError(PageFailure.FormatUnsupported, 'A story with no file Scia takes.');
  }
  return { title, formats: [format] };
}

function itemOf(item: unknown, at: number, title: string): PostItem {
  const known = {
    id: itemSchema.safeParse(item).data?.pk ?? pkOf(item) ?? String(at + 1),
    place: at + 1,
  };
  try {
    return { ...known, media: mediaOf(item, title) };
  } catch (error) {
    const failure = error instanceof PageError ? error.failure : PageFailure.Unreadable;
    return { ...known, failure };
  }
}

const pkOf = (item: unknown) => z.object({ pk: z.string() }).safeParse(item).data?.pk;

// The cookies a browser sends with the page at `address`.
function cookieHeader(cookies: readonly SessionCookie[], { hostname, pathname }: URL): string {
  const now = Date.now() / 1000;
  return cookies
    .filter(({ domain, path, hostOnly, expires }) => {
      const host = domain.replace(/^\./, '');
      const isHost = hostname === host || (!hostOnly && hostname.endsWith(`.${host}`));
      const isPath = pathname === path || pathname.startsWith(path.replace(/\/?$/, '/'));
      return isHost && isPath && (expires === null || expires > now);
    })
    .map(({ name, value }) => `${name}=${value}`)
    .join('; ');
}

const signIn = () => {
  const refusal = new PageError(PageFailure.SignIn, 'Stories are shown to signed-in people.');
  refusal.mendable = true;
  return refusal;
};

// Where the site sent the request instead: never followed, since it carries the session.
function refusalOfRedirect(location: string | null): PageError {
  const path = location !== null && URL.canParse(location, SITE) ? new URL(location, SITE) : null;
  if (path?.pathname.startsWith('/accounts/login') === true) return signIn();
  if (path?.pathname.startsWith('/challenge') === true) {
    return new PageError(PageFailure.Robot, 'The site asks for a check.');
  }
  return new PageError(PageFailure.Unreadable, 'The site sent the request elsewhere.');
}

function refusalOf({ status, headers }: Response): PageError | undefined {
  if (status === 200) return undefined;
  if (status >= 300 && status < 400) return refusalOfRedirect(headers.get('location'));
  if (status === 429 || status >= 500) return new PageError(PageFailure.SiteBusy, 'Busy.');
  return status === 404 || status === 410
    ? new PageError(PageFailure.VideoUnavailable, 'No such page.')
    : new PageError(PageFailure.Unreadable, `The site answered ${String(status)}.`);
}

export interface StoriesOptions {
  readonly userAgent: string;
  // A host that answers as Instagram does, a spec's.
  readonly site?: string;
  readonly timeoutMs?: number;
}

// Reads Instagram's stories, and leaves every other page to `others`.
export class InstagramStories implements PageReader {
  readonly #others: PageReader;
  readonly #options: StoriesOptions;

  constructor(others: PageReader, options: StoriesOptions) {
    this.#others = others;
    this.#options = options;
  }

  async read(
    url: string,
    signal: AbortSignal,
    session?: readonly SessionCookie[],
  ): Promise<PageMedia | PagePost | undefined> {
    const story = storyOf(url);
    if (story === undefined) return this.#others.read(url, signal, session);
    // Shown to nobody else: not asked in vain.
    if (session === undefined) throw signIn();
    const page = await this.#page(story, signal, session);
    const reels = reelsIn(page);
    if (reels === undefined) {
      // Not a word of stories is a page the account may not see; else Instagram writes them anew.
      const failure = page.includes(REELS) ? PageFailure.FormatUnsupported : PageFailure.Unreadable;
      throw new PageError(failure, 'No stories Scia can read on the page.');
    }
    const theirs = reels.find(
      ({ user }) => user?.username?.toLowerCase() === story.name.toLowerCase(),
    );
    const all = theirs?.items ?? [];
    const items = story.id === undefined ? all : all.filter((item) => pkOf(item) === story.id);
    const title = `Story by ${story.name}`;
    if (items.length === 0) {
      throw new PageError(PageFailure.VideoUnavailable, 'The story is not there, or has ended.');
    }
    // A post even with one: the next read may find more, or fewer.
    if (story.id === undefined) {
      return { title, items: items.map((item, at) => itemOf(item, at, title)) };
    }
    const only = itemOf(items[0], 0, title);
    if ('failure' in only) throw new PageError(only.failure, 'A story Scia cannot read.');
    return only.media;
  }

  // A story is named after whoever posted it, which its address says: nothing is asked for it.
  readTitle(url: string, signal: AbortSignal): Promise<string | undefined> {
    return storyOf(url) === undefined
      ? this.#others.readTitle(url, signal)
      : Promise.resolve(undefined);
  }

  async #page({ name, id }: Story, signal: AbortSignal, session: readonly SessionCookie[]) {
    const path = `/stories/${name}/${id === undefined ? '' : `${id}/`}`;
    const limit = AbortSignal.timeout(this.#options.timeoutMs ?? READ_LIMIT_MS);
    try {
      const response = await fetch(new URL(path, this.#options.site ?? SITE), {
        headers: {
          accept: 'text/html',
          cookie: cookieHeader(session, new URL(path, SITE)),
          'user-agent': this.#options.userAgent,
        },
        redirect: 'manual',
        signal: AbortSignal.any([signal, limit]),
      });
      const refusal = refusalOf(response);
      if (refusal !== undefined) {
        await response.body?.cancel();
        throw refusal;
      }
      const chunks: Uint8Array[] = [];
      let size = 0;
      const body = response.body as AsyncIterable<Uint8Array> | null;
      for await (const chunk of body ?? []) {
        size += chunk.byteLength;
        if (size > MOST_PAGE_BYTES) {
          throw new PageError(
            PageFailure.FormatUnsupported,
            'The page is larger than any Scia reads.',
          );
        }
        chunks.push(chunk);
      }
      return Buffer.concat(chunks).toString('utf8');
    } catch (error) {
      if (signal.aborted) throw signal.reason;
      if (error instanceof PageError) throw error;
      // No cause: it is of a request that carried the session.
      throw new PageError(PageFailure.SiteBusy, 'The site did not answer.');
    }
  }
}
