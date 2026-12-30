import { createServer, type RequestListener, type ServerResponse } from 'node:http';
import { createServer as createSecureServer } from 'node:https';
import type { AddressInfo } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';

export interface RangeServerOptions {
  readonly body: Buffer;
  // Served over https with this key and certificate; over http without.
  readonly tls?: { readonly key: string; readonly cert: string };
  // False for a host that ignores Range and always sends the whole file.
  readonly ranges?: boolean;
  // False for a host that does not say how big the file is.
  readonly announcesLength?: boolean;
  readonly chunkBytes?: number;
  readonly chunkDelayMs?: number;
  // Sends this many bytes of each body, then holds the rest until `release()`: a download a spec
  // keeps unfinished while it acts, however slow the machine (#311). A host that only sends
  // slowly loses to a slow spec (.claude/gotchas/specs.md).
  readonly holdAfterBytes?: number;
  // Holds every body on a link once that link has sent this many bytes in all, until `release()`.
  // A link given again is a new link and is held anew: a spec expires each link in turn with the
  // download unfinished (#469). It counts the bytes `sentOn` counts.
  readonly holdEachLinkAfterBytes?: number;
  readonly fileName?: string;
  // Cuts this many transfers, each after `dropAfterBytes` of its body.
  readonly drops?: number;
  readonly dropAfterBytes?: number;
  // Answers every request with this status and no body.
  readonly status?: number;
  // Answers its first requests with these statuses and no body, one each.
  readonly refusals?: readonly number[];
  // The `Location` of every answer with a status.
  readonly location?: string;
  // Sends this many bodies at once, and answers any other request with a 503, as Bunkr's file
  // servers do (#579).
  readonly atOnce?: number;
  // Busy for this long from its first request on: a 503 to every request until then, each saying to
  // come back after `retryAfter` (#656).
  readonly busyForMs?: number;
  // Busy so for all but the first byte: a link that says what the file is, and gives none of it yet.
  readonly firstByteWhileBusy?: boolean;
  // The `Retry-After` of every 503.
  readonly retryAfter?: string;
  // Answers 403 and no body to a link — a path and query — this does not accept: as Bunkr's file
  // servers answer one their signing service did not sign (#398), or as a host that signs with a
  // cookie answers a request without it (#882).
  readonly accepts?: (link: string, cookie: string | undefined) => boolean;
  // Answers every request but the first byte's with this status and no body: a link that says
  // what the file is, and gives none of it.
  readonly refusesRanges?: number;
  // Answers this many requests for a range other than the first byte with 204 No Content,
  // as a direct link of AllDebrid did while the service was, most likely, still fetching the
  // file from its hoster (#65).
  readonly noContent?: number;
  // Answers this many requests for the first byte with a 200 that carries that one byte, as
  // the same link did once: read as it stands, the file is one byte long (#65).
  readonly firstByteAs200?: number;
  // Answers the first byte as a range, then every other range with the whole file and a 200: a
  // host that stopped serving ranges after it said it did.
  readonly ignoresRangesAfterProbe?: boolean;
  // What the host answers a range other than the first byte with, in place of the range asked: its
  // first byte and the one after its last, and what it says of it, when not what it sends — null for
  // a host that says nothing. Undefined for a range answered as asked.
  readonly answersRange?: (wanted: {
    readonly start: number;
    readonly end: number;
  }) => { readonly start: number; readonly end: number; readonly said?: string | null } | undefined;
  // The Content-Type of every answer with a body: a page is `text/html`.
  readonly contentType?: string;
  // Answers a web page to whoever asks as a browser, by a name that begins with "Mozilla/", as
  // SourceForge does (#867).
  readonly pageForBrowsers?: boolean;
  // The ETag of every answer with a body; `"v1"` if absent.
  readonly etag?: string;
  // A port of its own, for a host that comes back where it was; a free one if absent.
  readonly port?: number;
  // Holds each body to this speed, by the clock and not by a delay for each piece: a timer that
  // fires late would make the host slower than it says (#870).
  readonly bytesPerSecond?: number;
  // Holds all the bodies being sent to this speed together.
  readonly totalBytesPerSecond?: number;
  // What a request other than the first byte's is refused with, if it is: a status and no body, the
  // connection dropped before a byte, or no answer at all. `nth` counts those requests from 1,
  // `sending` is the bodies being sent as it comes, and `start` the first byte it asks.
  readonly refuses?: (request: {
    readonly nth: number;
    readonly sending: number;
    readonly start: number;
  }) => number | 'drop' | 'silence' | undefined;
}

export interface RangeServer {
  readonly url: string;
  // The Range header of every request received, in order.
  readonly ranges: (string | undefined)[];
  // The User-Agent, Referer, Accept-Encoding and Cookie of every request received, in order, with the
  // path and query it asked for.
  readonly asked: {
    readonly link: string | undefined;
    readonly range: string | undefined;
    readonly userAgent: string | undefined;
    readonly referer: string | undefined;
    readonly acceptEncoding: string | undefined;
    readonly cookie: string | undefined;
  }[];
  // Every link asked for so far — a path and query — expires, as a direct link a service gives
  // does after a while: what it is sending is cut, and it answers from now on with `answer` — a
  // status and no body, a web page, or an error written as JSON. A link asked for afterwards is good.
  expireLinks(answer: number | 'page' | 'json'): void;
  // The bytes of bodies sent on a link, by its path and query, but for the answers to a request for
  // its first byte: a host that serves no ranges answers one with the whole file.
  sentOn(link: string): number;
  // Puts another file at the same address: every answer from now on is of this one, and what is
  // being sent goes on with the old one, as a host that writes a new file in its place does.
  replaceWith(body: Buffer, etag: string): void;
  // Lets every held body go on, and holds none from now on.
  release(): void;
  close(): Promise<void>;
}

// How far behind its clock a host may catch up at once: timers fire late, by about 15 ms on Windows
// and by more on a loaded machine.
const CATCH_UP_MS = 250;

// Answers, for the bytes about to be sent, how long to wait first to keep to the speed.
function clockOf(bytesPerSecond: number): (bytes: number) => number {
  let free = performance.now();
  return (bytes) => {
    const now = performance.now();
    free = Math.max(free, now - CATCH_UP_MS) + (bytes * 1000) / bytesPerSecond;
    return free - now;
  };
}

async function send(
  response: ServerResponse,
  body: Buffer,
  options: RangeServerOptions,
  clocks: readonly ((bytes: number) => number)[],
  mayDrop: () => boolean,
  onSent: (count: number) => void,
  held: (sentOnResponse: number) => Promise<void> | undefined,
): Promise<void> {
  const chunkBytes = options.chunkBytes ?? (clocks.length > 0 ? 16 * 1024 : 64 * 1024);
  let sent = 0;
  const closed = new Promise((resolve) => response.once('close', resolve));
  while (sent < body.length && !response.destroyed) {
    const hold = held(sent);
    if (hold !== undefined) {
      if ((await Promise.race([hold.then(() => 'released'), closed])) !== 'released') return;
      continue;
    }
    if (sent >= (options.dropAfterBytes ?? 0) && mayDrop()) {
      response.destroy();
      return;
    }
    const chunk = body.subarray(sent, sent + chunkBytes);
    const waitMs = Math.max(0, ...clocks.map((clock) => clock(chunk.length)));
    if (waitMs > 0) await sleep(waitMs);
    // Before the write: counted after it, a piece the engine has already kept could be missing.
    sent += chunk.length;
    onSent(chunk.length);
    if (!response.write(chunk)) await new Promise((resolve) => response.once('drain', resolve));
    if (options.chunkDelayMs !== undefined) await sleep(options.chunkDelayMs);
  }
  response.end();
}

// A real HTTP host on a free local port: the adapters are proven against sockets, not mocks.
export async function startRangeServer(options: RangeServerOptions): Promise<RangeServer> {
  const ranges: (string | undefined)[] = [];
  const asked: RangeServer['asked'][number][] = [];
  let served = { body: options.body, etag: options.etag ?? '"v1"' };
  let drops = options.drops ?? 0;
  const mayDrop = () => {
    if (drops === 0) return false;
    drops -= 1;
    return true;
  };

  const refusals = [...(options.refusals ?? [])];
  let noContent = options.noContent ?? 0;
  let firstByteAs200 = options.firstByteAs200 ?? 0;
  const expired = new Map<string, number | 'page' | 'json'>();
  const answering = new Map<ServerResponse, string>();
  const sent = new Map<string, number>();
  let release: (() => void) | undefined;
  let holding: Promise<void> | undefined =
    options.holdAfterBytes === undefined && options.holdEachLinkAfterBytes === undefined
      ? undefined
      : new Promise<void>((resolve) => {
          release = resolve;
        });
  const heldOn =
    (link: string) =>
    (sentOnResponse: number): Promise<void> | undefined =>
      sentOnResponse >= (options.holdAfterBytes ?? Infinity) ||
      (sent.get(link) ?? 0) >= (options.holdEachLinkAfterBytes ?? Infinity)
        ? holding
        : undefined;

  let nth = 0;
  const together =
    options.totalBytesPerSecond === undefined ? [] : [clockOf(options.totalBytesPerSecond)];
  const clocks = () =>
    options.bytesPerSecond === undefined
      ? together
      : [clockOf(options.bytesPerSecond), ...together];

  let busyUntil: number | undefined;
  const isBusy = (firstByte: boolean) => {
    if (firstByte && options.firstByteWhileBusy === true) return false;
    busyUntil ??= performance.now() + (options.busyForMs ?? 0);
    return performance.now() < busyUntil;
  };

  const answer: RequestListener = (request, response) => {
    const link = request.url ?? '';
    ranges.push(request.headers.range);
    asked.push({
      link: request.url,
      range: request.headers.range,
      userAgent: request.headers['user-agent'],
      referer: request.headers.referer,
      acceptEncoding: request.headers['accept-encoding'],
      cookie: request.headers.cookie,
    });
    const firstByte = request.headers.range === 'bytes=0-0';
    const { cookie } = request.headers;
    const refused = options.accepts?.(link, cookie) === false ? 403 : undefined;
    if (!firstByte) nth += 1;
    const isBrowser = request.headers['user-agent']?.startsWith('Mozilla/') === true;
    const status =
      (options.pageForBrowsers === true && isBrowser ? 'page' : undefined) ??
      refusals.shift() ??
      options.status ??
      refused ??
      expired.get(link) ??
      (isBusy(firstByte) || answering.size >= (options.atOnce ?? Infinity) ? 503 : undefined) ??
      (firstByte
        ? undefined
        : (options.refusesRanges ??
          options.refuses?.({
            nth,
            sending: answering.size,
            start: Number(/^bytes=(\d+)-/.exec(request.headers.range ?? '')?.[1] ?? 0),
          })));
    if (status === 'silence') return;
    if (status === 'drop') {
      response.destroy();
      return;
    }
    if (status === 'page') {
      const page = Buffer.from('<!doctype html><title>This link has expired</title>');
      response
        .writeHead(200, { 'content-type': 'text/html', 'content-length': String(page.length) })
        .end(page);
      return;
    }
    if (status === 'json') {
      const error = Buffer.from('{"error":"This link has expired"}');
      response
        .writeHead(200, {
          'content-type': 'application/json',
          'content-length': String(error.length),
        })
        .end(error);
      return;
    }
    if (status !== undefined) {
      response
        .writeHead(status, {
          ...(status === 503 &&
            options.retryAfter !== undefined && { 'retry-after': options.retryAfter }),
          ...(options.location !== undefined && { location: options.location }),
        })
        .end();
      return;
    }
    answering.set(response, link);
    response.on('close', () => answering.delete(response));
    const counted = (count: number) => {
      if (!firstByte) sent.set(link, (sent.get(link) ?? 0) + count);
    };
    if (request.headers.range !== undefined && !firstByte && noContent > 0) {
      noContent -= 1;
      response.writeHead(204).end();
      return;
    }
    if (firstByte && firstByteAs200 > 0) {
      firstByteAs200 -= 1;
      response.writeHead(200, { 'content-length': '1' }).end(served.body.subarray(0, 1));
      return;
    }
    const headers: Record<string, string> = {
      etag: served.etag,
      ...(options.contentType === undefined ? {} : { 'content-type': options.contentType }),
    };
    if (options.fileName !== undefined) {
      headers['content-disposition'] = `attachment; filename="${options.fileName}"`;
    }
    const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range ?? '');
    if (
      range === null ||
      options.ranges === false ||
      (options.ignoresRangesAfterProbe === true && !firstByte)
    ) {
      if (options.announcesLength !== false) headers['content-length'] = String(served.body.length);
      response.writeHead(200, headers);
      void send(response, served.body, options, clocks(), mayDrop, counted, heldOn(link));
      return;
    }
    const wanted = {
      start: Number(range[1]),
      end: range[2] === '' ? served.body.length : Number(range[2]) + 1,
    };
    const answered = firstByte ? undefined : options.answersRange?.(wanted);
    const { start, end } = answered ?? wanted;
    if (start >= served.body.length) {
      response.writeHead(416, { 'content-range': `bytes */${String(served.body.length)}` }).end();
      return;
    }
    const slice = served.body.subarray(start, end);
    const said =
      answered?.said === undefined
        ? `bytes ${String(start)}-${String(start + slice.length - 1)}/${String(served.body.length)}`
        : answered.said;
    if (said !== null) headers['content-range'] = said;
    response.writeHead(206, { ...headers, 'content-length': String(slice.length) });
    void send(response, slice, options, clocks(), mayDrop, counted, heldOn(link));
  };
  const server =
    options.tls === undefined ? createServer(answer) : createSecureServer(options.tls, answer);

  await new Promise<void>((resolve) => server.listen(options.port ?? 0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `${options.tls === undefined ? 'http' : 'https'}://127.0.0.1:${String(port)}/files/sample.bin`,
    ranges,
    asked,
    expireLinks: (answer) => {
      for (const each of asked) expired.set(each.link ?? '', answer);
      for (const [response, link] of answering) {
        if (expired.has(link)) response.destroy();
      }
    },
    sentOn: (link) => sent.get(link) ?? 0,
    replaceWith: (next, etag) => {
      served = { body: next, etag };
    },
    release: () => {
      holding = undefined;
      release?.();
    },
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => {
          resolve();
        });
      }),
  };
}
