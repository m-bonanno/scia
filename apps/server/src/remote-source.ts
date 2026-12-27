import { DownloadFailure } from '@scia/core';

export type RequestHeaders = Readonly<Record<string, string>>;

// What a host says of a file before a byte of it is fetched.
export interface RemoteFile {
  readonly totalBytes: number | null;
  readonly acceptsRanges: boolean;
  // The name the host gives the file, when it gives one.
  readonly fileName: string | undefined;
  // ETag or Last-Modified: the same file answers the same tomorrow, another file does not.
  readonly validator: string | null;
  // The host answered a web page (HTML), not a file.
  readonly isPage: boolean;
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
  probe(url: string, headers: RequestHeaders, signal: AbortSignal): Promise<RemoteFile>;
  // The bytes of `range`, or the whole file from its first byte when null. What is answered is
  // read at once, to its end or until the reader leaves the loop, which closes it: a body that
  // nobody starts to read is watched by nothing, and keeps its connection.
  open(
    url: string,
    headers: RequestHeaders,
    range: ByteRange | null,
    signal: AbortSignal,
  ): Promise<AsyncIterable<Uint8Array>>;
}

export class RemoteError extends Error {
  override readonly name = 'RemoteError';
  readonly failure: DownloadFailure;
  // Worth another attempt: a dropped connection, a busy host. A 404 is not.
  readonly retryable: boolean;
  readonly status: number | null;

  constructor(
    failure: DownloadFailure,
    retryable: boolean,
    message: string,
    options: ErrorOptions & { readonly status?: number } = {},
  ) {
    super(message, options);
    this.failure = failure;
    this.retryable = retryable;
    this.status = options.status ?? null;
  }
}

// The host's file is no longer the one the download began.
export class FileReplaced extends RemoteError {
  constructor() {
    super(DownloadFailure.Incomplete, false, 'The host replaced the file.');
  }
}

// What a host answers a request it would take with fewer of them under way: too many of them (429),
// or no place for another now (503), as Bunkr's file servers do from the third (#579). A site's page
// that says the same is `SiteBusy`: how long it asks to be left alone is its reader's to follow.
export function isBusy(error: unknown): boolean {
  return (
    error instanceof RemoteError &&
    error.failure === DownloadFailure.HttpStatus &&
    (error.status === 429 || error.status === 503)
  );
}

export class DiskError extends Error {
  override readonly name = 'DiskError';
}
