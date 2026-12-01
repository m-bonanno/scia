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
