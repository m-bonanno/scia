// @vitest-environment jsdom
import { signHeld } from '@scia/contracts/pairing';
import { SiteId } from '@scia/contracts/site-sessions';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import html from '../static/popup.html?raw';
import type { MediaItem } from './media.ts';
import type { PageLink } from './page-links.ts';

const showPresence = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock('./presence.ts', async (original) => ({ ...(await original<object>()), showPresence }));

const item = (name: string): MediaItem => ({
  url: `https://a.test/${name}`,
  kind: 'video',
  fileName: name,
  size: null,
});
const fetchFn = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
const openOptionsPage = vi.fn();
const request = vi.fn<() => Promise<boolean>>();
let jar: { name: string; value: string; domain: string }[] = [];
let handedOver: SiteId[] = [];
let mayReadCookies = true;
let posts: unknown;
let chosen: object = {};
const button = (name: string) =>
  [...document.querySelectorAll('button')].filter((one) => !one.hidden && one.textContent === name);
const sendMessage = vi.fn(async () => posts);
let links: PageLink[] | Promise<PageLink[]> = [];
const executeScript = vi.fn(async (_wanted: object) => [{ result: await links }]);
interface Body {
  readonly urls: string[];
  readonly pageFolder?: { readonly name: string; readonly press: string };
}
const bodies = () =>
  fetchFn.mock.calls.flatMap(([, init]) =>
    typeof init?.body === 'string' ? [JSON.parse(init.body) as Body] : [],
  );
const sent = () => bodies().map(({ urls }) => urls);
const folders = () => bodies().map(({ pageFolder }) => pageFolder?.name);

// Every row is in sight, unless a spec says otherwise.
let inSight = true;
class Seen {
  readonly run: (entries: object[], observer: Seen) => void;
  readonly disconnect = vi.fn();
  constructor(run: Seen['run']) {
    this.run = run;
  }
  observe(): void {
    this.run([{ isIntersecting: inSight }], this);
  }
}
const names = () =>
  [...document.querySelectorAll('#media li')]
    .filter((row) => !(row as HTMLElement).hidden)
    .map((row) => row.querySelector('.name')?.textContent);
const closed = () => document.getElementById('closed')?.hidden === false;
// Scia as it is open: it refuses an ask with no token.
const answersAgain = () => {
  fetchFn.mockImplementation(async (_url, init) => {
    const known = new Headers(init?.headers).has('authorization');
    return new Response(null, { status: known ? 204 : 401 });
  });
};
const status = () => document.getElementById('status')?.textContent;

async function open(
  media: readonly MediaItem[],
  status = 204,
  url = 'https://a.test/page',
  incognito = false,
  title = 'A trip to the lake',
): Promise<void> {
  fetchFn.mockImplementation(async (_url, init) => {
    if (status === 0) throw new TypeError('Failed to fetch');
    const added = init?.method === 'POST' && status === 204;
    return new Response(null, { status: added ? 201 : status });
  });
  vi.stubGlobal('fetch', fetchFn);
  vi.stubGlobal('IntersectionObserver', Seen);
  vi.stubGlobal('chrome', {
    runtime: { openOptionsPage },
    tabs: { query: async () => [{ id: 1, url, incognito, title }], sendMessage },
    permissions: { request },
    scripting: { executeScript },
    ...(mayReadCookies && { cookies: { getAll: async () => jar } }),
    storage: {
      local: {
        get: async () => ({ token: 'code', port: 47821, handedOver, ...chosen }),
        set: async () => undefined,
      },
      session: { get: async () => ({ 'media:1': media }) },
    },
  });
  document.body.innerHTML = new DOMParser().parseFromString(html, 'text/html').body.innerHTML;
  vi.resetModules();
  await import('./popup.ts');
  // Longer than a page is waited for.
  await vi.waitFor(
    () => {
      expect(document.getElementById('status')?.textContent).not.toBe('');
    },
    { timeout: 4000 },
  );
}

describe('the popup', () => {
  const timers = vi.spyOn(globalThis, 'setTimeout');
  // A popup is gone once closed: the one of a spec would go on looking for Scia in the next.
  afterEach(() => {
    for (const { value } of timers.mock.results) clearTimeout(value as number);
  });
  beforeEach(() => {
    vi.clearAllMocks();
    posts = [];
    links = [];
    inSight = true;
    chosen = {};
  });

  it('sends with "Download all" only the files not sent yet', async () => {
    await open([item('one.mp4'), item('two.mp4')]);

    button('Download')[0]!.click();
    await vi.waitFor(() => {
      expect(sent()).toEqual([['https://a.test/two.mp4']]);
      expect(document.getElementById('status')?.textContent).toBe('Sent to Scia.');
    });
    button('Download all')[0]!.click();
    await vi.waitFor(() => {
      expect(sent()).toEqual([['https://a.test/two.mp4'], ['https://a.test/one.mp4']]);
    });
    await vi.waitFor(() => {
      expect([...button('Download'), ...button('Download all')].every((one) => one.disabled)).toBe(
        true,
      );
    });
  });

  it('names a file after its page, with what tells it from the others', async () => {
    await open([{ ...item('AQMx0p0.mp4'), size: 3 * 1024 * 1024 }]);
    expect(names()).toEqual(['A trip to the lake']);
    expect(document.querySelector('.details')?.textContent).toBe(
      'Video · 3.0\u00a0MB · AQMx0p0.mp4',
    );

    await open([item('one.mp4'), item('two.mp4')]);
    expect(names()).toEqual(['1. A trip to the lake', '2. A trip to the lake']);

    await open([item('one.mp4')], 204, 'https://a.test/page', false, ' ');
    expect(names()).toEqual(['one.mp4']);
  });

  it('shows the picture of a video, never of a sound, nor in a private window', async () => {
    const pictures = () => [...document.querySelectorAll('video')].map((one) => one.src);
    await open([item('one.mp4'), { ...item('song.mp3'), kind: 'audio' }]);
    expect(pictures()).toEqual(['https://a.test/one.mp4#t=1']);

    await open([item('one.mp4')], 204, 'https://a.test/page', true);
    expect(pictures()).toEqual([]);
  });

  it('lets a long list be searched and filtered, and sends all that is shown', async () => {
    const some = ['a.mp4', 'b.mp4', 'c.mp4', 'd.mp4', 'e.mp4', 'f.mp4'].map(item);
    await open(some);
    expect(document.getElementById('narrow')?.hidden).toBe(true);

    await open([...some, { ...item('song.mp3'), kind: 'audio' }]);
    expect(document.getElementById('narrow')?.hidden).toBe(false);
    button('Audio')[0]!.click();
    expect(button('Audio')[0]!.ariaPressed).toBe('true');
    expect(button('All')[0]!.ariaPressed).toBe('false');
    expect(names()).toEqual(['1. A trip to the lake']);
    expect(status()).toBe('1 of 7 files on this page');

    button('All')[0]!.click();
    const search = document.getElementById('search') as HTMLInputElement;
    search.value = 'MP4';
    search.dispatchEvent(new Event('input'));
    expect(names()).toHaveLength(6);
    button('Download these')[0]!.click();
    await vi.waitFor(() => {
      expect(sent()).toHaveLength(1);
    });
    expect(sent()[0]).toHaveLength(6);
    expect(sent()[0]).not.toContain('https://a.test/song.mp3');
    await vi.waitFor(() => {
      expect(status()).toBe('Sent to Scia.');
    });
    // The sound is still to send, and is not among these.
    expect(button('Download these')[0]!.disabled).toBe(true);
    search.value = '';
    search.dispatchEvent(new Event('input'));
    expect(button('Download all')[0]!.disabled).toBe(false);

    search.value = 'nothing like it';
    search.dispatchEvent(new Event('input'));
    expect(names()).toEqual([]);
    expect(status()).toBe('0 of 7 files on this page');
  });

  describe('sending the files of a page together (#940)', () => {
    const three = ['a.mp4', 'b.mp4', 'c.mp4'].map(item);
    const pressAll = async (requests = 1, name = 'Download all') => {
      button(name)[0]!.click();
      await vi.waitFor(() => {
        expect(bodies()).toHaveLength(requests);
        expect(status()).toBe('Sent to Scia.');
      });
    };

    it('names their folder after the page', async () => {
      await open(three);
      await pressAll();

      expect(sent()[0]).toHaveLength(3);
      expect(bodies()[0]?.pageFolder).toEqual({
        name: 'A trip to the lake',
        press: expect.stringMatching(/^[\da-f]{8}-[\da-f-]{27}$/) as string,
      });
    });

    it('does so for those that a kind leaves, and in a private window', async () => {
      chosen = { searchOver: 0 };
      await open([...three, { ...item('song.mp3'), kind: 'audio' }], 204, undefined, true);
      button('Video')[0]!.click();
      await pressAll(1, 'Download these');

      expect(sent()[0]).toHaveLength(3);
      expect(sent()[0]).not.toContain('https://a.test/song.mp3');
      expect(folders()).toEqual(['A trip to the lake']);
    });

    it('names it after the site where the page has no title', async () => {
      await open(three, 204, 'https://a.test/a%20b/caf%C3%A9?t=1', false, 'a.test/a b/café?t=1');
      await pressAll();

      expect(folders()).toEqual(['a.test']);
    });

    it('asks for none for one file, by its button or the only one left', async () => {
      await open([item('a.mp4'), item('b.mp4')]);
      button('Download')[0]!.click();
      await vi.waitFor(() => {
        expect(status()).toBe('Sent to Scia.');
      });
      await pressAll(2);

      expect(folders()).toEqual([undefined, undefined]);
    });

    it('asks for none for the posts of a feed', async () => {
      posts = ['a', 'b'].map((name) => ({
        link: `https://i.redd.it/${name}.jpeg`,
        title: name,
        video: false,
      }));
      await open([], 204, 'https://www.reddit.com/');
      await pressAll();

      expect(sent()[0]).toHaveLength(2);
      expect(folders()).toEqual([undefined]);
    });

    it('names it for the files of a site of posts, where the popup lists them', async () => {
      await open(three, 204, 'https://www.instagram.com/stories/highlights/1/');
      await pressAll();

      expect(folders()).toEqual(['A trip to the lake']);
    });

    it('sends more than one request holds as one press', async () => {
      await open(Array.from({ length: 201 }, (_, at) => item(`${String(at)}.mp4`)));
      await pressAll(2);

      expect(sent().map((urls) => urls.length)).toEqual([200, 1]);
      expect(new Set(sent().flat()).size).toBe(201);
      const [first, second] = bodies();
      expect(first?.pageFolder).toBeDefined();
      expect(second?.pageFolder).toEqual(first?.pageFolder);
      expect(button('Download').every((one) => one.disabled)).toBe(true);
    });

    it('leaves to send again only what Scia did not take', async () => {
      await open(Array.from({ length: 201 }, (_, at) => item(`${String(at)}.mp4`)));
      fetchFn.mockImplementation(async (_url, init) => {
        const refused = init?.method === 'POST' && bodies().length > 1;
        return new Response(null, { status: refused ? 400 : 201 });
      });
      button('Download all')[0]!.click();
      await vi.waitFor(() => {
        expect(status()).toBe('Scia refused the request.');
      });

      const left = button('Download').flatMap((one, at) => (one.disabled ? [] : [at]));
      expect(left).toEqual([200]);
      fetchFn.mockImplementation(async () => new Response(null, { status: 201 }));
      await pressAll(3);
      expect(sent()[2]).toEqual(['https://a.test/0.mp4']);
      expect(folders()[2]).toBeUndefined();
    });
  });

  describe('the files the page links to (#767)', () => {
    const NOTHING =
      'No video or audio on this page. For a link, right-click it: “Download with Scia”.';
    const link = (name: string, ...pictures: string[]): PageLink => ({
      link: `https://a.test/${name}`,
      pictures: pictures.map((picture) => `https://a.test/${picture}`),
    });
    const details = () =>
      [...document.querySelectorAll('#media .details')].map((one) => one.textContent);
    const askedFor = (name: string) =>
      fetchFn.mock.calls.filter(([url]) => url === `https://a.test/${name}`);
    const drawn = () =>
      [...document.querySelectorAll('#media li')].map((row) => row.firstElementChild?.tagName);

    it('are listed after those it loaded, numbered on, and sent into its folder', async () => {
      links = [link('1.jpg', '1s.jpg'), link('one.mp4#t=30'), link('2.webm'), link('3.mp3')];
      await open([{ ...item('one.mp4'), size: 1024 * 1024 }]);
      await vi.waitFor(() => {
        expect(names()).toHaveLength(4);
      });

      expect(names()).toEqual([1, 2, 3, 4].map((at) => `${String(at)}. A trip to the lake`));
      expect(details()).toEqual([
        'Video · 1.0\u00a0MB · one.mp4',
        'Picture · 1.jpg',
        'Video · 2.webm',
        'Audio · 3.mp3',
      ]);
      expect(status()).toBe('4 files on this page');
      expect(document.querySelector('#media .name')).toHaveProperty(
        'title',
        '1. A trip to the lake',
      );
      expect(button('Download').map((one) => one.ariaLabel)[0]).toBe(
        'Download 1. A trip to the lake',
      );
      button('Download all')[0]!.click();
      await vi.waitFor(() => {
        expect(sent()).toEqual([
          ['one.mp4', '1.jpg', '2.webm', '3.mp3'].map((name) => `https://a.test/${name}`),
        ]);
      });
      expect(folders()).toEqual(['A trip to the lake']);
    });

    it('are read once, of the page itself, without waiting for it to end loading', async () => {
      links = [link('1.jpg')];
      await open([]);

      expect(names()).toEqual(['A trip to the lake']);
      expect(executeScript).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ target: { tabId: 1 }, injectImmediately: true }),
      );
      expect(executeScript.mock.calls[0]?.[0]).not.toHaveProperty('world');
    });

    it('are not waited for by those it loaded', async () => {
      links = new Promise(() => undefined);
      await open([item('one.mp4')]);

      expect(names()).toEqual(['A trip to the lake']);
      expect(status()).toBe('1 file on this page');
    });

    it.each([
      [[], NOTHING],
      [[item('one.mp4')], '1 file on this page'],
    ])('are none where the browser runs nothing in the page', async (media, said) => {
      executeScript.mockRejectedValueOnce(new Error('Cannot access a chrome:// URL'));
      await open(media);

      expect(names()).toHaveLength(media.length);
      expect(status()).toBe(said);
    });

    it('are said to be none after a while, and listed if the page answers later', async () => {
      let answer: (read: PageLink[]) => void = () => undefined;
      links = new Promise((resolve) => (answer = resolve));
      await open([]);
      expect(status()).toBe(NOTHING);
      expect(names()).toEqual([]);
      answer([link('1.jpg'), link('2.jpg')]);

      await vi.waitFor(() => {
        expect(names()).toHaveLength(2);
      });
      expect(status()).toBe('2 files on this page');
    });

    it('have the small picture of the page, asked without cookies once seen, never the file', async () => {
      const page = [link('1.jpg', '1s.jpg'), link('2.webm'), link('3.jpg', '3.jpg')];
      links = page;
      inSight = false;
      await open([]);
      expect(askedFor('1s.jpg')).toEqual([]);

      inSight = true;
      await open([]);
      expect(askedFor('1s.jpg')).toEqual([['https://a.test/1s.jpg', { credentials: 'omit' }]]);
      expect(drawn()).toEqual(['IMG', 'DIV', 'DIV']);
      expect(['1.jpg', '2.webm', '3.jpg'].flatMap(askedFor)).toEqual([]);

      fetchFn.mockClear();
      await open([], 204, undefined, true);
      expect(names()).toHaveLength(3);
      expect(askedFor('1s.jpg')).toEqual([]);
      expect(document.querySelector('#media .picture')).toBeNull();
    });

    it('can be told apart by their kind', async () => {
      chosen = { searchOver: 2 };
      links = [link('1.jpg'), link('2.jpg'), link('3.webm')];
      await open([]);
      expect(document.getElementById('narrow')?.hidden).toBe(false);
      button('Picture')[0]!.click();
      expect(status()).toBe('2 of 3 files on this page');

      button('Download these')[0]!.click();
      await vi.waitFor(() => {
        expect(sent()).toEqual([['https://a.test/1.jpg', 'https://a.test/2.jpg']]);
      });
    });

    it('are counted as the first ones where the page has more', async () => {
      const many = (count: number) =>
        Array.from({ length: count }, (_, at) => link(`${String(at)}.jpg`));
      links = many(1000);
      await open([]);
      expect(status()).toBe('1000 files on this page');

      links = many(1001);
      await open([]);
      expect(names()).toHaveLength(1000);
      expect(status()).toBe('The first 1000 files on this page');
      const search = document.getElementById('search') as HTMLInputElement;
      search.value = '99.jpg';
      search.dispatchEvent(new Event('input'));
      expect(status()).toBe('10 of the first 1000 files on this page');
    });

    it('have their buttons off while Scia is closed', async () => {
      links = [link('1.jpg'), link('2.jpg')];
      const off = () => button('Download').map((one) => one.disabled);
      await open([], 0);
      expect(off()).toEqual([true, true]);

      answersAgain();
      await vi.waitFor(
        () => {
          expect(off()).toEqual([false, false]);
        },
        { timeout: 4000 },
      );
    });

    it.each([
      'https://www.instagram.com/',
      'https://www.instagram.com/stories/highlights/1/',
      'https://www.reddit.com/',
    ])('are not read on a site of posts: %s', async (url) => {
      links = [link('1.jpg')];
      await open([], 204, url);

      expect(executeScript).not.toHaveBeenCalled();
      expect(names()).toEqual([]);
    });
  });

  it.each([
    [0, 1, true],
    [3, 3, false],
    [3, 4, true],
    [null, 9, false],
  ])(
    'shows the search as chosen: over %s, with %s files, %s (#743)',
    async (searchOver, files, seen) => {
      chosen = { searchOver };
      await open(Array.from({ length: files }, (_, at) => item(`${String(at)}.mp4`)));

      expect(document.getElementById('narrow')?.hidden).toBe(!seen);
    },
  );

  it('turns its buttons off while Scia is closed, and on by itself once it is open (#742)', async () => {
    const off = () => [...button('Download'), ...button('Download all')].map((one) => one.disabled);
    await open([item('one.mp4'), item('two.mp4')]);
    expect(closed()).toBe(false);
    fetchFn.mockRejectedValue(new TypeError('Failed to fetch'));

    button('Download')[0]!.click();
    await vi.waitFor(() => {
      expect(closed()).toBe(true);
    });
    expect(off()).toEqual([true, true, true]);
    expect(status()).toBe('2 files on this page');
    expect(showPresence).toHaveBeenLastCalledWith('unreachable');
    // Closed, or on another port: the port is in the options.
    expect(button('Open options')).toHaveLength(1);

    answersAgain();
    await vi.waitFor(
      () => {
        expect(closed()).toBe(false);
      },
      { timeout: 4000 },
    );
    // What it did not take is still to send.
    expect(off()).toEqual([false, false, false]);
    expect(button('Open options')).toHaveLength(0);
    expect(showPresence).toHaveBeenLastCalledWith('sent');
  });

  it('says nothing of an earlier send when the next finds Scia closed (#742)', async () => {
    await open([item('one.mp4'), item('two.mp4')]);
    button('Download')[0]!.click();
    await vi.waitFor(() => {
      expect(status()).toBe('Sent to Scia.');
    });
    fetchFn.mockRejectedValue(new TypeError('Failed to fetch'));
    button('Download')
      .find((one) => !one.disabled)!
      .click();
    await vi.waitFor(() => {
      expect(closed()).toBe(true);
    });

    expect(status()).toBe('2 files on this page');
  });

  it('gives a post’s button its focus back once Scia is open (#742)', async () => {
    await open([], 204, 'https://www.tiktok.com/@a/video/7300000000000000000');
    const post = document.getElementById('post') as HTMLButtonElement;
    fetchFn.mockRejectedValue(new TypeError('Failed to fetch'));
    post.focus();
    post.click();
    await vi.waitFor(() => {
      expect(closed()).toBe(true);
    });
    // As a browser does with a button turned off; jsdom leaves it the focus.
    post.blur();
    answersAgain();
    await vi.waitFor(
      () => {
        expect(document.activeElement).toBe(post);
      },
      { timeout: 4000 },
    );
  });

  it('lists what the page plays when it opens with Scia closed (#742)', async () => {
    fetchFn.mockReset();
    await open([item('one.mp4')], 0);

    expect(names()).toEqual(['A trip to the lake']);
    expect(status()).toBe('1 file on this page');
    expect(button('Download')[0]!.disabled).toBe(true);
    expect(closed()).toBe(true);
    expect(document.getElementById('closed')?.textContent).toBe('Scia is closed');
  });

  it.each([
    [401, 'Pair with Scia'],
    [404, 'Open options'],
  ])('leads to the options when what answers says %i', async (status, name) => {
    await open([item('one.mp4')], status);

    await vi.waitFor(() => {
      expect(button(name)).toHaveLength(1);
    });
    button(name)[0]!.click();
    expect(openOptionsPage).toHaveBeenCalledOnce();
  });

  describe('on a page of a site whose session Scia may use', () => {
    const LET = 'Let Scia use your Instagram account';
    const said = () => document.getElementById('account-text')?.textContent ?? '';
    const puts = () => fetchFn.mock.calls.filter(([, init]) => init?.method === 'PUT');

    async function onInstagram(held: SiteId[] = []): Promise<void> {
      await open([], 204, 'https://www.instagram.com/p/abc/');
      answerAsScia(held);
      vi.resetModules();
      document.body.innerHTML = new DOMParser().parseFromString(html, 'text/html').body.innerHTML;
      await import('./popup.ts');
      await vi.waitFor(() => {
        expect(said()).not.toBe('');
      });
    }
    function answerAsScia(held: SiteId[]): void {
      fetchFn.mockImplementation(async (url, init) => {
        const nonce = new URL(url).searchParams.get('nonce');
        if (init?.method === 'POST') return new Response(null, { status: 201 });
        if (nonce === null || init?.method === 'PUT') return new Response(null, { status: 204 });
        const what = { sites: held, number: 'n-1' };
        return Response.json({ data: { ...what, signature: await signHeld('code', nonce, what) } });
      });
    }

    beforeEach(() => {
      request.mockResolvedValue(true);
      handedOver = [];
      mayReadCookies = true;
      jar = [{ name: 'sessionid', value: 'made up', domain: '.instagram.com' }];
    });

    it('says what is sent and where, and hands it over at the press, not before', async () => {
      await onInstagram();
      expect(said()).toMatch(/sign-in.*on this computer.*may limit/);
      expect(request).not.toHaveBeenCalled();

      button(LET)[0]!.focus();
      button(LET)[0]!.click();

      await vi.waitFor(() => {
        expect(said()).toMatch(/^Sent. Scia can use your Instagram account/);
      });
      expect(request).toHaveBeenCalledExactlyOnceWith({ permissions: ['cookies'] });
      expect(puts()).toHaveLength(1);
      expect(button(LET)).toEqual([]);
      expect(document.activeElement).toBe(button('Sign-in sent')[0]);
      button('Sign-in sent')[0]!.click();
      expect(request).toHaveBeenCalledOnce();
    });

    it('offers the press again when the browser fails', async () => {
      request.mockRejectedValueOnce(new Error('No window.'));
      await onInstagram();
      button(LET)[0]!.click();
      await vi.waitFor(() => {
        expect(said()).toMatch(/did not let/);
      });
      expect(button(LET)[0]!.ariaDisabled).not.toBe('true');
    });

    it('sends nothing when the browser is not allowed to, or nobody is signed in', async () => {
      request.mockResolvedValueOnce(false);
      await onInstagram();

      button(LET)[0]!.click();
      await vi.waitFor(() => {
        expect(said()).toMatch(/did not let/);
      });
      jar = [];
      await vi.waitFor(() => {
        expect(button(LET)[0]!.ariaDisabled).toBe('false');
      });
      button(LET)[0]!.click();
      await vi.waitFor(() => {
        expect(said()).toBe('Sign in to Instagram in this browser first.');
      });
      expect(puts()).toEqual([]);
    });

    it('asks for nothing where each link renews the sign-in by itself (#686)', async () => {
      handedOver = [SiteId.Instagram];
      await onInstagram([SiteId.Instagram]);

      expect(said()).toMatch(
        /^Scia can use your Instagram account.*Each Instagram link you send from this browser renews/,
      );
      expect(document.getElementById('let')?.hidden).toBe(true);
    });

    it('offers a site handed over from here again once Scia has forgotten it', async () => {
      handedOver = [SiteId.Instagram];
      await onInstagram();

      expect(button(LET)).toHaveLength(1);
    });

    it('offers it where the browser no longer lets the extension read the sign-in', async () => {
      handedOver = [SiteId.Instagram];
      mayReadCookies = false;
      await onInstagram([SiteId.Instagram]);

      expect(button('Send this browser’s sign-in')).toHaveLength(1);
    });

    it('sends this browser’s at a press where Scia has one of another', async () => {
      await onInstagram([SiteId.Instagram]);

      expect(said()).toMatch(/^Scia can use your Instagram account.*not renewed from this browser/);
      button('Send this browser’s sign-in')[0]!.click();
      await vi.waitFor(() => {
        expect(said()).toMatch(/^Sent. Scia can use/);
      });
      await vi.waitFor(() => {
        expect(puts()).toHaveLength(1);
      });
      expect(request).toHaveBeenCalledOnce();
    });
  });

  it('offers the post of a site of posts, and none of the files its player loaded', async () => {
    await open([item('piece.mp4')], 204, 'https://www.instagram.com/p/abc/?img_index=2');

    expect(button('Download')).toEqual([]);
    button('Download this post')[0]!.click();
    await vi.waitFor(() => {
      expect(sent()).toEqual([['https://www.instagram.com/p/abc']]);
      expect(document.getElementById('status')?.textContent).toBe('Sent to Scia.');
    });
    expect(document.activeElement).toBe(button('Download this post')[0]);
  });

  it.each([
    ['someone/12/', 'someone/12', 'A story of Instagram', 'Download this story'],
    ['someone/', 'someone', 'Stories of Instagram', 'Download these stories'],
  ])('offers what the page of stories at %s shows', async (page, link, said, press) => {
    const stories = 'https://www.instagram.com/stories/';
    await open([item('piece.mp4')], 204, `${stories}${page}`);
    expect(document.getElementById('status')?.textContent).toBe(said);
    expect(button('Download')).toEqual([]);
    button(press)[0]!.click();
    await vi.waitFor(() => {
      expect(sent()).toEqual([[`${stories}${link}`]]);
    });
  });

  describe('in a feed (#687)', () => {
    const feed = 'https://www.reddit.com/';
    const post = (name: string) => ({
      link: `https://i.redd.it/${name.replaceAll(' ', '-')}.jpeg`,
      title: name,
      video: false,
      picture: `https://preview.test/${name}.jpeg`,
    });

    it('lists its posts by their titles, in the place of the pieces, and sends them', async () => {
      posts = [post('A train'), { ...post('b'), link: 'https://evil.test/' }, post('A lake')];
      await open([item('CMAF_AUDIO_128.mp4')], 204, feed);

      expect(names()).toEqual(['A train', 'A lake']);
      expect(status()).toBe('2 posts on this page');
      button('Download')[1]!.click();
      await vi.waitFor(() => {
        expect(sent()).toEqual([['https://i.redd.it/A-lake.jpeg']]);
      });
    });

    it('asks for a picture without the person’s cookies, and for none in a private window', async () => {
      const asked = () => fetchFn.mock.calls.filter(([url]) => url.startsWith('https://preview.'));
      posts = [post('train')];
      await open([], 204, feed, true);
      expect(names()).toEqual(['train']);
      expect(asked()).toEqual([]);

      await open([], 204, feed);
      expect(asked()).toEqual([['https://preview.test/train.jpeg', { credentials: 'omit' }]]);
    });

    it('lets a long list be searched, and offers no kinds', async () => {
      posts = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map(post);
      await open([], 204, feed);

      expect(document.getElementById('narrow')?.hidden).toBe(false);
      expect(document.getElementById('kinds')?.hidden).toBe(true);
    });

    it('says how to come to a post where the page’s script does not answer', async () => {
      sendMessage.mockRejectedValueOnce(new Error('Could not establish connection.'));
      await open([], 204, feed);

      expect(status()).toMatch(/^Open a post of Reddit/);
    });
  });

  it('lists no piece of a feed gathered before the extension knew the tab’s address', async () => {
    await open([item('piece.mp4')], 204, 'https://www.instagram.com/');

    expect(document.getElementById('status')?.textContent).toMatch(/^Open a post of Instagram/);
    expect(button('Download')).toEqual([]);
  });

  it('says how to come to a post where the page is of none', async () => {
    await open([], 204, 'https://www.instagram.com/');

    expect(document.getElementById('status')?.textContent).toMatch(/^Open a post of Instagram/);
    expect(button('Download this post')).toEqual([]);
  });

  it('offers no account in a private window', async () => {
    await open([], 204, 'https://www.instagram.com/p/abc/', true);

    expect(document.getElementById('account')?.hidden).toBe(true);
    expect(fetchFn.mock.calls.filter(([url]) => url.includes('nonce'))).toEqual([]);
  });

  it('offers no account on any other page', async () => {
    await open([]);

    expect(document.getElementById('account')?.hidden).toBe(true);
    expect(fetchFn.mock.calls.filter(([url]) => url.includes('nonce'))).toEqual([]);
  });
});
