import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Click = (info: object, tab: object) => void;

describe('the service worker', () => {
  let badge = '2';
  let installed: () => void;
  let click: Click;
  const create = vi.fn();
  const nothing = { addListener: () => undefined };

  beforeEach(async () => {
    vi.useFakeTimers();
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
      webRequest: { onHeadersReceived: nothing, onBeforeRequest: nothing },
      tabs: { onRemoved: nothing },
      downloads: { onCreated: nothing },
      storage: {
        local: { get: async () => ({ token: 'code' }) },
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

  it('sends the picture of a link Scia cannot fetch', async () => {
    const fetchFn = vi.fn(async (_url: string, _init: RequestInit) => new Response(null));
    vi.stubGlobal('fetch', fetchFn);
    const srcUrl = 'https://a.test/x.png';
    click({ menuItemId: 'scia-download', linkUrl: 'mailto:a@b.example', srcUrl }, { id: 1 });
    await vi.waitFor(() => {
      expect(fetchFn.mock.calls[0]?.[1].body).toBe(JSON.stringify({ urls: [srcUrl] }));
    });
  });

  it('offers its menu only on what Scia can fetch', () => {
    installed();
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ targetUrlPatterns: ['http://*/*', 'https://*/*'] }),
    );
  });
});
