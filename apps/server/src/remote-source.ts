import { DownloadFailure } from '@scia/core';
import type { VisitorCookie } from './cookies.ts';

export type RequestHeaders = Readonly<Record<string, string>>;

// What a host says of a file before a byte of it is fetched.
export interface RemoteFile {
  readonly totalBytes: number | null;
  readonly acceptsRanges: boolean;
  // The name the host gives the file, when it gives one.
  readonly fileName: string | undefined;
  // That name is only what the address it was redirected to ends with.
  readonly isNamedByAddress?: boolean;
  // ETag or Last-Modified: the same file answers the same tomorrow, another file does not.
  readonly validator: string | null;
  // The host answered a web page (HTML), not a file.
  readonly isPage: boolean;
  // Its `Content-Type`, when the host sends one.
  readonly contentType?: string | null;
  // Where the redirects ended, when the source says.
  readonly url?: string;
}

// [start, end), as a Segment.
export interface ByteRange {
  readonly start: number;
  readonly end: number;
  // The size of the whole file, as the host said it first: one that says another now serves
  // another file, whose bytes are not the ones asked (#628).
  readonly totalBytes?: number | null;
}

// The port a download reaches its bytes through. HttpSource is the one adapter today; a debrid
// service or an HLS playlist will be others (docs/adr/0001).
export interface RemoteSource {
  // `cookies` are those of the video of a page (docs/adr/0009, point 5): each address asked, a
  // redirect's included, is sent those meant for it alone.
  probe(
    url: string,
    headers: RequestHeaders,
    signal: AbortSignal,
    cookies?: readonly VisitorCookie[],
  ): Promise<RemoteFile>;
  // The bytes of `range`, or the whole file from its first byte when null. What is answered is
  // read at once, to its end or until the reader leaves the loop, which closes it: a body that
  // nobody starts to read is watched by nothing, and keeps its connection.
  open(
    url: string,
    headers: RequestHeaders,
    range: ByteRange | null,
    signal: AbortSignal,
    cookies?: readonly VisitorCookie[],
  ): Promise<AsyncIterable<Uint8Array>>;
}

export class RemoteError extends Error {
  override readonly name = 'RemoteError';
  readonly failure: DownloadFailure;
  // Worth another attempt: a dropped connection, a busy host. A 404 is not.
  readonly retryable: boolean;
  readonly status: number | null;
  // How long the host asked to be left alone, when it said.
  readonly retryAfterMs: number | undefined;

  constructor(
    failure: DownloadFailure,
    retryable: boolean,
    message: string,
    options: ErrorOptions & {
      readonly status?: number;
      readonly retryAfterMs?: number | undefined;
    } = {},
  ) {
    super(message, options);
    this.failure = failure;
    this.retryable = retryable;
    this.status = options.status ?? null;
    this.retryAfterMs = options.retryAfterMs;
  }
}

// The host's file is no longer the one the download began.
export class FileReplaced extends RemoteError {
  constructor() {
    super(DownloadFailure.Incomplete, false, 'The host replaced the file.');
  }
}

// What Node, and its `fetch`, say of a host they could not reach, or of a line that dropped. Not of one that answered
// something that will be the same tomorrow, such as a certificate nobody signed.
const UNANSWERED = new Set([
  ...['ECONNREFUSED', 'ECONNRESET', 'ECONNABORTED', 'EPIPE', 'ETIMEDOUT'],
  ...['ENOTFOUND', 'EAI_AGAIN', 'ENETDOWN', 'ENETUNREACH', 'EHOSTDOWN', 'EHOSTUNREACH'],
  ...['UND_ERR_SOCKET', 'UND_ERR_CONNECT_TIMEOUT'],
]);

// Nobody answered there, after every attempt: the host or the line is down, and waiting may mend it.
export function isUnanswered(error: unknown): boolean {
  if (!(error instanceof RemoteError) || !error.retryable || error.status !== null) return false;
  // `fetch` wraps what Node said in an error of its own.
  for (let { cause } = error as Error; cause instanceof Error; { cause } = cause) {
    if ('code' in cause && typeof cause.code === 'string') return UNANSWERED.has(cause.code);
  }
  return false;
}

// The first `most` bytes of an answer, whose connection is closed there.
export async function headOf(
  answer: Promise<AsyncIterable<Uint8Array>>,
  most: number,
  signal: AbortSignal,
): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  let read = 0;
  try {
    for await (const chunk of await answer) {
      chunks.push(chunk);
      read += chunk.byteLength;
      if (read >= most) break;
    }
  } catch (error) {
    if (error instanceof RemoteError || signal.aborted) throw error;
    throw new RemoteError(DownloadFailure.Network, true, 'The connection dropped.', {
      cause: error,
    });
  }
  return Buffer.concat(chunks).subarray(0, most);
}

// What a host answers a request it would take with fewer of them under way: too many of them (429),
// or no place for another now (503), as Bunkr's file servers do from the third (#579). A site's page
// that says the same is `SiteBusy`: how long it asks to be left alone is its reader's to follow.
export function isBusy(error: unknown): error is RemoteError {
  return (
    error instanceof RemoteError &&
    error.failure === DownloadFailure.HttpStatus &&
    (error.status === 429 || error.status === 503)
  );
}

// `Retry-After` as seconds, or as a date: a date is the system's clock by what it is, read once.
export function retryAfterOf(value: string | null | undefined): number | undefined {
  const text = value?.trim() ?? '';
  if (/^\d+$/.test(text)) return Number(text) * 1000;
  const at = Date.parse(text);
  return Number.isNaN(at) ? undefined : Math.max(0, at - Date.now());
}

export const RETRY_AFTER_LIMIT_MS = 60_000;

// How long a download waits before it asks its host again: Scia's own wait, or a busy host's when it
// asks longer (#656). Not at a first refusal, since the place Scia has just left may not be free yet,
// and not past a minute: a host that asks for more is asked as one that says nothing.
export function retryWaitMs(attempt: number, error: unknown, ownMs: number): number {
  const askedMs = (isBusy(error) ? error.retryAfterMs : undefined) ?? 0;
  return attempt === 1 || askedMs > RETRY_AFTER_LIMIT_MS ? ownMs : Math.max(ownMs, askedMs);
}

export class DiskError extends Error {
  override readonly name = 'DiskError';
}
