// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import html from '../static/options.html?raw';

async function open(token: string, status: number): Promise<string> {
  vi.stubGlobal('fetch', async () => new Response(null, { status }));
  vi.stubGlobal('chrome', { storage: { local: { get: async () => ({ token }) } } });
  document.body.innerHTML = new DOMParser().parseFromString(html, 'text/html').body.innerHTML;
  vi.resetModules();
  await import('./options.ts');
  await vi.waitFor(() => {
    expect(document.querySelector<HTMLInputElement>('#port')?.value).toBe('47821');
  });
  // The answer to the check, were there one, is drawn within these turns.
  for (let turn = 0; turn < 10; turn += 1) await Promise.resolve();
  return document.getElementById('result')?.textContent ?? '';
}

describe('the options page', () => {
  it('says as it opens how the saved code stands', async () => {
    expect(await open('old', 401)).toMatch(/does not recognize the pairing code/);
    expect(await open('code', 204)).toMatch(/^Paired/);
  });

  it('says nothing before a code was ever saved', async () => {
    expect(await open('', 401)).toBe('');
  });
});
