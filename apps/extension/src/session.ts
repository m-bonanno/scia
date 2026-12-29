import { API_PREFIX } from '@scia/contracts/endpoint';
import { type Held, isSignedHeld, sealFor } from '@scia/contracts/pairing';
import type { SiteId } from '@scia/contracts/site-sessions';
import {
  cookieHostsOf,
  isOfSite,
  isSiteId,
  SessionIntent,
  siteOfLink,
} from '@scia/contracts/site-sessions';
import type { SealedSession, SessionCookie } from '@scia/contracts';
import {
  answered,
  authorized,
  type Fetch,
  origin,
  type Pairing,
  SendOutcome,
  sendToScia,
} from './scia-client.ts';
import { handedSites, rememberHanded } from './storage.ts';

// A link does not wait longer than this for a session to be brought up to date.
const RENEW_LIMIT_MS = 5000;

export const SessionOutcome = {
  Handed: 'handed',
  // Nobody is signed in on the site in this browser.
  SignedOut: 'signed-out',
  // A renewal of a site Scia does not hold: no cookie was read.
  NotHeld: 'not-held',
  // The system would not keep it.
  NotKept: 'not-kept',
  // Whoever answered did not show it is Scia, or no one did: no cookie was read.
  NotScia: 'not-scia',
  Refused: 'refused',
} as const;
export type SessionOutcome = (typeof SessionOutcome)[keyof typeof SessionOutcome];

// The cookies a signed-in person has on each site, all of them.
const SIGNED_IN: Readonly<Record<SiteId, readonly string[]>> = {
  instagram: ['sessionid'],
  tiktok: ['sessionid'],
  facebook: ['c_user', 'xs'],
  x: ['auth_token'],
};

type ReadCookies = (filter: { domain: string }) => Promise<chrome.cookies.Cookie[]>;

export interface Browser {
  readonly fetch: Fetch;
  // Undefined until the person let the extension read cookies.
  readonly cookies: ReadCookies | undefined;
}

// Read at each use: the browser adds the API once the permission is given.
function thisBrowser(): Browser {
  const api = (chrome as { cookies?: typeof chrome.cookies }).cookies;
  return {
    fetch: (url, init) => fetch(url, init),
    cookies: api && ((filter) => api.getAll(filter)),
  };
}

// Undefined when nobody is signed in there. Only the site's own hosts are asked for, and what
// comes back is looked at again.
async function sessionOf(
  site: SiteId,
  read: ReadCookies,
): Promise<readonly SessionCookie[] | undefined> {
  const found = await Promise.all(cookieHostsOf(site).map((domain) => read({ domain })));
  const cookies = found
    .flat()
    .filter(({ domain, name }) => isOfSite(site, domain) && name !== '')
    // Scia refuses a session whole for one of these: a browser takes a tab in a value.
    .filter(({ name, value, path }) => !/\p{Cc}/u.test(name + value + path))
    .map(({ name, value, domain, path, secure, httpOnly, hostOnly, expirationDate }) => ({
      name,
      value,
      domain,
      path,
      secure,
      httpOnly,
      hostOnly,
      expires: expirationDate ?? null,
    }));
  const has = (name: string) => cookies.some((each) => each.name === name && each.value !== '');
  return SIGNED_IN[site].every(has) ? cookies : undefined;
}

function heldIn(answer: unknown): (Held & { signature: string }) | undefined {
  const { sites, number, signature } =
    (answer as { data?: Record<string, unknown> } | null)?.data ?? {};
  return Array.isArray(sites) &&
    sites.every(isSiteId) &&
    typeof number === 'string' &&
    typeof signature === 'string'
    ? { sites, number, signature }
    : undefined;
}

// Whether whoever listens on the port is Scia: what it says is signed with the pairing code.
export async function isScia(pairing: Pairing): Promise<boolean> {
  const signal = AbortSignal.timeout(RENEW_LIMIT_MS);
  const inTime: Fetch = (url, init) => fetch(url, { ...init, signal });
  return (await heldByScia(pairing, { fetch: inTime })) !== undefined;
}

// Which sites Scia holds, and the number for the next session. Undefined for an answer Scia did not
// sign: another program may listen on its port (docs/adr/0034).
export async function heldByScia(
  pairing: Pairing,
  { fetch }: Pick<Browser, 'fetch'> = thisBrowser(),
): Promise<Held | undefined> {
  const nonce = crypto.randomUUID();
  try {
    const response = await fetch(
      `${origin(pairing.port)}${API_PREFIX}/extension/sessions?nonce=${nonce}`,
      { headers: await authorized(pairing) },
    );
    const held = response.ok ? heldIn(await response.json()) : undefined;
    if (held === undefined) return undefined;
    const { signature, ...said } = held;
    return (await isSignedHeld(pairing.token, nonce, said, signature)) ? said : undefined;
  } catch {
    return undefined;
  }
}

// Hands Scia the session of a site, sealed. No cookie is read before Scia showed it is Scia.
export async function handOver(
  pairing: Pairing,
  site: SiteId,
  intent: SessionIntent,
  browser: Browser = thisBrowser(),
): Promise<SessionOutcome> {
  const held = await heldByScia(pairing, browser);
  if (held === undefined) return SessionOutcome.NotScia;
  if (intent === SessionIntent.Renew && !held.sites.includes(site)) {
    // Forgotten in Scia: only a press hands it over again.
    await rememberHanded(site, false);
    return SessionOutcome.NotHeld;
  }
  if (browser.cookies === undefined) return SessionOutcome.Refused;
  try {
    const cookies = await sessionOf(site, browser.cookies);
    if (cookies === undefined) return SessionOutcome.SignedOut;
    const about = { site, intent, number: held.number };
    const sealed = await sealFor(pairing.token, about, JSON.stringify(cookies));
    const response = await browser.fetch(
      `${origin(pairing.port)}${API_PREFIX}/extension/sessions`,
      {
        method: 'PUT',
        headers: await authorized(pairing),
        body: JSON.stringify({ ...about, sealed } satisfies SealedSession),
      },
    );
    if (answered(response, 204) === SendOutcome.Sent) {
      await rememberHanded(site, true);
      return SessionOutcome.Handed;
    }
    return response.status === 500 ? SessionOutcome.NotKept : SessionOutcome.Refused;
  } catch {
    return SessionOutcome.Refused;
  }
}

// Sends links, and before them the session of each site of theirs that was handed over from this
// browser and Scia still holds, as it is now. What becomes of it never stops the links. Not for a
// private window: its sign-ins are not those the extension reads.
export async function sendLinks(
  pairing: Pairing,
  urls: readonly string[],
  referrer: string | undefined,
  browser: Browser = thisBrowser(),
): Promise<SendOutcome> {
  const sites = new Set(urls.map(siteOfLink));
  if (browser.cookies !== undefined && sites.size > (sites.has(undefined) ? 1 : 0)) {
    const signal = AbortSignal.timeout(RENEW_LIMIT_MS);
    const inTime: Browser = {
      ...browser,
      fetch: (url, init) => browser.fetch(url, { ...init, signal }),
    };
    for (const site of await handedSites()) {
      if (sites.has(site)) await handOver(pairing, site, SessionIntent.Renew, inTime);
    }
  }
  return sendToScia(pairing, urls, referrer, browser.fetch);
}
