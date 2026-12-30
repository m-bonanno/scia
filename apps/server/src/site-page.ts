import { PageFailure } from '@scia/core';
import { PageError } from './media-choice.ts';

const READ_LIMIT_MS = 30_000;
// A page of Instagram was half a megabyte, LinkedIn's a sixth of one.
const MOST_PAGE_BYTES = 16 * 1024 * 1024;

export interface SitePageRequest {
  readonly headers: Readonly<Record<string, string>>;
  readonly redirect: 'manual' | 'follow';
  readonly signal: AbortSignal;
  readonly timeoutMs: number | undefined;
  readonly refusalOf: (response: Response) => PageError | undefined;
}

export function refusalOfStatus(status: number): PageError | undefined {
  if (status === 200) return undefined;
  if (status === 429 || (status >= 500 && status < 600)) {
    return new PageError(PageFailure.SiteBusy, 'Busy.');
  }
  return status === 404 || status === 410
    ? new PageError(PageFailure.VideoUnavailable, 'No such page.')
    : new PageError(PageFailure.Unreadable, `The site answered ${String(status)}.`);
}

// The text of a page that a reader of Scia's own asks for. Rejects with a PageError, or with the
// reason of `signal`.
export async function readSitePage(
  address: URL,
  { headers, redirect, signal, timeoutMs, refusalOf }: SitePageRequest,
): Promise<string> {
  try {
    const response = await fetch(address, {
      headers: { accept: 'text/html', ...headers },
      redirect,
      signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs ?? READ_LIMIT_MS)]),
    });
    const refusal = refusalOf(response);
    if (refusal !== undefined) {
      await response.body?.cancel();
      throw refusal;
    }
    const chunks: Uint8Array[] = [];
    let size = 0;
    const body = response.body as AsyncIterable<Uint8Array> | null;
    for await (const chunk of body ?? []) {
      size += chunk.byteLength;
      if (size > MOST_PAGE_BYTES) {
        throw new PageError(
          PageFailure.FormatUnsupported,
          'The page is larger than any Scia reads.',
        );
      }
      chunks.push(chunk);
    }
    return Buffer.concat(chunks).toString('utf8');
  } catch (error) {
    if (signal.aborted) throw signal.reason;
    if (error instanceof PageError) throw error;
    // No cause: the request may have carried a session.
    throw new PageError(PageFailure.SiteBusy, 'The site did not answer.');
  }
}
