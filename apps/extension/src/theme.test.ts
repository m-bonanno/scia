// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { wearLastTheme, wearThemeOfScia } from './theme.ts';

const pairing = { token: 'code', port: 47821 };
const worn = () => document.documentElement.dataset.theme;
const answers = (answer: () => Response) => {
  const fetchFn = vi.fn(async (_url: string, _init?: RequestInit) => answer());
  vi.stubGlobal('fetch', fetchFn);
  return fetchFn;
};

describe('the theme chosen in Scia (#747)', () => {
  beforeEach(() => {
    localStorage.clear();
    delete document.documentElement.dataset.theme;
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('is worn, and worn again at the next opening before Scia is asked', async () => {
    const fetchFn = answers(() => Response.json({ data: { theme: 'ice' } }));
    await wearThemeOfScia(pairing);
    expect(fetchFn.mock.calls[0]?.[0]).toBe('http://127.0.0.1:47821/api/v1/extension/theme');
    expect(worn()).toBe('ice');

    delete document.documentElement.dataset.theme;
    wearLastTheme();
    expect(worn()).toBe('ice');
  });

  it.each([
    ['is closed', () => Promise.reject(new TypeError('Failed to fetch')) as unknown as Response],
    ['is older than the question', () => new Response(null, { status: 403 })],
    ['is another program', () => new Response('<html></html>')],
    ['names no theme there is', () => Response.json({ data: { theme: 'x"] { }' } })],
    ['says nothing', () => Response.json(null)],
  ])('stays the last one when what answers %s', async (_what, answer) => {
    localStorage.setItem('theme', 'brick');
    wearLastTheme();
    answers(answer);

    await wearThemeOfScia(pairing);

    expect(worn()).toBe('brick');
    expect(localStorage.getItem('theme')).toBe('brick');
  });

  it('is the default one before any was known', () => {
    wearLastTheme();

    expect(worn()).toBeUndefined();
  });
});
