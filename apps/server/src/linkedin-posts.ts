import type { SessionCookie } from '@scia/contracts';
import { PageFailure, titleOfVideo } from '@scia/core';
import { z } from 'zod';
import { oneFileOf, PageError, type PageFormat } from './media-choice.ts';
import type { PageMedia, PagePost, PageReader } from './page-reader.ts';
import { readSitePage, refusalOfStatus } from './site-page.ts';

// The video of a post of LinkedIn (docs/adr/0042). To a program that says its name LinkedIn gives a
// page that holds the video's files, whole, and to one that says it is a browser, as yt-dlp does,
// most times a page without them, as seen on 30 December 2026.
const SITE = 'https://www.linkedin.com';
const POST = /^\/posts\/[^/]+-\d{10,20}-[\w-]{4}(?=\/?$)/;
const UPDATE = /^\/feed\/update\/(urn:li:(?:activity|ugcPost):\d{10,20})\/?$/;
// What LinkedIn answers to what it takes for a robot: a number of its own.
const DENIED = 999;

// The path of the post a link is of, on `www.linkedin.com`.
export function linkedInPostOf(link: string): string | undefined {
  if (!URL.canParse(link)) return undefined;
  const { protocol, hostname, pathname } = new URL(link);
  if (!/^https?:$/.test(protocol) || !/(?:^|\.)linkedin\.com$/.test(hostname)) return undefined;
  const urn = UPDATE.exec(pathname.replace(/%3A/gi, ':'))?.[1];
  return urn === undefined ? POST.exec(pathname)?.[0] : `/feed/update/${urn}`;
}

const CHARACTERS: Readonly<Record<string, string>> = {
  '&quot;': '"',
  '&#39;': "'",
  '&lt;': '<',
  '&gt;': '>',
  '&amp;': '&',
};
const asText = (written: string): string =>
  written.replace(/&(?:quot|#39|lt|gt|amp);/g, (each) => CHARACTERS[each] ?? each);

function between(text: string, before: string, after: string): string | undefined {
  const at = text.indexOf(before);
  if (at === -1) return undefined;
  const from = at + before.length;
  const end = text.indexOf(after, from);
  return end === -1 ? undefined : text.slice(from, end);
}

// What the post says, who wrote it and, at times, how many comments it has.
function titleIn(page: string): string | undefined {
  const title = asText(between(page, '<title>', '</title>') ?? '')
    .replace(/ \| [\d.,]+ comments?$/, '')
    .trim();
  return title === '' ? undefined : title;
}

const sourcesSchema = z.array(z.object({ src: z.string(), type: z.string() }));

// The first article is the post, its comments included: what follows is of others.
function formatsIn(page: string): PageFormat[] {
  const post = between(page, '<article', '</article>');
  if (post === undefined) throw new PageError(PageFailure.Unreadable, 'No post on the page.');
  const written = between(post, 'data-sources="', '"');
  if (written === undefined) {
    throw new PageError(PageFailure.VideoUnavailable, 'The post has no video.');
  }
  let sources: z.infer<typeof sourcesSchema>;
  try {
    sources = sourcesSchema.parse(JSON.parse(asText(written)));
  } catch {
    throw new PageError(PageFailure.Unreadable, 'The post names its files in another way.');
  }
  const formats = sources.flatMap(({ src, type }) => {
    const file = type === 'video/mp4' ? oneFileOf(src, 'mp4') : undefined;
    const height = /\/mp4-(\d{2,4})p-/.exec(src)?.[1];
    return file === undefined ? [] : [{ ...file, height: height === undefined ? null : +height }];
  });
  if (formats.length > 0) return formats;
  throw new PageError(PageFailure.FormatUnsupported, 'A post with no file Scia takes.');
}

function refusalOf({ status, redirected, url }: Response): PageError | undefined {
  // A post it shows to nobody signed out, and one that is not there: a page to join on.
  if (redirected && /^\/(?:signup|login|uas|authwall|checkpoint)\b/.test(new URL(url).pathname)) {
    return new PageError(PageFailure.SignIn, 'LinkedIn shows this to signed-in people.');
  }
  return status === DENIED
    ? new PageError(PageFailure.Robot, 'LinkedIn refused a program.')
    : refusalOfStatus(status);
}

export interface LinkedInOptions {
  readonly userAgent: string;
  // A host that answers as LinkedIn does, a spec's.
  readonly site?: string;
  readonly timeoutMs?: number;
}

// Reads the posts of LinkedIn, and leaves every other page to `others`.
export class LinkedInPosts implements PageReader {
  readonly #others: PageReader;
  readonly #options: LinkedInOptions;

  constructor(others: PageReader, options: LinkedInOptions) {
    this.#others = others;
    this.#options = options;
  }

  async read(
    url: string,
    signal: AbortSignal,
    session?: readonly SessionCookie[],
  ): Promise<PageMedia | PagePost | undefined> {
    const post = linkedInPostOf(url);
    if (post === undefined) return this.#others.read(url, signal, session);
    const page = await this.#page(post, signal);
    const title = titleIn(page);
    try {
      return { title, formats: formatsIn(page) };
    } catch (error) {
      if (error instanceof PageError) error.title = title;
      throw error;
    }
  }

  async readTitle(url: string, signal: AbortSignal): Promise<string | undefined> {
    const post = linkedInPostOf(url);
    if (post === undefined) return this.#others.readTitle(url, signal);
    return titleOfVideo(titleIn(await this.#page(post, signal)) ?? '');
  }

  #page(post: string, signal: AbortSignal): Promise<string> {
    const { site = SITE, userAgent, timeoutMs } = this.#options;
    return readSitePage(new URL(post, site), {
      headers: { 'user-agent': userAgent },
      redirect: 'follow',
      signal,
      timeoutMs,
      refusalOf,
    });
  }
}
