import { signHeld } from '@scia/contracts/pairing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import manifest from '../static/manifest.json' with { type: 'json' };

const showPresence = vi.hoisted(() => vi.fn(async () => undefined));
const lookForScia = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock('./presence.ts', () => ({ showPresence, lookForScia }));

type Click = (info: object, tab: object) => void;

describe('the service worker', () => {
  let badge = '2';
  const rings: Record<string, (what: never) => void> = {};
  const heard = (what: string) => ({
    addListener: (run: (what: never) => void) => {
      rings[what] = run;
    },
  });
  let alarm: object | undefined;
  const createAlarm = vi.fn(async (_name: string, _when: object) => undefined);
  let installed: () => void;
  let click: Click;
  let seen: (details: object) => void;
  let loads: (details: object) => void;
  let moved: (tabId: number, change: { url?: string }) => void;
  const sendMessage = vi.fn<() => Promise<unknown>>();
  const sent = vi.fn(async (_url: string, _init: RequestInit) => new Response(null));
  const create = vi.fn();
  const nothing = { addListener: () => undefined };
  let names: ((item: object, suggest: () => void) => unknown) | undefined;
  let changed: (changes: object) => void;
  let settings: object;
  const cancel = vi.fn(async (_id: number) => undefined);
  const erase = vi.fn(async (_query: object) => []);

  beforeEach(async () => {
    vi.useFakeTimers();
    settings = { token: 'code' };
    vi.stubGlobal('fetch', async () => new Response(null, { status: 201 }));
    vi.stubGlobal('chrome', {
      action: {
        getBadgeText: async () => badge,
        setBadgeText: async ({ text }: { text: string }) => {
          badge = text;
        },
        setBadgeBackgroundColor: async () => undefined,
      },
      runtime: { onInstalled: { addListener: (run: () => void) => (installed = run) } },
      contextMenus: { create, onClicked: { addListener: (run: Click) => (click = run) } },
      webRequest: {
        onHeadersReceived: { addListener: (run: typeof seen) => (seen = run) },
        onBeforeRequest: { addListener: (run: typeof loads) => (loads = run) },
      },
      alarms: { get: async () => alarm, create: createAlarm, onAlarm: heard('alarm') },
      windows: { WINDOW_ID_NONE: -1, onFocusChanged: heard('window') },
      tabs: {
        onActivated: heard('tab'),
        onRemoved: nothing,
        onUpdated: { addListener: (run: typeof moved) => (moved = run) },
        sendMessage,
        query: async () => [{ id: 1 }],
        get: async () => ({ url: 'https://www.instagram.com/' }),
      },
      downloads: {
        onDeterminingFilename: {
          addListener: (run: typeof names) => (names = run),
          removeListener: () => (names = undefined),
          hasListener: () => names !== undefined,
        },
        cancel,
        erase,
      },
      storage: {
        local: { get: async () => settings },
        onChanged: { addListener: (run: typeof changed) => (changed = run) },
        session: { get: async () => ({ 'media:1': [{}, {}] }) },
      },
    });
    vi.resetModules();
    await import('./background.ts');
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('looks for Scia as the person comes to a tab or a window, and every half a minute (#742)', async () => {
    await vi.waitFor(() => {
      expect(createAlarm).toHaveBeenLastCalledWith('look-for-scia', { periodInMinutes: 0.5 });
    });
    const looks = (what: string, told: unknown) => {
      lookForScia.mockClear();
      rings[what]?.(told as never);
      return lookForScia.mock.calls.length;
    };
    expect(looks('tab', { tabId: 1 })).toBe(1);
    expect(looks('window', 3)).toBe(1);
    // The person left the browser.
    expect(looks('window', -1)).toBe(0);
    expect(looks('alarm', { name: 'look-for-scia' })).toBe(1);

    // Already set: set again at each wake, it would never ring.
    createAlarm.mockClear();
    alarm = {};
    vi.resetModules();
    await import('./background.ts');
    await vi.advanceTimersByTimeAsync(1);
    expect(createAlarm).not.toHaveBeenCalled();
    alarm = undefined;
  });

  it('draws the icon as a send found Scia (#742)', async () => {
    vi.stubGlobal('fetch', async () => {
      throw new TypeError('Failed to fetch');
    });
    click({ menuItemId: 'scia-download', linkUrl: 'https://a.test/x' }, { id: 1 });
    await vi.waitFor(() => {
      expect(showPresence).toHaveBeenLastCalledWith('unreachable');
    });
  });

  it('gives the icon its number back after two sends in a row', async () => {
    const send = () => {
      click({ menuItemId: 'scia-download', linkUrl: 'https://a.test/x' }, { id: 1 });
    };
    send();
    await vi.waitFor(() => {
      expect(badge).toBe('✓');
    });
    badge = '';
    send();
    await vi.waitFor(() => {
      expect(badge).toBe('✓');
    });
    await vi.advanceTimersByTimeAsync(5000);
    expect(badge).toBe('2');
  });

  it('takes the number off the icon, and puts it back, as the person chooses (#743)', async () => {
    settings = { countOnIcon: false };
    changed({ countOnIcon: {} });
    await vi.waitFor(() => {
      expect(badge).toBe('');
    });
    settings = { countOnIcon: true };
    changed({ countOnIcon: {} });
    await vi.waitFor(() => {
      expect(badge).toBe('2');
    });
  });

  it('goes on to the other tabs when one was closed meanwhile (#743)', async () => {
    const written: number[] = [];
    vi.stubGlobal('chrome', {
      ...chrome,
      tabs: { ...chrome.tabs, query: async () => [{ id: 1 }, { id: 2 }] },
      action: {
        setBadgeBackgroundColor: async ({ tabId }: { tabId: number }) => {
          if (tabId === 1) throw new Error('No tab with id: 1.');
        },
        setBadgeText: async ({ tabId }: { tabId: number }) => {
          written.push(tabId);
        },
      },
    });
    changed({ countOnIcon: {} });
    await vi.waitFor(() => {
      expect(written).toEqual([2]);
    });
  });

  it('sends the picture of a link Scia cannot fetch', async () => {
    const fetchFn = vi.fn(async (_url: string, _init: RequestInit) => new Response(null));
    vi.stubGlobal('fetch', fetchFn);
    const srcUrl = 'https://a.test/x.png';
    click({ menuItemId: 'scia-download', linkUrl: 'mailto:a@b.example', srcUrl }, { id: 1 });
    await vi.waitFor(() => {
      expect(fetchFn.mock.calls[0]?.[1].body).toBe(JSON.stringify({ urls: [srcUrl] }));
    });
  });

  describe('on a magnet (#769)', () => {
    const MAGNET = `magnet:?xt=urn:btih:${'a'.repeat(40)}`;

    it('sends the magnet, also from the picture that stands for it', async () => {
      const fetchFn = vi.fn(async (_url: string, _init: RequestInit) =>
        Response.json({ data: [] }, { status: 201 }),
      );
      vi.stubGlobal('fetch', fetchFn);
      const srcUrl = 'https://a.test/magnet.png';
      click({ menuItemId: 'scia-download', linkUrl: MAGNET, srcUrl }, { id: 1 });
      await vi.waitFor(() => {
        expect(fetchFn).toHaveBeenCalledExactlyOnceWith(
          expect.stringMatching(/\/magnets$/),
          expect.objectContaining({ body: JSON.stringify({ magnets: [MAGNET] }) }),
        );
        expect(badge).toBe('✓');
      });
    });
  });

  it('empties a tab’s list when its address changes with no page loaded', async () => {
    const kept: Record<string, unknown> = {};
    vi.stubGlobal('chrome', {
      ...chrome,
      storage: {
        ...chrome.storage,
        session: {
          get: async () => kept,
          set: async (more: object) => Object.assign(kept, more),
          remove: async (key: string) => Reflect.deleteProperty(kept, key),
        },
      },
    });
    const movesTo = async (url: string) => {
      moved(1, { url });
      await vi.waitFor(() => {
        expect(kept['address:1']).toBe(url.split('#')[0]);
      });
      await vi.advanceTimersByTimeAsync(1);
    };
    kept['media:1'] = [{}, {}];

    await movesTo('https://a.test/one');
    await movesTo('https://a.test/one#comments');
    moved(1, {});
    expect(kept['media:1']).toHaveLength(2);

    await movesTo('https://a.test/two');
    expect(kept['media:1']).toBeUndefined();
    expect(badge).toBe('');

    // Loaded again: the browser tells no new address, and the next one is still another.
    kept['media:1'] = [{}, {}];
    loads({ tabId: 1, url: 'https://a.test/two' });
    await vi.waitFor(() => {
      expect(kept['media:1']).toBeUndefined();
    });
    kept['media:1'] = [{}, {}];
    await movesTo('https://a.test/three');
    expect(kept['media:1']).toBeUndefined();

    // A feed's player loads pieces; a highlight, which is no post, has them alone.
    const plays = async () => {
      seen({
        tabId: 1,
        url: 'https://cdn.test/a.mp4',
        method: 'GET',
        statusCode: 200,
        responseHeaders: [
          { name: 'content-type', value: 'video/mp4' },
          { name: 'content-length', value: '9000000' },
        ],
      });
      await vi.advanceTimersByTimeAsync(1);
    };
    await movesTo('https://www.instagram.com/');
    await plays();
    expect(kept['media:1']).toBeUndefined();
    expect(badge).toBe('');
    // A tab open since before the extension, whose address was never told.
    delete kept['address:1'];
    await plays();
    expect(kept['media:1']).toBeUndefined();
    await movesTo('https://www.instagram.com/stories/highlights/12/');
    await plays();
    expect(kept['media:1']).toHaveLength(1);
  });

  describe('with the downloads the browser starts (#207)', () => {
    const item = {
      id: 7,
      url: 'https://a.test/get',
      finalUrl: 'https://a.test/x.zip',
      referrer: 'https://a.test/',
      filename: 'The name of the page.zip',
      totalBytes: 5000,
      mime: 'application/zip',
      incognito: false,
    };
    const suggest = vi.fn();
    const settled = () => suggest.mock.calls.length + erase.mock.calls.length;
    const takes = () => sent.mock.calls.filter(([url]) => url.endsWith('/downloads/take'));
    // Which code whoever answers signs with: Scia's own, or one it does not know.
    const starts = async (status: number, more: object = {}, signedWith = 'code') => {
      sent.mockImplementation(async (url) => {
        if (status === 0) throw new TypeError('Failed to fetch');
        const nonce = new URL(url).searchParams.get('nonce');
        if (nonce === null) return new Response(null, { status });
        const said = { sites: [], number: 'n-1' };
        return Response.json({
          data: { ...said, signature: await signHeld(signedWith, nonce, said) },
        });
      });
      const before = settled();
      expect(names?.({ ...item, ...more }, suggest)).toBe(true);
      await vi.waitFor(() => {
        expect(settled()).toBe(before + 1);
      });
    };
    beforeEach(async () => {
      vi.clearAllMocks();
      vi.stubGlobal('fetch', sent);
      badge = '';
      settings = { token: 'code', interceptDownloads: true };
      changed({ interceptDownloads: {} });
      await vi.waitFor(() => {
        expect(names).toBeDefined();
      });
    });

    it('stops one once Scia has taken it, and the browser asks nobody where to save it', async () => {
      await starts(201);

      expect(JSON.parse(takes()[0]![1].body as string)).toEqual({
        url: item.finalUrl,
        referrer: item.referrer,
        totalBytes: 5000,
        fileName: 'The name of the page.zip',
      });
      expect(cancel).toHaveBeenCalledWith(7);
      expect(erase).toHaveBeenCalledWith({ id: 7, state: 'interrupted' });
      await vi.waitFor(() => {
        expect(badge).toBe('✓');
      });
      expect(suggest).not.toHaveBeenCalled();
    });

    it.each([
      { what: 'a file Scia cannot reach', status: 409, more: {} },
      { what: 'one that has no address to fetch', status: 201, more: { finalUrl: 'blob:x' } },
      { what: 'one whose size it does not know', status: 201, more: { totalBytes: -1 } },
      { what: 'one another extension started', status: 201, more: { byExtensionId: 'other' } },
    ])('leaves to the browser $what', async ({ status, more }) => {
      await starts(status, more);

      expect(suggest).toHaveBeenCalledTimes(1);
      expect(cancel).not.toHaveBeenCalled();
    });

    it('leaves every one to the browser when whoever answers in Scia’s place cannot show it is Scia (#730)', async () => {
      await starts(201, {}, 'another');

      expect(suggest).toHaveBeenCalledTimes(1);
      expect(cancel).not.toHaveBeenCalled();
      expect(takes()).toEqual([]);
    });

    it('leaves every one to the browser when whoever answers never does', async () => {
      const late = vi
        .spyOn(AbortSignal, 'timeout')
        .mockImplementation(() => AbortSignal.abort(new Error('Too late.')));
      sent.mockImplementation(async (_url, init) => {
        init.signal?.throwIfAborted();
        return new Promise<Response>(() => undefined);
      });
      names?.(item, suggest);
      await vi.waitFor(() => {
        expect(suggest).toHaveBeenCalledTimes(1);
      });
      expect(cancel).not.toHaveBeenCalled();
      late.mockRestore();
    });

    it('leaves to the browser a file under the size chosen, and what comes from a site it keeps (#743)', async () => {
      const chosen = { ...settings, takeFromBytes: 5001 };
      settings = chosen;
      await starts(201);
      settings = { ...chosen, takeFromBytes: 0, keptSites: ['bank.example'] };
      await starts(201, { referrer: 'https://my.bank.example/papers' });
      await starts(201, { finalUrl: 'https://bank.example/x.zip' });
      expect(suggest).toHaveBeenCalledTimes(3);
      expect(cancel).not.toHaveBeenCalled();

      settings = { ...chosen, takeFromBytes: 5000 };
      await starts(201);
      expect(cancel).toHaveBeenCalledOnce();
    });

    it('leaves every one to the browser with Scia closed', async () => {
      await starts(0);

      expect(suggest).toHaveBeenCalledTimes(1);
      expect(cancel).not.toHaveBeenCalled();
    });

    // Chrome forgets the names of other extensions' downloads while anyone listens.
    it('hears none while the person does not want it', async () => {
      settings = { token: 'code' };
      changed({ interceptDownloads: {} });

      await vi.waitFor(() => {
        expect(names).toBeUndefined();
      });
    });
  });

  it('offers its menu only on what Scia can fetch', () => {
    installed();
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ targetUrlPatterns: ['http://*/*', 'https://*/*'] }),
    );
  });

  describe('on a site of posts', () => {
    it('sends the file of a picture of Reddit, which another host keeps', async () => {
      sendMessage.mockResolvedValue('https://i.redd.it/two.jpeg');
      click({ menuItemId: 'scia-download', srcUrl }, { id: 1, url: 'https://www.reddit.com/' });
      await vi.waitFor(() => {
        expect(urls()).toEqual([['https://i.redd.it/two.jpeg']]);
      });
    });

    it('sends the story the page says it is of, not the piece under the pointer', async () => {
      const story = 'https://www.instagram.com/stories/someone/12';
      sendMessage.mockResolvedValue(story);
      click({ menuItemId: 'scia-download', srcUrl }, { id: 1, url: `${story}/` });
      await vi.waitFor(() => {
        expect(urls()).toEqual([[story]]);
      });
    });

    it('sends the story of the page when the page does not answer', async () => {
      sendMessage.mockRejectedValue(new Error('Receiving end does not exist.'));
      const url = 'https://www.instagram.com/stories/someone/12/';
      click({ menuItemId: 'scia-download', srcUrl }, { id: 1, url });
      await vi.waitFor(() => {
        expect(urls()).toEqual([['https://www.instagram.com/stories/someone/12']]);
      });
    });

    const tab = { id: 1, url: 'https://www.instagram.com/' };
    const POST = 'https://www.instagram.com/p/abc';
    const srcUrl = 'https://cdn.test/piece.mp4';
    const urls = () =>
      sent.mock.calls.map(
        ([, init]) => (JSON.parse(init.body as string) as { urls: string[] }).urls,
      );
    beforeEach(() => {
      vi.clearAllMocks();
      vi.stubGlobal('fetch', sent);
      badge = '';
    });

    it('offers its menu also where the browser sees neither a link nor a picture', () => {
      installed();
      const patterns = manifest.content_scripts[0]!.matches;
      expect(create).toHaveBeenCalledWith(
        expect.objectContaining({ contexts: ['page', 'video'], documentUrlPatterns: patterns }),
      );
    });

    it('sends the post that was right-clicked, never its video alone', async () => {
      sendMessage.mockResolvedValue(`${POST}/`);
      click({ menuItemId: 'scia-download-post' }, tab);
      click({ menuItemId: 'scia-download', srcUrl }, tab);
      await vi.waitFor(() => {
        expect(urls()).toEqual([[POST], [POST]]);
      });
    });

    it('sends the page’s own post when the page does not answer', async () => {
      sendMessage.mockRejectedValue(new Error('Receiving end does not exist.'));
      click({ menuItemId: 'scia-download-post' }, { id: 1, url: `${POST}/` });
      await vi.waitFor(() => {
        expect(urls()).toEqual([[POST]]);
      });
    });

    it('takes from the page the address of a post and nothing else, and says when there is none', async () => {
      sendMessage.mockResolvedValue('https://evil.test/p/abc');
      click({ menuItemId: 'scia-download-post' }, tab);
      await vi.waitFor(() => {
        expect(badge).toBe('!');
      });
      expect(sent).not.toHaveBeenCalled();
    });
  });
});
