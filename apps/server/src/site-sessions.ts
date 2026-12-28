import { randomUUID } from 'node:crypto';
import {
  ApiErrorCode,
  type HeldSessions,
  type KeptSite,
  isOfSite,
  type SealedSession,
  type SessionCookie,
  sessionCookiesSchema,
  SessionIntent,
  SiteId,
  siteOfLink,
} from '@scia/contracts';
import { openSealed, signHeld } from '@scia/contracts/pairing';
import type { KeyVault } from './key-vault.ts';
import { describeFailure, type Logger } from './logger.ts';

export const NUMBER_LASTS_MS = 60_000;
// Far more than the cookies of any of the sites.
export const SESSION_MOST_CHARS = 64 * 1024;

export class SessionError extends Error {
  override readonly name = 'SessionError';
  readonly code: ApiErrorCode;
  constructor(code: ApiErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.code = code;
  }
}

export interface SiteSessionsDeps {
  readonly vault: KeyVault;
  // The code that pairs the extension: what it sends is sealed with a key made from it.
  readonly code: string;
  readonly logger: Logger;
  // A clock that never steps, in milliseconds.
  readonly now?: () => number;
}

type Cookies = readonly SessionCookie[];

// A session to read one page with, and what says that the person forgot its site meanwhile.
export interface LentSession {
  readonly cookies: Cookies;
  readonly forgotten: AbortSignal;
}

// Undefined for anything but cookies of the site's own. Why is not said: a parser quotes what it
// could not read, and this is a session.
function cookiesIn(text: string, site: SiteId): Cookies | undefined {
  if (text.length > SESSION_MOST_CHARS) return undefined;
  let read: unknown;
  try {
    read = JSON.parse(text);
  } catch {
    return undefined;
  }
  const { data } = sessionCookiesSchema.safeParse(read);
  return data?.every(({ domain }) => isOfSite(site, domain)) === true ? data : undefined;
}

// The sessions of the sites the person handed over through the extension (docs/adr/0034), in
// memory and in the vault. No cookie is ever logged, or given back to whoever calls.
export class SiteSessions {
  readonly #deps: SiteSessionsDeps;
  readonly #held: Map<SiteId, Cookies>;
  // What ends the reads a site's session was lent to, once the site is forgotten.
  readonly #lent = new Map<SiteId, AbortController>();
  // Kept, and not read back at this start.
  readonly #notRead: Set<SiteId>;
  // The numbers given out and not used, each with when it ends.
  readonly #numbers = new Map<string, number>();
  // Keeping and forgetting, one after the other: the last one asked is the one that stands.
  #changing: Promise<unknown> = Promise.resolve();

  private constructor(deps: SiteSessionsDeps, held: Map<SiteId, Cookies>, notRead: Set<SiteId>) {
    this.#deps = deps;
    this.#held = held;
    this.#notRead = notRead;
  }

  static async open(deps: SiteSessionsDeps): Promise<SiteSessions> {
    const held = new Map<SiteId, Cookies>();
    const notRead = new Set<SiteId>();
    await Promise.all(
      Object.values(SiteId).map(async (site) => {
        try {
          const kept = await deps.vault.read(site);
          if (kept === undefined) return;
          const cookies = cookiesIn(kept, site);
          if (cookies === undefined) {
            notRead.add(site);
            deps.logger.warn('session_not_read', { site });
          } else held.set(site, cookies);
        } catch (error) {
          notRead.add(site);
          deps.logger.warn('session_not_read', { site, error: describeFailure(error) });
        }
      }),
    );
    return new SiteSessions(deps, held, notRead);
  }

  held(): SiteId[] {
    return Object.values(SiteId).filter((site) => this.#held.has(site));
  }

  // For the person, who can forget also one that was not read.
  kept(): KeptSite[] {
    return Object.values(SiteId)
      .filter((site) => this.#held.has(site) || this.#notRead.has(site))
      .map((site) => ({ site, notRead: this.#notRead.has(site) }));
  }

  // For one read of the page at `url`; undefined when its site's session is not held.
  lend(url: string): LentSession | undefined {
    const site = siteOfLink(url);
    const cookies = site === undefined ? undefined : this.#held.get(site);
    if (site === undefined || cookies === undefined) return undefined;
    const lent = this.#lent.get(site) ?? new AbortController();
    this.#lent.set(site, lent);
    return { cookies, forgotten: lent.signal };
  }

  async offer(nonce: string): Promise<HeldSessions> {
    const now = this.#now();
    for (const [given, endsAt] of this.#numbers) if (endsAt <= now) this.#numbers.delete(given);
    const said = { sites: this.held(), number: randomUUID() };
    this.#numbers.set(said.number, now + NUMBER_LASTS_MS);
    return { ...said, signature: await signHeld(this.#deps.code, nonce, said) };
  }

  async take({ sealed, ...about }: SealedSession): Promise<void> {
    // Before any wait: whatever follows, the number is used, and a site forgotten from here on
    // is forgotten after this session was kept.
    const endsAt = this.#numbers.get(about.number);
    this.#numbers.delete(about.number);
    if (endsAt === undefined || endsAt <= this.#now()) {
      throw new SessionError(ApiErrorCode.Conflict, 'The number was used, or is not of now.');
    }
    await this.#oneAtATime(() => this.#take(about, sealed));
  }

  // Rejects when the vault would not let it go: the site is then still held, and said so.
  async forget(site: SiteId): Promise<void> {
    this.#numbers.clear();
    await this.#oneAtATime(async () => {
      await this.#deps.vault.remove(site);
      this.#held.delete(site);
      this.#lent.get(site)?.abort();
      this.#lent.delete(site);
      this.#notRead.delete(site);
      this.#deps.logger.info('session_forgotten', { site });
    });
  }

  async #take(about: Omit<SealedSession, 'sealed'>, sealed: string): Promise<void> {
    const { site, intent } = about;
    const text = await openSealed(this.#deps.code, about, sealed);
    const cookies = text === undefined ? undefined : cookiesIn(text, site);
    if (cookies === undefined) {
      throw new SessionError(ApiErrorCode.InvalidRequest, 'Not a session of this site.');
    }
    const before = this.#held.get(site);
    if (intent === SessionIntent.Renew && before === undefined) {
      throw new SessionError(ApiErrorCode.NotFound, 'Scia holds no session of this site.');
    }
    try {
      await this.#deps.vault.write(site, JSON.stringify(cookies));
    } catch (error) {
      this.#deps.logger.error('session_not_kept', { site, error: describeFailure(error) });
      await this.#putBack(site, before);
      throw new SessionError(ApiErrorCode.KeyNotKept, 'The session could not be kept.', {
        cause: error,
      });
    }
    this.#held.set(site, cookies);
    this.#notRead.delete(site);
    this.#deps.logger.info('session_kept', { site, intent });
  }

  // The write that failed may have reached the disk: a session nobody was told is held would be
  // there at the next start.
  async #putBack(site: SiteId, before: Cookies | undefined): Promise<void> {
    try {
      if (before === undefined) await this.#deps.vault.remove(site);
      else await this.#deps.vault.write(site, JSON.stringify(before));
    } catch (error) {
      this.#deps.logger.error('session_not_put_back', { site, error: describeFailure(error) });
    }
  }

  async #oneAtATime(change: () => Promise<void>): Promise<void> {
    const done = this.#changing.then(change);
    this.#changing = done.catch(() => undefined);
    await done;
  }

  #now(): number {
    return (this.#deps.now ?? (() => performance.now()))();
  }
}
