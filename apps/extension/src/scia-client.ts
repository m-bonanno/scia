import type { AddDownloads, AddMagnets, PageFolder, TakeDownload } from '@scia/contracts';
import { API_PREFIX } from '@scia/contracts/endpoint';
import { extensionTokenOf } from '@scia/contracts/pairing';

export interface Pairing {
  // The code the person pasted: it is sent nowhere, only the token made from it is.
  readonly token: string;
  readonly port: number;
}

export const SendOutcome = {
  Sent: 'sent',
  // No code saved yet: the person has to pair the extension first.
  NotPaired: 'not-paired',
  // Scia is closed, or listens on another port.
  Unreachable: 'unreachable',
  // Scia answered, and does not know the code.
  WrongCode: 'wrong-code',
  // Nothing to send that Scia can fetch: it takes http and https addresses.
  Unsupported: 'unsupported',
  // Scia answered, and refused for a reason that is not the code.
  Refused: 'refused',
} as const;
export type SendOutcome = (typeof SendOutcome)[keyof typeof SendOutcome];

export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

export function origin(port: number): string {
  return `http://127.0.0.1:${String(port)}`;
}

export function isHttp(url: string | undefined): url is string {
  return url !== undefined && /^https?:\/\//i.test(url);
}

// Scia says whether it is one it can hand to a service.
export function isMagnet(url: string | undefined): url is `magnet:${string}` {
  return url !== undefined && /^magnet:\?/i.test(url);
}

export async function authorized(pairing: Pairing): Promise<Record<string, string>> {
  const token = await extensionTokenOf(pairing.token);
  return { 'content-type': 'application/json', authorization: `Bearer ${token}` };
}

// `done` is what Scia answers when it did it. Another program on its port may answer any request with
// a page and a 200 (#730): that is Scia not running.
export function answered(response: Response, done: 201 | 204): SendOutcome {
  if (response.status === done) return SendOutcome.Sent;
  if (response.ok) return SendOutcome.Unreachable;
  return response.status === 401 ? SendOutcome.WrongCode : SendOutcome.Refused;
}

async function post(
  pairing: Pairing,
  route: string,
  body: object,
  fetchFn: Fetch,
): Promise<SendOutcome> {
  if (pairing.token === '') return SendOutcome.NotPaired;
  try {
    const response = await fetchFn(`${origin(pairing.port)}${API_PREFIX}${route}`, {
      method: 'POST',
      headers: await authorized(pairing),
      body: JSON.stringify(body),
    });
    return answered(response, 201);
  } catch {
    return SendOutcome.Unreachable;
  }
}

// Where links were: the page's address, and the folder of the page that several of its files go in.
export interface FromPage {
  readonly referrer?: string | undefined;
  readonly pageFolder?: PageFolder | undefined;
}

// Hands links to the desktop app.
export async function sendToScia(
  pairing: Pairing,
  urls: readonly string[],
  { referrer, pageFolder }: FromPage,
  fetchFn: Fetch = fetch,
): Promise<SendOutcome> {
  if (pairing.token === '') return SendOutcome.NotPaired;
  const links = urls.filter(isHttp);
  if (links.length === 0) return SendOutcome.Unsupported;
  const body = {
    urls: links,
    ...(isHttp(referrer) ? { referrer } : {}),
    ...(pageFolder === undefined ? {} : { pageFolder }),
  } satisfies AddDownloads;
  return post(pairing, '/downloads', body, fetchFn);
}

export async function sendMagnet(
  pairing: Pairing,
  magnet: string,
  fetchFn: Fetch = fetch,
): Promise<SendOutcome> {
  return post(pairing, '/magnets', { magnets: [magnet] } satisfies AddMagnets, fetchFn);
}

// Asks Scia to take the place of a download of the browser: refused when it cannot reach the file.
export async function takeByScia(pairing: Pairing, download: TakeDownload): Promise<SendOutcome> {
  return post(pairing, '/downloads/take', download, fetch);
}

// Whether Scia runs there and takes this code, without adding anything.
export async function checkPairing(pairing: Pairing, fetchFn: Fetch = fetch): Promise<SendOutcome> {
  if (pairing.token === '') return SendOutcome.NotPaired;
  try {
    const response = await fetchFn(`${origin(pairing.port)}${API_PREFIX}/extension/check`, {
      headers: await authorized(pairing),
    });
    return answered(response, 204);
  } catch {
    return SendOutcome.Unreachable;
  }
}

export const OUTCOME_TEXT: Readonly<Record<SendOutcome, string>> = {
  sent: 'Sent to Scia.',
  'not-paired': 'Pair the extension with Scia first.',
  unreachable: 'Scia is not running. Open it and try again.',
  'wrong-code': 'Scia does not recognize the pairing code. Paste it again.',
  unsupported: 'Scia downloads http and https links only.',
  refused: 'Scia refused the request.',
};

// Whether the way out is the options page, where the code is pasted.
export function needsPairing(outcome: SendOutcome): boolean {
  return outcome === SendOutcome.NotPaired || outcome === SendOutcome.WrongCode;
}
