// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import html from '../static/options.html?raw';

const fetchFn = vi.fn<() => Promise<Response>>();
const result = () => document.getElementById('result')?.textContent ?? '';

async function open(token: string, status: number, chosen: object = {}): Promise<void> {
  fetchFn.mockImplementation(async () => new Response(null, { status }));
  vi.stubGlobal('fetch', fetchFn);
  vi.stubGlobal('chrome', { storage: { local: { get: async () => ({ token, ...chosen }) } } });
  document.body.innerHTML = new DOMParser().parseFromString(html, 'text/html').body.innerHTML;
  vi.resetModules();
  await import('./options.ts');
  await vi.waitFor(() => {
    expect(document.querySelector<HTMLInputElement>('#port')?.value).toBe('47821');
  });
}

describe('the options page', () => {
  it('says what the number on the icon counts (#767)', async () => {
    await open('code', 204);

    expect(document.querySelector('label:has(#count)')?.textContent.trim()).toBe(
      'Show how many videos and audio files a page has loaded on the icon',
    );
  });

  it('says as it opens how the saved code stands', async () => {
    await open('old', 401);
    await vi.waitFor(() => {
      expect(result()).toMatch(/does not recognize the pairing code/);
    });

    await open('code', 204);
    await vi.waitFor(() => {
      expect(result()).toMatch(/^Paired/);
    });
  });

  it('offers the browser’s downloads once paired, and turns them on at one press (#207)', async () => {
    const set = vi.fn(async (_settings: object) => undefined);
    const offer = () => document.querySelector<HTMLElement>('#offer')?.hidden;
    await open('old', 401);
    await vi.waitFor(() => {
      expect(result()).not.toBe('');
    });
    expect(offer()).toBe(true);

    await open('code', 204);
    await vi.waitFor(() => {
      expect(offer()).toBe(false);
    });
    vi.stubGlobal('chrome', { storage: { local: { get: async () => ({}), set } } });
    document.querySelector<HTMLButtonElement>('#take')?.click();

    expect(offer()).toBe(true);
    await vi.waitFor(() => {
      expect(set).toHaveBeenCalledWith({ interceptDownloads: true });
    });
    expect(document.activeElement?.id).toBe('intercept');
  });

  it('keeps each choice as it is changed, with no button to press (#743)', async () => {
    const set = vi.fn(async (_settings: object) => undefined);
    await open('code', 204);
    vi.stubGlobal('chrome', { storage: { local: { get: async () => ({}), set } } });
    const field = (id: string) => document.getElementById(id) as HTMLInputElement;
    const change = (id: string, to: string | boolean, event = 'change') => {
      if (typeof to === 'boolean') field(id).checked = to;
      else field(id).value = to;
      field(id).dispatchEvent(new Event(event));
      return set.mock.lastCall?.[0];
    };

    expect(field('which').hidden).toBe(true);
    expect(change('intercept', true)).toEqual({ interceptDownloads: true });
    expect(field('which').hidden).toBe(false);
    expect(change('size', '10485760')).toEqual({ takeFromBytes: 10 * 1024 * 1024 });
    const written = 'https://www.bank.example/in\nmail.example';
    expect(change('sites', written, 'input')).toEqual({
      keptSites: ['bank.example', 'mail.example'],
    });
    // Not rewritten under the person's fingers, but once they leave it.
    expect(field('sites').value).toBe(written);
    change('sites', written);
    expect(field('sites').value).toBe('bank.example\nmail.example');
    expect(change('search-over', '0')).toEqual({ searchOver: 0 });
    expect(change('search-over', 'never')).toEqual({ searchOver: null });
    expect(change('count', false)).toEqual({ countOnIcon: false });
  });

  it('shows what was chosen, and its defaults before (#743)', async () => {
    const shown = () =>
      ['size', 'sites', 'search-over'].map(
        (id) => (document.getElementById(id) as HTMLInputElement).value,
      );
    await open('', 204);
    expect(shown()).toEqual(['0', '', '6']);

    await open('', 204, { takeFromBytes: 1048576, keptSites: ['a.test'], searchOver: null });
    expect(shown()).toEqual(['1048576', 'a.test', 'never']);
  });

  it('says nothing before a code was ever saved', async () => {
    await open('', 401);
    // What a check says of no code is drawn within these turns: it asks nothing of Scia.
    for (let turn = 0; turn < 10; turn += 1) await Promise.resolve();

    expect(result()).toBe('');
  });
});
