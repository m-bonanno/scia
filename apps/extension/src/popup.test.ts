// @vitest-environment jsdom
import { signHeld } from '@scia/contracts/pairing';
import { SiteId } from '@scia/contracts/site-sessions';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import html from '../static/popup.html?raw';
import type { MediaItem } from './media.ts';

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
const button = (name: string) =>
  [...document.querySelectorAll('button')].filter((one) => !one.hidden && one.textContent === name);
const sent = () =>
  fetchFn.mock.calls.flatMap(([, init]) =>
    typeof init?.body === 'string' ? [(JSON.parse(init.body) as { urls: string[] }).urls] : [],
  );

async function open(
  media: readonly MediaItem[],
  status = 204,
  url = 'https://a.test/page',
  incognito = false,
): Promise<void> {
  fetchFn.mockImplementation(async () => new Response(null, { status }));
  vi.stubGlobal('fetch', fetchFn);
  vi.stubGlobal('chrome', {
    runtime: { openOptionsPage },
    tabs: { query: async () => [{ id: 1, url, incognito }] },
    permissions: { request },
    cookies: { getAll: async () => jar },
    storage: {
      local: { get: async () => ({ token: 'code', port: 47821 }), set: async () => undefined },
      session: { get: async () => ({ 'media:1': media }) },
    },
  });
  document.body.innerHTML = new DOMParser().parseFromString(html, 'text/html').body.innerHTML;
  vi.resetModules();
  await import('./popup.ts');
  await vi.waitFor(() => {
    expect(document.getElementById('status')?.textContent).not.toBe('');
  });
}

describe('the popup', () => {
  beforeEach(() => {
    vi.clearAllMocks();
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

  it('offers the files again after a send Scia did not take', async () => {
    await open([item('one.mp4'), item('two.mp4')]);
    fetchFn.mockRejectedValue(new TypeError('Failed to fetch'));

    button('Download all')[0]!.click();
    await vi.waitFor(() => {
      expect(document.getElementById('status')?.textContent).toMatch(/not running/);
    });
    expect([...button('Download'), ...button('Download all')].some((one) => one.disabled)).toBe(
      false,
    );
    // Closed, or on another port: the port is in the options.
    expect(button('Open options')).toHaveLength(1);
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
        if (nonce === null || init?.method === 'PUT') return new Response(null, { status: 204 });
        const what = { sites: held, number: 'n-1' };
        return Response.json({ data: { ...what, signature: await signHeld('code', nonce, what) } });
      });
    }

    beforeEach(() => {
      request.mockResolvedValue(true);
      jar = [{ name: 'sessionid', value: 'made up', domain: '.instagram.com' }];
    });

    it('says what is sent and where, and hands it over at the press, not before', async () => {
      await onInstagram();
      expect(said()).toMatch(/sign-in.*on this computer.*may limit/);
      expect(request).not.toHaveBeenCalled();

      button(LET)[0]!.click();

      await vi.waitFor(() => {
        expect(said()).toMatch(/^Scia can use your Instagram account/);
      });
      expect(request).toHaveBeenCalledExactlyOnceWith({ permissions: ['cookies'] });
      expect(puts()).toHaveLength(1);
      expect(button(LET)).toEqual([]);
      expect(document.activeElement).toBe(button('Send the sign-in again')[0]);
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
        expect(button(LET)[0]!.disabled).toBe(false);
      });
      button(LET)[0]!.click();
      await vi.waitFor(() => {
        expect(said()).toBe('Sign in to Instagram in this browser first.');
      });
      expect(puts()).toEqual([]);
    });

    it('says that Scia has it already, and sends it again at a press', async () => {
      await onInstagram([SiteId.Instagram]);

      expect(said()).toMatch(/^Scia can use your Instagram account/);
      button('Send the sign-in again')[0]!.click();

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

  it('says how to come to a post where the page is of none', async () => {
    await open([], 204, 'https://www.instagram.com/');

    expect(document.getElementById('status')?.textContent).toMatch(/^Open a post of Instagram/);
    expect(button('Download this post')).toEqual([]);
  });

  it('offers no account in a private window', async () => {
    await open([], 204, 'https://www.instagram.com/p/abc/', true);

    expect(document.getElementById('account')?.hidden).toBe(true);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('offers no account on any other page', async () => {
    await open([]);

    expect(document.getElementById('account')?.hidden).toBe(true);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });
});
