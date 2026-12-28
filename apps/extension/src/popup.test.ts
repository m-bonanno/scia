// @vitest-environment jsdom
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
const button = (name: string) =>
  [...document.querySelectorAll('button')].filter((one) => !one.hidden && one.textContent === name);
const sent = () =>
  fetchFn.mock.calls.flatMap(([, init]) =>
    typeof init?.body === 'string' ? [(JSON.parse(init.body) as { urls: string[] }).urls] : [],
  );

async function open(media: readonly MediaItem[], status = 204): Promise<void> {
  fetchFn.mockImplementation(async () => new Response(null, { status }));
  vi.stubGlobal('fetch', fetchFn);
  vi.stubGlobal('chrome', {
    runtime: { openOptionsPage },
    tabs: { query: async () => [{ id: 1, url: 'https://a.test/page' }] },
    storage: {
      local: { get: async () => ({ token: 'code', port: 47821 }) },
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
});
