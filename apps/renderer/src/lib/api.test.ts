import type { RowsActed } from '@scia/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from './api.ts';

describe('api — the calls by lists of rows', () => {
  const fetchSpy = vi.fn<typeof fetch>();

  beforeEach(() => {
    fetchSpy.mockResolvedValue(Response.json({ data: { count: 2 } }));
    vi.stubGlobal('fetch', fetchSpy);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    fetchSpy.mockReset();
  });

  const calls: readonly [string, (ids: readonly string[]) => Promise<RowsActed>, string][] = [
    ['pauseMany', (ids) => api.pauseMany(ids), '/api/v1/downloads/pause'],
    ['resumeMany', (ids) => api.resumeMany(ids), '/api/v1/downloads/resume'],
    ['retryMany', (ids) => api.retryMany(ids), '/api/v1/downloads/retry'],
    ['startMany', (ids) => api.startMany(ids), '/api/v1/downloads/start'],
    ['retryMagnets', (ids) => api.retryMagnets(ids), '/api/v1/magnets/retry'],
    ['removeMagnets', (ids) => api.removeMagnets(ids), '/api/v1/magnets/remove'],
    ['retryBundles', (ids) => api.retryBundles(ids), '/api/v1/bundles/retry'],
    ['removeBundles', (ids) => api.removeBundles(ids), '/api/v1/bundles/remove'],
  ];

  it.each(calls)('%s posts the ids to its path and reads the count', async (_, call, path) => {
    await expect(call(['a', 'b'])).resolves.toEqual({ count: 2 });

    expect(fetchSpy).toHaveBeenCalledOnce();
    const [url, init] = fetchSpy.mock.calls[0] ?? [];
    expect(url).toBe(path);
    expect(init?.method).toBe('POST');
    expect(typeof init?.body).toBe('string');
    expect(JSON.parse(init?.body as string)).toEqual({ ids: ['a', 'b'] });
  });
});

describe('api — one download taken off the list', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('is named in the address, whatever its id holds, and answers nothing', async () => {
    const fetchSpy = vi.fn<typeof fetch>(async () => new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchSpy);

    await expect(api.remove('a/b')).resolves.toBeUndefined();

    const [url, init] = fetchSpy.mock.calls[0] ?? [];
    expect(url).toBe('/api/v1/downloads/a%2Fb');
    expect(init?.method).toBe('DELETE');
  });
});

describe('api — a queued download started now (#492)', () => {
  const fetchSpy = vi.fn<typeof fetch>();

  beforeEach(() => {
    vi.stubGlobal('fetch', fetchSpy);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    fetchSpy.mockReset();
  });

  it('posts one download to its path and reads what went back', async () => {
    fetchSpy.mockResolvedValue(Response.json({ data: { count: 1, sentBack: ['b'] } }));

    await expect(api.startNow('a b')).resolves.toEqual({ count: 1, sentBack: ['b'] });

    const [url, init] = fetchSpy.mock.calls[0] ?? [];
    expect(url).toBe('/api/v1/downloads/a%20b/start-now');
    expect(init?.method).toBe('POST');
  });

  it('posts a list of ids and reads what went back', async () => {
    fetchSpy.mockResolvedValue(Response.json({ data: { count: 2, sentBack: [] } }));

    await expect(api.startNowMany(['a', 'b'])).resolves.toEqual({ count: 2, sentBack: [] });

    const [url, init] = fetchSpy.mock.calls[0] ?? [];
    expect(url).toBe('/api/v1/downloads/start-now');
    expect(JSON.parse(init?.body as string)).toEqual({ ids: ['a', 'b'] });
  });

  it('refuses an answer that does not say what went back', async () => {
    fetchSpy.mockResolvedValue(Response.json({ data: { count: 1 } }));

    await expect(api.startNowMany(['a'])).rejects.toThrow();
  });
});
