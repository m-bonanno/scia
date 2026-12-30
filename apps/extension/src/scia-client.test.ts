import { extensionTokenOf } from '@scia/contracts/pairing';
import { describe, expect, it, vi } from 'vitest';
import {
  checkPairing,
  needsPairing,
  OUTCOME_TEXT,
  sendMagnet,
  SendOutcome,
  sendToScia,
} from './scia-client.ts';

const pairing = { token: 'code', port: 47821 };
const TOKEN = await extensionTokenOf(pairing.token);
type Fetch = (url: string, init?: RequestInit) => Promise<Response>;
const answering = (status: number) => vi.fn<Fetch>(async () => new Response(null, { status }));
// Another program on Scia's port, which answers any request with a page (#730).
const aWebPage = vi.fn<Fetch>(async () => new Response('<html></html>'));

describe('sendToScia', () => {
  it('posts the links to the app on this computer, with the token of the pairing code and the page', async () => {
    const fetchFn = vi.fn<Fetch>(async () => new Response('{}', { status: 201 }));

    const outcome = await sendToScia(
      pairing,
      ['https://example.com/a.zip'],
      { referrer: 'https://example.com/page' },
      fetchFn,
    );

    expect(outcome).toBe('sent');
    expect(fetchFn).toHaveBeenCalledWith('http://127.0.0.1:47821/api/v1/downloads', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${TOKEN}` },
      body: JSON.stringify({
        urls: ['https://example.com/a.zip'],
        referrer: 'https://example.com/page',
      }),
    });
  });

  it('names the folder of the page, where it is given one (#940)', async () => {
    const fetchFn = answering(201);
    const pageFolder = { name: 'A trip', press: 'b3f1c1b0-7d7e-4c52-9d3f-0a4c2a6f8e11' };
    const urls = ['https://a.test/1.jpg', 'https://a.test/2.jpg'];

    await sendToScia(pairing, urls, { referrer: 'https://a.test/', pageFolder }, fetchFn);

    expect(fetchFn.mock.calls[0]?.[1]?.body).toBe(
      JSON.stringify({ urls, referrer: 'https://a.test/', pageFolder }),
    );
  });

  it('sends only what the app can fetch, and no referrer that is not a web page', async () => {
    const fetchFn = vi.fn<Fetch>(async () => new Response('{}', { status: 201 }));

    await sendToScia(
      pairing,
      ['blob:https://example.com/1', 'https://example.com/a.zip', 'data:text/plain,x'],
      { referrer: 'chrome://newtab/' },
      fetchFn,
    );

    expect(fetchFn.mock.calls[0]?.[1]?.body).toBe(
      JSON.stringify({ urls: ['https://example.com/a.zip'] }),
    );
  });

  it('asks nothing of the app before the extension is paired, or with nothing it can fetch', async () => {
    const fetchFn = answering(201);

    expect(await sendToScia({ token: '', port: 47821 }, ['https://a.test/x'], {}, fetchFn)).toBe(
      'not-paired',
    );
    expect(await sendToScia(pairing, ['blob:https://a.test/1'], {}, fetchFn)).toBe('unsupported');
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('tells a closed app from one that does not know the code, and from one that refuses the links', async () => {
    const closed = vi.fn<Fetch>(async () => {
      throw new TypeError('Failed to fetch');
    });
    const send = (fetchFn: Fetch) => sendToScia(pairing, ['https://a.test/x'], {}, fetchFn);

    expect(await send(closed)).toBe('unreachable');
    expect(await send(answering(401))).toBe('wrong-code');
    expect(await send(answering(400))).toBe('refused');
    expect(await send(aWebPage)).toBe('unreachable');
  });
});

describe('magnets', () => {
  const MAGNET = `magnet:?xt=urn:btih:${'a'.repeat(40)}&dn=films`;

  it('go to Scia as magnets, never as links', async () => {
    const fetchFn = answering(201);

    expect(await sendMagnet(pairing, MAGNET, fetchFn)).toBe('sent');
    expect(fetchFn).toHaveBeenCalledExactlyOnceWith(
      'http://127.0.0.1:47821/api/v1/magnets',
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ magnets: [MAGNET] }) }),
    );
    expect(await sendMagnet({ ...pairing, token: '' }, MAGNET, fetchFn)).toBe('not-paired');
    expect(await sendMagnet(pairing, MAGNET, answering(400))).toBe('refused');
  });
});

describe('the pairing code', () => {
  it('is in no request: whoever listens in the place of Scia never reads it', async () => {
    const secret = { token: 'the-code-of-the-person', port: 47821 };
    const fetchFn = answering(204);

    await checkPairing(secret, fetchFn);
    await sendToScia(secret, ['https://a.test/x'], { referrer: 'https://a.test/' }, fetchFn);

    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(fetchFn.mock.calls)).not.toContain(secret.token);
  });
});

describe('what the person is told', () => {
  const outcomes = Object.values(SendOutcome);

  it('offers to pair only where pairing is the remedy', () => {
    expect(outcomes.filter(needsPairing)).toEqual(['not-paired', 'wrong-code']);
  });

  it('names the pairing only where pairing is the remedy', () => {
    for (const outcome of outcomes) {
      expect(/pair/i.test(OUTCOME_TEXT[outcome]), outcome).toBe(needsPairing(outcome));
    }
  });
});

describe('checkPairing', () => {
  it('says whether the app takes the code, without adding a download', async () => {
    const fetchFn = answering(204);

    expect(await checkPairing(pairing, fetchFn)).toBe('sent');
    expect(fetchFn).toHaveBeenCalledWith('http://127.0.0.1:47821/api/v1/extension/check', {
      headers: { 'content-type': 'application/json', authorization: `Bearer ${TOKEN}` },
    });
    expect(await checkPairing(pairing, answering(401))).toBe('wrong-code');
    expect(await checkPairing(pairing, answering(403))).toBe('refused');
    expect(await checkPairing(pairing, aWebPage)).toBe('unreachable');
  });
});
