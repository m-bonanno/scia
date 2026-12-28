// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import html from '../static/options.html?raw';

const fetchFn = vi.fn<() => Promise<Response>>();
const result = () => document.getElementById('result')?.textContent ?? '';

async function open(token: string, status: number): Promise<void> {
  fetchFn.mockImplementation(async () => new Response(null, { status }));
  vi.stubGlobal('fetch', fetchFn);
  vi.stubGlobal('chrome', { storage: { local: { get: async () => ({ token }) } } });
  document.body.innerHTML = new DOMParser().parseFromString(html, 'text/html').body.innerHTML;
  vi.resetModules();
  await import('./options.ts');
  await vi.waitFor(() => {
    expect(document.querySelector<HTMLInputElement>('#port')?.value).toBe('47821');
  });
}

describe('the options page', () => {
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

  it('says nothing before a code was ever saved', async () => {
    await open('', 401);
    // What a check says of no code is drawn within these turns: it asks nothing of Scia.
    for (let turn = 0; turn < 10; turn += 1) await Promise.resolve();

    expect(result()).toBe('');
  });
});
