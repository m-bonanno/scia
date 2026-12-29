import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { lookForScia, showPresence } from './presence.ts';

describe('the icon, while Scia is closed (#742)', () => {
  const setIcon = vi.fn(async (_icon: object) => undefined);
  const setTitle = vi.fn(async (_title: object) => undefined);
  const filters: string[] = [];
  const scia = vi.fn<(init?: RequestInit) => Promise<Response>>();
  let token = 'code';

  beforeEach(() => {
    vi.clearAllMocks();
    filters.length = 0;
    token = 'code';
    vi.stubGlobal('chrome', {
      action: { setIcon, setTitle },
      runtime: { getURL: (path: string) => `chrome-extension://scia/${path}` },
      storage: { local: { get: async () => ({ token }) } },
    });
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) =>
      url.startsWith('chrome-extension:') ? new Response('png') : scia(init),
    );
    vi.stubGlobal('createImageBitmap', async () => ({}));
    vi.stubGlobal(
      'OffscreenCanvas',
      class {
        readonly size: number;
        constructor(size: number) {
          this.size = size;
        }
        getContext() {
          return {
            set filter(how: string) {
              filters.push(how);
            },
            drawImage: () => undefined,
            getImageData: () => `grey ${String(this.size)}`,
          };
        }
      },
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('is grey, and says why, when nobody answers on the port', async () => {
    scia.mockRejectedValue(new TypeError('Failed to fetch'));

    await lookForScia();

    expect(setIcon).toHaveBeenCalledExactlyOnceWith({
      imageData: { 16: 'grey 16', 32: 'grey 32' },
    });
    expect(filters.every((how) => how.startsWith('grayscale(1)'))).toBe(true);
    expect(setTitle).toHaveBeenCalledExactlyOnceWith({ title: 'Scia is closed' });
  });

  it('is grey when what answers is another program', async () => {
    scia.mockResolvedValue(new Response('<html></html>'));

    await lookForScia();

    expect(setTitle).toHaveBeenCalledExactlyOnceWith({ title: 'Scia is closed' });
  });

  it('is itself when Scia answers, asked with no token', async () => {
    scia.mockResolvedValue(new Response(null, { status: 401 }));

    await lookForScia();

    expect(scia.mock.calls[0]?.[0]?.headers).toBeUndefined();
    expect(setIcon).toHaveBeenCalledExactlyOnceWith({
      path: { 16: 'icons/16x16.png', 32: 'icons/32x32.png' },
    });
    expect(setTitle).toHaveBeenCalledExactlyOnceWith({ title: 'Scia' });
  });

  it('is itself before a code is saved: whether Scia runs is not known', async () => {
    token = '';

    await lookForScia();

    expect(scia).not.toHaveBeenCalled();
    expect(setTitle).toHaveBeenCalledExactlyOnceWith({ title: 'Scia' });
  });

  it('shows what the last ask found, whichever answer comes last', async () => {
    let refuse: (why: Error) => void = () => undefined;
    scia.mockImplementationOnce(
      () =>
        new Promise((_done, failed) => {
          refuse = failed;
        }),
    );
    scia.mockResolvedValueOnce(new Response(null, { status: 401 }));
    const first = lookForScia();
    await vi.waitFor(() => {
      expect(scia).toHaveBeenCalledOnce();
    });
    await lookForScia();
    refuse(new TypeError('Failed to fetch'));
    await first;

    expect(setTitle).toHaveBeenCalledExactlyOnceWith({ title: 'Scia' });
  });

  it('is not turned grey by an ask older than a send Scia took', async () => {
    let refuse: (why: Error) => void = () => undefined;
    scia.mockImplementationOnce(
      () =>
        new Promise((_done, failed) => {
          refuse = failed;
        }),
    );
    const look = lookForScia();
    await vi.waitFor(() => {
      expect(scia).toHaveBeenCalledOnce();
    });
    await showPresence('sent');
    refuse(new TypeError('Failed to fetch'));
    await look;

    expect(setTitle).toHaveBeenCalledExactlyOnceWith({ title: 'Scia' });
  });

  it('is drawn from the outcome of a send, but of one nothing was asked for', async () => {
    await showPresence('unsupported');
    expect(setIcon).not.toHaveBeenCalled();

    await showPresence('unreachable');
    expect(setTitle).toHaveBeenCalledExactlyOnceWith({ title: 'Scia is closed' });
  });

  it('never turns grey after Scia answered, however long the grey one takes to draw', async () => {
    const grey = showPresence('unreachable');
    await showPresence('sent');
    await grey;

    expect(setTitle).toHaveBeenCalledExactlyOnceWith({ title: 'Scia' });
    expect(setIcon).toHaveBeenCalledOnce();
  });
});
