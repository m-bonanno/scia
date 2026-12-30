import { extensionTokenOf, openSealed, type SealedFor, signHeld } from '@scia/contracts/pairing';
import { SessionIntent, SiteId } from '@scia/contracts/site-sessions';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { handOver, heldByScia, sendLinks } from './session.ts';

const pairing = { token: 'the-code-of-the-person', port: 47821 };
const { Press, Renew } = SessionIntent;
// Made up: no account anywhere has it.
const SECRET = 'spec-session-value';

function cookie(name: string, domain: string, value = SECRET): chrome.cookies.Cookie {
  return {
    name,
    value,
    domain,
    path: '/',
    secure: true,
    httpOnly: true,
    hostOnly: false,
    session: true,
    sameSite: 'lax',
    storeId: '0',
  };
}

describe('the session of a site, handed to Scia', () => {
  let held: SiteId[];
  let jar: chrome.cookies.Cookie[];
  let status: number;
  // What signs the answer: Scia's code, but for a program in its place.
  let signedWith: string;
  let received: { url: string; body: string }[];
  // What this browser keeps for the extension.
  let kept: Record<string, unknown>;

  const cookies = vi.fn(async ({ domain }: { domain: string }) =>
    jar.filter((each) => `.${each.domain.replace(/^\./, '')}`.endsWith(`.${domain}`)),
  );
  // Scia, or who listens in its place: it hears all that is sent.
  const fetchFn = vi.fn(async (url: string, init?: RequestInit) => {
    received.push({ url, body: typeof init?.body === 'string' ? init.body : '' });
    if (init?.method !== undefined) {
      const added = init.method === 'POST' && status === 204;
      return new Response(null, { status: added ? 201 : status });
    }
    const nonce = new URL(url).searchParams.get('nonce') ?? '';
    const said = { sites: held, number: 'n-1' };
    const signature = await signHeld(signedWith, nonce, said);
    return Response.json({ data: { ...said, signature } });
  });
  const browser = { fetch: fetchFn, cookies };
  const put = () => received.filter(({ url }) => url.endsWith('/extension/sessions'));
  const opened = async () => {
    const { sealed, ...about } = JSON.parse(put()[0]?.body ?? '{}') as SealedFor & {
      sealed: string;
    };
    return JSON.parse((await openSealed(pairing.token, about, sealed)) ?? 'null') as {
      name: string;
    }[];
  };

  beforeEach(() => {
    vi.clearAllMocks();
    held = [];
    jar = [cookie('sessionid', '.instagram.com'), cookie('csrftoken', '.instagram.com')];
    status = 204;
    signedWith = pairing.token;
    received = [];
    kept = {};
    vi.stubGlobal('chrome', {
      storage: {
        local: {
          get: async () => kept,
          set: async (more: object) => {
            Object.assign(kept, more);
          },
        },
      },
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('is sealed, and only Scia opens it', async () => {
    expect(await handOver(pairing, SiteId.Instagram, Press, browser)).toBe('handed');

    expect((await opened()).map(({ name }) => name)).toEqual(['sessionid', 'csrftoken']);
    expect(JSON.stringify(received)).not.toContain(SECRET);
    expect(JSON.stringify(fetchFn.mock.calls)).not.toContain(pairing.token);
    expect(fetchFn.mock.calls[0]?.[1]?.headers).toMatchObject({
      authorization: `Bearer ${await extensionTokenOf(pairing.token)}`,
    });
  });

  it('holds the cookies of that site alone, and asks the browser for no other’s', async () => {
    jar.push(cookie('sessionid', '.tiktok.com'), cookie('xs', '.facebook.com'));
    cookies.mockResolvedValueOnce(jar);

    await handOver(pairing, SiteId.Instagram, Press, browser);

    expect(cookies.mock.calls).toEqual([[{ domain: 'instagram.com' }]]);
    expect(await opened()).toHaveLength(2);
  });

  it('is of both of X’s names', async () => {
    jar = [cookie('auth_token', '.x.com'), cookie('ct0', '.twitter.com')];

    expect(await handOver(pairing, SiteId.X, Press, browser)).toBe('handed');
    expect(await opened()).toHaveLength(2);
  });

  it('leaves out a cookie Scia would refuse the whole session for', async () => {
    jar.push(cookie('odd', '.instagram.com', 'a\tb'));

    await handOver(pairing, SiteId.Instagram, Press, browser);

    expect(await opened()).toHaveLength(2);
  });

  it('is not sent when nobody is signed in', async () => {
    jar = [cookie('csrftoken', '.instagram.com'), cookie('sessionid', '.instagram.com', '')];

    expect(await handOver(pairing, SiteId.Instagram, Press, browser)).toBe('signed-out');
    expect(put()).toEqual([]);
  });

  it('is not even read for a program in Scia’s place, which cannot sign', async () => {
    signedWith = 'another code';

    expect(await handOver(pairing, SiteId.Instagram, Press, browser)).toBe('not-scia');
    expect(await heldByScia(pairing, browser)).toBeUndefined();
    expect(cookies).not.toHaveBeenCalled();
  });

  it.each([
    ['nothing', async () => new Response(null, { status: 204 })],
    ['what is no list', async () => Response.json({ data: { sites: 'instagram' } })],
    ['no JSON', async () => new Response('<html>')],
    ['a refusal', async () => new Response(null, { status: 401 })],
    ['a closed port', () => Promise.reject(new TypeError('Failed to fetch'))],
  ])('is not read after %s', async (_what, answer) => {
    fetchFn.mockImplementationOnce(answer);

    expect(await handOver(pairing, SiteId.Instagram, Press, browser)).toBe('not-scia');
    expect(cookies).not.toHaveBeenCalled();
  });

  it('says that the system would not keep it, or that Scia refused', async () => {
    status = 500;
    expect(await handOver(pairing, SiteId.Instagram, Press, browser)).toBe('not-kept');
    status = 409;
    expect(await handOver(pairing, SiteId.Instagram, Press, browser)).toBe('refused');
  });

  describe('with a link', () => {
    const LINK = 'https://www.instagram.com/p/abc/';
    const paths = () => received.map(({ url }) => new URL(url).pathname.replace('/api/v1', ''));

    beforeEach(() => {
      kept.handedOver = [SiteId.Instagram];
    });

    it('is brought up to date before the link, for a site Scia holds', async () => {
      held = [SiteId.Instagram];

      expect(await sendLinks(pairing, [LINK, LINK], {}, browser)).toBe('sent');

      expect(paths()).toEqual(['/extension/sessions', '/extension/sessions', '/downloads']);
      expect(put()[0]?.body).toContain(`"intent":"${Renew}"`);
    });

    it('is not read for a site Scia does not hold', async () => {
      held = [SiteId.X];

      await sendLinks(pairing, [LINK], {}, browser);

      expect(cookies).not.toHaveBeenCalled();
      expect(paths()).toEqual(['/extension/sessions', '/downloads']);

      // Handed over since from another browser: this one's account does not take its place.
      held = [SiteId.Instagram];
      received = [];
      await sendLinks(pairing, [LINK], {}, browser);
      expect(paths()).toEqual(['/downloads']);
    });

    it('is this browser’s own to renew only after a press here', async () => {
      kept = {};
      held = [SiteId.Instagram];
      await sendLinks(pairing, [LINK], {}, browser);
      expect(cookies).not.toHaveBeenCalled();

      await handOver(pairing, SiteId.Instagram, Press, browser);
      received = [];
      await sendLinks(pairing, [LINK], {}, browser);
      expect(paths()).toEqual(['/extension/sessions', '/extension/sessions', '/downloads']);
    });

    it('is given up when Scia is slow to answer, and the link goes', async () => {
      const stop = new AbortController();
      const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(stop.signal);
      fetchFn.mockImplementationOnce(
        async (_url, init) =>
          new Promise<Response>((_, reject) => {
            init?.signal?.addEventListener('abort', () => {
              reject(new DOMException('Too late.', 'TimeoutError'));
            });
            stop.abort();
          }),
      );

      expect(await sendLinks(pairing, [LINK], {}, browser)).toBe('sent');
      expect(cookies).not.toHaveBeenCalled();
      timeout.mockRestore();
    });

    it('is not asked about for any other link, nor before the browser may read cookies', async () => {
      held = [SiteId.Instagram];
      await sendLinks(pairing, ['https://a.test/x.zip'], {}, browser);
      await sendLinks(pairing, [LINK], {}, { fetch: fetchFn, cookies: undefined });

      expect(paths()).toEqual(['/downloads', '/downloads']);
    });

    it('leaves the page and its folder with the links (#940)', async () => {
      held = [SiteId.Instagram];
      const from = {
        referrer: 'https://www.instagram.com/',
        pageFolder: { name: 'A trip', press: 'b3f1c1b0-7d7e-4c52-9d3f-0a4c2a6f8e11' },
      };

      await sendLinks(pairing, [LINK, LINK], from, browser);

      expect(JSON.parse(received.at(-1)!.body)).toEqual({ urls: [LINK, LINK], ...from });
    });

    it('never stops the link', async () => {
      held = [SiteId.Instagram];
      cookies.mockRejectedValueOnce(new Error('The browser refuses.'));

      expect(await sendLinks(pairing, [LINK], {}, browser)).toBe('sent');
      signedWith = 'another code';
      expect(await sendLinks(pairing, [LINK], {}, browser)).toBe('sent');
    });
  });
});
