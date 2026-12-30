import http, { type IncomingMessage } from 'node:http';
import https from 'node:https';
import type { Socket } from 'node:net';
import { TLSSocket } from 'node:tls';
import {
  DownloadFailure,
  FALLBACK_FILE_NAME,
  fileNameFromContentDisposition,
  fileNameFromUrl,
} from '@scia/core';
import { cookieHeader, type VisitorCookie } from './cookies.ts';
import {
  type ByteRange,
  FileReplaced,
  type RemoteFile,
  RemoteError,
  type RemoteSource,
  type RequestHeaders,
  retryAfterOf,
} from './remote-source.ts';

const REDIRECTS = new Set([301, 302, 303, 307, 308]);
const MAX_REDIRECTS = 10;
// A host is dead when it has not answered a request this long after it was made, or when a
// read has waited this long for more of a body: the segment tries again.
const IDLE_TIMEOUT_MS = 30_000;
const silent = () => Object.assign(new Error('The host stopped answering.'), { code: 'ETIMEDOUT' });
// Answers that say "not now" rather than "no". A 204 to a range is one of them: a direct link
// of AllDebrid answered it for parts of a file the service had, most likely, not fetched from
// its hoster yet, and answered the same ranges a moment later (#65).
const BUSY = new Set([204, 408, 425, 429]);
const PAGE = /^\s*(text\/html|application\/xhtml\+xml)\s*(;|$)/i;

interface Answer {
  readonly response: IncomingMessage;
  readonly url: string;
  readonly redirected: boolean;
}

const isWeb = (url: URL) => url.protocol === 'http:' || url.protocol === 'https:';

// Node says why it refused a certificate on the connection it then closes, whatever the reason: its
// date, its name, who signed it.
const isUntrusted = (socket: Socket | null) =>
  socket instanceof TLSSocket && Boolean(socket.authorizationError);

function refusal(response: IncomingMessage): RemoteError {
  const status = response.statusCode ?? 0;
  return new RemoteError(
    DownloadFailure.HttpStatus,
    status >= 500 || BUSY.has(status),
    `The host answered ${String(status)}.`,
    { status, retryAfterMs: retryAfterOf(headerOf(response, 'retry-after')) },
  );
}

// The body, read with the host's silence timed only while a read is waiting for it. The time
// its reader stays away between two reads — a speed limit — is not the host's: timed on the
// socket, a connection held back for longer than the timeout would be cut and asked again.
async function* whileAnswering(
  response: IncomingMessage,
  idleTimeoutMs: number,
): AsyncGenerator<Uint8Array> {
  const chunks = response[Symbol.asyncIterator]() as AsyncIterator<Uint8Array>;
  try {
    for (;;) {
      const silence = setTimeout(() => {
        response.destroy(silent());
      }, idleTimeoutMs);
      const next = await chunks.next().finally(() => {
        clearTimeout(silence);
      });
      if (next.done === true) return;
      yield next.value;
    }
  } finally {
    // A reader that leaves before the end closes the connection.
    response.destroy();
  }
}

function headerOf(response: IncomingMessage, name: string): string | undefined {
  const value = response.headers[name];
  return Array.isArray(value) ? value[0] : value;
}

function byteCount(value: string | undefined): number | null {
  if (value === undefined) return null;
  const count = Number(value);
  return Number.isSafeInteger(count) && count >= 0 ? count : null;
}

// Its start alone, however the rest is written: some hosts leave the size out.
function startOfContentRange(value: string | undefined): number | null {
  return byteCount(/^bytes[\s=]+(\d+)-/i.exec(value?.trim() ?? '')?.[1]);
}

// A 416 says it with no range: "bytes */5000". In any other answer that form gives no file.
function totalOfContentRange(response: IncomingMessage): number | null {
  const said = response.statusCode === 416 ? /^bytes\s+\*\/(\d+)$/i : /^bytes\s+\d+-\d+\/(\d+)$/i;
  return byteCount(said.exec(headerOf(response, 'content-range')?.trim() ?? '')?.[1]);
}

// Node reads header bytes as Latin-1; hosts that send a UTF-8 name unencoded arrive garbled.
function headerText(value: string): string {
  const utf8 = Buffer.from(value, 'latin1').toString('utf8');
  return utf8.includes('�') ? value : utf8;
}

function nameOf(answer: Answer): Pick<RemoteFile, 'fileName' | 'isNamedByAddress'> {
  const disposition = headerOf(answer.response, 'content-disposition');
  const named =
    disposition === undefined ? undefined : fileNameFromContentDisposition(headerText(disposition));
  if (named !== undefined) return { fileName: named };
  // "download.php?id=5" that lands on "…/setup.exe": the second is the file's name.
  const landed = answer.redirected ? fileNameFromUrl(answer.url) : FALLBACK_FILE_NAME;
  return landed === FALLBACK_FILE_NAME
    ? { fileName: undefined }
    : { fileName: landed, isNamedByAddress: true };
}

export class HttpSource implements RemoteSource {
  readonly #userAgent: string;
  readonly #agents = {
    http: new http.Agent({ keepAlive: true }),
    https: new https.Agent({ keepAlive: true }),
  };

  readonly #idleTimeoutMs: number;

  constructor(userAgent: string, options: { readonly idleTimeoutMs?: number } = {}) {
    this.#userAgent = userAgent;
    this.#idleTimeoutMs = options.idleTimeoutMs ?? IDLE_TIMEOUT_MS;
  }

  async probe(
    url: string,
    headers: RequestHeaders,
    signal: AbortSignal,
    cookies: readonly VisitorCookie[] = [],
  ): Promise<RemoteFile> {
    // HEAD is refused or wrong on many hosts; the first byte of a GET says the same and more.
    let answer = await this.#get(url, { ...headers, range: 'bytes=0-0' }, signal, cookies);
    if (answer.response.statusCode === 416) {
      // An empty file has no first byte to give.
      answer.response.destroy();
      answer = await this.#get(url, headers, signal, cookies);
    } else if (
      answer.response.statusCode === 200 &&
      byteCount(headerOf(answer.response, 'content-length')) === 1
    ) {
      // A 200 is the whole file; one that carries only the byte asked is a range answered with
      // the wrong status, and its length is not the file's: the length is asked without a range
      // (#65). A file of one byte answers the same twice.
      answer.response.destroy();
      answer = await this.#get(url, headers, signal, cookies);
    }
    const { response } = answer;
    const contentType = headerOf(response, 'content-type') ?? null;
    response.destroy();
    const status = response.statusCode ?? 0;
    if (status !== 200 && status !== 206) throw refusal(response);
    const totalBytes =
      status === 206
        ? totalOfContentRange(response)
        : byteCount(headerOf(response, 'content-length'));
    return {
      totalBytes,
      acceptsRanges: status === 206 && totalBytes !== null,
      ...nameOf(answer),
      validator: headerOf(response, 'etag') ?? headerOf(response, 'last-modified') ?? null,
      isPage: PAGE.test(contentType ?? ''),
      contentType,
      url: answer.url,
    };
  }

  async open(
    url: string,
    headers: RequestHeaders,
    range: ByteRange | null,
    signal: AbortSignal,
    cookies: readonly VisitorCookie[] = [],
  ): Promise<AsyncIterable<Uint8Array>> {
    const ranged =
      range === null
        ? headers
        : { ...headers, range: `bytes=${String(range.start)}-${String(range.end - 1)}` };
    const { response } = await this.#get(url, ranged, signal, cookies);
    const total = totalOfContentRange(response);
    if (total !== null && total !== (range?.totalBytes ?? total)) {
      response.destroy();
      throw new FileReplaced();
    }
    const status = response.statusCode ?? 0;
    const expected = range === null ? 200 : 206;
    if (status !== expected) {
      response.destroy();
      // A 200 to a range means the host stopped serving ranges: nothing a retry can mend.
      throw status === 200
        ? new RemoteError(DownloadFailure.HttpStatus, false, 'The host ignored the range.', {
            status,
          })
        : refusal(response);
    }
    // Another range's bytes would be written where the ones asked go, the file damaged with nothing
    // said (#573). One that starts there and ends elsewhere is for its reader to count.
    if (
      range !== null &&
      startOfContentRange(headerOf(response, 'content-range')) !== range.start
    ) {
      response.destroy();
      throw new RemoteError(DownloadFailure.Incomplete, true, 'The host answered another range.');
    }
    return whileAnswering(response, this.#idleTimeoutMs);
  }

  close(): void {
    this.#agents.http.destroy();
    this.#agents.https.destroy();
  }

  #get(
    url: string,
    headers: RequestHeaders,
    signal: AbortSignal,
    cookies: readonly VisitorCookie[],
    redirects = 0,
  ): Promise<Answer> {
    return new Promise<Answer>((resolve, reject) => {
      const target = new URL(url);
      if (!isWeb(target)) {
        reject(new RemoteError(DownloadFailure.Network, false, 'Not an HTTP address.'));
        return;
      }
      const secure = target.protocol === 'https:';
      const cookie = cookieHeader(cookies, target);
      const request = (secure ? https : http).request(
        target,
        {
          method: 'GET',
          agent: secure ? this.#agents.https : this.#agents.http,
          signal,
          headers: {
            'user-agent': this.#userAgent,
            accept: '*/*',
            ...headers,
            ...(cookie === '' ? {} : { cookie }),
            // A compressed body would not match the ranges asked for. Last: the headers a site
            // asks for (a page's video) do not change it, however they spell it.
            'accept-encoding': 'identity',
          },
        },
        (response) => {
          clearTimeout(silence);
          const location = response.headers.location;
          if (!REDIRECTS.has(response.statusCode ?? 0) || location === undefined) {
            resolve({ response, url: target.href, redirected: redirects > 0 });
            return;
          }
          // Closed, not drained: a body that was announced and never comes would keep the
          // connection for good, now that nothing times a socket nobody reads.
          response.destroy();
          // Refused here: thrown in this callback, it would end the engine.
          const next = URL.parse(location, target.href);
          if (redirects >= MAX_REDIRECTS || next === null || !isWeb(next)) {
            reject(refusal(response));
            return;
          }
          resolve(this.#get(next.href, headers, signal, cookies, redirects + 1));
        },
      );
      const silence = setTimeout(() => {
        request.destroy(silent());
      }, this.#idleTimeoutMs);
      request.on('error', (error) => {
        clearTimeout(silence);
        if (signal.aborted) reject(error);
        else if (isUntrusted(request.socket)) {
          reject(
            new RemoteError(DownloadFailure.Certificate, false, 'The certificate is not valid.', {
              cause: error,
            }),
          );
        } else {
          reject(
            new RemoteError(DownloadFailure.Network, true, 'The host could not be reached.', {
              cause: error,
            }),
          );
        }
      });
      request.end();
    });
  }
}
