import { PageFailure } from '@scia/core';
import { PageError } from './media-choice.ts';
import type { PageMedia, PagePost, PageReader } from './page-reader.ts';
import type { SiteSessions } from './site-sessions.ts';

// Facebook's and X's readers, once given a session, no longer say that one is asked for: a page the
// account may not see, or a session that ended, is a page they could not read.
const saysNoToTheAccount = ({ mendable, failure }: PageError) =>
  mendable || failure === PageFailure.Unreadable;

// Reads a page as anyone, and once more with the session the person handed over for its site, only
// where the site's refusal says that one may open it (docs/adr/0034). A title is read as anyone.
export class SessionReader implements PageReader {
  readonly #reader: PageReader;
  readonly #sessions: Pick<SiteSessions, 'lend'>;

  constructor(reader: PageReader, sessions: Pick<SiteSessions, 'lend'>) {
    this.#reader = reader;
    this.#sessions = sessions;
  }

  async read(url: string, signal: AbortSignal): Promise<PageMedia | PagePost | undefined> {
    let refusal: PageError;
    try {
      return await this.#reader.read(url, signal);
    } catch (error) {
      if (!(error instanceof PageError) || !error.mendable) throw error;
      refusal = error;
    }
    const lent = this.#sessions.lend(url);
    if (lent === undefined) throw refusal;
    const { cookies, forgotten } = lent;
    try {
      const found = await this.#reader.read(url, AbortSignal.any([signal, forgotten]), cookies);
      // Nothing to read, for a page that asked to sign in: never fetched as it stands, which would
      // save the site's sign-in page.
      if (found !== undefined && !forgotten.aborted) return found;
    } catch (error) {
      if (!forgotten.aborted) {
        if (!(error instanceof PageError) || !saysNoToTheAccount(error)) throw error;
        throw new PageError(PageFailure.SessionRefused, 'The site refused the session too.', {
          cause: refusal.cause,
        });
      }
    }
    // Forgotten meanwhile: as if it had never been held.
    throw refusal;
  }

  readTitle(url: string, signal: AbortSignal): Promise<string | undefined> {
    return this.#reader.readTitle(url, signal);
  }
}
