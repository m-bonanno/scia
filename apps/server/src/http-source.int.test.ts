import { randomBytes } from 'node:crypto';
import { createServer as createHttpServer } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import { type AddressInfo, createServer, type Server } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { DownloadFailure } from '@scia/core';
import { afterAll, afterEach, describe, expect, it, onTestFinished } from 'vitest';
import type { VisitorCookie } from './cookies.ts';
import { HttpSource } from './http-source.ts';
import { FileReplaced, RemoteError } from './remote-source.ts';
import {
  type RangeServer,
  type RangeServerOptions,
  startRangeServer,
} from './testing/range-server.ts';
import { until } from './testing/scratch.ts';
import { selfSigned } from './testing/self-signed.ts';

const MIB = 1024 * 1024;
const IDLE_MS = 150;

describe('HttpSource.open and a host that has no content for a range', () => {
  const source = new HttpSource('scia-test');
  afterAll(() => {
    source.close();
  });

  it('answers a 204 to a range with a refusal worth another attempt', async () => {
    const server = await startRangeServer({ body: randomBytes(MIB), noContent: 1 });

    const failure = await source
      .open(server.url, {}, { start: 1024, end: 2048 }, new AbortController().signal)
      .catch((error: unknown) => error);
    await server.close();

    expect(failure).toBeInstanceOf(RemoteError);
    expect(failure).toMatchObject({
      status: 204,
      retryable: true,
      failure: DownloadFailure.HttpStatus,
    });
  });
});

describe('HttpSource.open and a host that answers another range', () => {
  const source = new HttpSource('scia-test');
  const body = randomBytes(MIB);
  let server: RangeServer | undefined;

  afterEach(async () => {
    await server?.close();
    server = undefined;
  });
  afterAll(() => {
    source.close();
  });

  async function asked(answersRange: RangeServerOptions['answersRange']) {
    server = await startRangeServer({ body, ...(answersRange && { answersRange }) });
    const stream = await source.open(
      server.url,
      {},
      { start: 1024, end: 2048 },
      new AbortController().signal,
    );
    const chunks: Uint8Array[] = [];
    for await (const chunk of stream) chunks.push(chunk);
    return Buffer.concat(chunks);
  }
  const refused = { retryable: true, failure: DownloadFailure.Incomplete };

  it.each([
    ['one that starts before it', { start: 0, end: 1024 }],
    ['one that starts after it', { start: 1025, end: 2048 }],
    ['one it does not say', { start: 1024, end: 2048, said: null }],
  ])('refuses %s, worth another attempt', async (_name, answered) => {
    const failure = await asked(() => answered).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(RemoteError);
    expect(failure).toMatchObject(refused);
  });

  it.each([
    ['shorter', { start: 1024, end: 1500 }],
    ['longer', { start: 1024, end: 4096 }],
    ['said with no size of the file', { start: 1024, end: 2048, said: 'bytes 1024-2047' }],
    ['said with an equals sign', { start: 1024, end: 2048, said: 'bytes=1024-2047/1048576' }],
  ])('reads one that starts where it was asked: %s', async (_name, answered) => {
    const read = await asked(() => answered);

    expect(Buffer.compare(read, body.subarray(answered.start, answered.end))).toBe(0);
  });
});

describe('HttpSource.open and a host that replaced the file (#628)', () => {
  const source = new HttpSource('scia-test');
  const signal = new AbortController().signal;
  let server: RangeServer | undefined;

  afterEach(async () => {
    await server?.close();
    server = undefined;
  });
  afterAll(() => {
    source.close();
  });

  const ask = async (known: { readonly totalBytes?: number | null }) => {
    server = await startRangeServer({ body: randomBytes(2048) });
    return source.open(server.url, {}, { start: 1024, end: 1100, ...known }, signal);
  };

  it.each([
    ['a larger one', 2000],
    ['a smaller one', 4096],
  ])('refuses a range of another file, for %s', async (_name, totalBytes) => {
    const failure = await ask({ totalBytes }).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(FileReplaced);
    expect(failure).toMatchObject({ retryable: false, failure: DownloadFailure.Incomplete });
  });

  it('says so of a file too small to have the range, which the host refuses', async () => {
    server = await startRangeServer({ body: randomBytes(2048) });

    await expect(
      source.open(server.url, {}, { start: 3000, end: 3100, totalBytes: 4096 }, signal),
    ).rejects.toBeInstanceOf(FileReplaced);
  });

  it.each([
    ['the size it had', { totalBytes: 2048 }],
    ['a size not known', { totalBytes: null }],
    ['a size nobody asks about', {}],
  ])('reads a range of a file of %s', async (_name, known) => {
    let read = 0;
    for await (const chunk of await ask(known)) read += chunk.byteLength;

    expect(read).toBe(76);
  });
});

describe('HttpSource.probe and a range that says only the size', () => {
  it('counts on no ranges of a host whose 206 names none ("bytes */5000")', async () => {
    const source = new HttpSource('scia-test');
    const odd = createHttpServer((_request, response) => {
      response.writeHead(206, { 'content-range': 'bytes */5000' }).end('x');
    });
    await new Promise<void>((resolve) => odd.listen(0, '127.0.0.1', resolve));
    const { port } = odd.address() as AddressInfo;

    try {
      await expect(
        source.probe(`http://127.0.0.1:${String(port)}/`, {}, AbortSignal.timeout(2000)),
      ).resolves.toMatchObject({ totalBytes: null, acceptsRanges: false });
    } finally {
      source.close();
      odd.close();
    }
  });
});

describe('HttpSource.open and a host that goes silent', () => {
  const source = new HttpSource('scia-test', { idleTimeoutMs: IDLE_MS });
  const signal = new AbortController().signal;
  let server: RangeServer | undefined;
  let mute: Server | undefined;

  afterEach(async () => {
    await server?.close();
    server = undefined;
    mute?.close();
    mute = undefined;
  });
  afterAll(() => {
    source.close();
  });

  it('does not take a reader that stays away between two reads for a silent host', async () => {
    const body = randomBytes(MIB);
    server = await startRangeServer({ body });

    const stream = await source.open(server.url, {}, { start: 0, end: body.length }, signal);
    const chunks: Uint8Array[] = [];
    for await (const chunk of stream) {
      chunks.push(chunk);
      // What a speed limit has a connection do, for longer than a host may stay silent. The
      // pause is the case itself, not a wait for something to happen.
      // eslint-disable-next-line scia/no-fixed-sleep -- the case itself: a connection silent
      if (chunks.length === 1) await sleep(IDLE_MS * 4);
    }

    expect(Buffer.compare(Buffer.concat(chunks), body)).toBe(0);
    expect(server.ranges).toHaveLength(1);
  });

  it('gives up on a host that stops sending in the middle of a file', async () => {
    server = await startRangeServer({
      body: randomBytes(64 * 1024),
      chunkBytes: 1024,
      chunkDelayMs: IDLE_MS * 20,
    });

    const stream = await source.open(server.url, {}, null, signal);
    const read = async () => {
      let bytes = 0;
      for await (const chunk of stream) bytes += chunk.byteLength;
      return bytes;
    };

    await expect(read()).rejects.toThrow('The host stopped answering.');
  });

  it('says when a name is only the end of the address it was redirected to (#851)', async () => {
    const named = await startRangeServer({ body: randomBytes(64), fileName: 'film.mkv' });
    const unnamed = await startRangeServer({ body: randomBytes(64) });
    onTestFinished(async () => {
      await Promise.all([named.close(), unnamed.close()]);
    });
    const redirecting = createHttpServer((request, response) => {
      response
        .writeHead(302, { location: request.url === '/named' ? named.url : unnamed.url })
        .end();
    });
    mute = redirecting;
    await new Promise<void>((resolve) => redirecting.listen(0, '127.0.0.1', resolve));
    const { port } = redirecting.address() as AddressInfo;
    const probed = async (path: string) => {
      const file = await source.probe(`http://127.0.0.1:${String(port)}${path}`, {}, signal);
      return [file.fileName, file.isNamedByAddress];
    };

    expect(await probed('/named')).toEqual(['film.mkv', undefined]);
    expect(await probed('/unnamed')).toEqual(['sample.bin', true]);
  });

  it('gives up on a host that takes the request and never answers it', async () => {
    const listening = createServer(() => undefined);
    mute = listening;
    await new Promise<void>((resolve) => listening.listen(0, '127.0.0.1', resolve));
    const { port } = listening.address() as AddressInfo;

    const failure = await source
      .open(`http://127.0.0.1:${String(port)}/file.bin`, {}, null, signal)
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(RemoteError);
    expect((failure as RemoteError).failure).toBe(DownloadFailure.Network);
    expect((failure as RemoteError).retryable).toBe(true);
  });

  it('closes the connection of a range it refuses, whose body never comes', async () => {
    let open = false;
    const listening = createServer((socket) => {
      open = true;
      socket.on('close', () => {
        open = false;
      });
      socket.on('error', () => undefined);
      socket.once('data', () => {
        socket.write(
          'HTTP/1.1 206 Partial Content\r\nContent-Range: bytes 0-9/99\r\nContent-Length: 10\r\n\r\n',
        );
      });
    });
    mute = listening;
    await new Promise<void>((resolve) => listening.listen(0, '127.0.0.1', resolve));
    const { port } = listening.address() as AddressInfo;

    const failure = await source
      .open(`http://127.0.0.1:${String(port)}/file.bin`, {}, { start: 10, end: 20 }, signal)
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(RemoteError);
    await until(() => !open, 2000);
  });

  it('says a certificate is not valid, and that asking again would not help (#860)', async () => {
    const site = createHttpsServer(selfSigned(), (_request, response) =>
      response.end('never read'),
    );
    mute = site;
    await new Promise<void>((resolve) => site.listen(0, '127.0.0.1', resolve));
    const { port } = site.address() as AddressInfo;

    await expect(
      source.probe(`https://127.0.0.1:${String(port)}/`, {}, AbortSignal.timeout(2000)),
    ).rejects.toMatchObject({ failure: DownloadFailure.Certificate, retryable: false });
  });

  // The last goes round in a circle.
  it.each(['http://[bad', 'http://', 'ftp://127.0.0.1/file', '/again'])(
    'refuses a redirect to %s with what its host answered, and the engine goes on',
    async (location) => {
      const redirecting = createHttpServer((_request, response) => {
        response.writeHead(302, { location }).end();
      });
      mute = redirecting;
      await new Promise<void>((resolve) => redirecting.listen(0, '127.0.0.1', resolve));
      const { port } = redirecting.address() as AddressInfo;

      await expect(
        source.probe(`http://127.0.0.1:${String(port)}/`, {}, AbortSignal.timeout(2000)),
      ).rejects.toMatchObject({
        failure: DownloadFailure.HttpStatus,
        status: 302,
        retryable: false,
      });
    },
  );

  it('closes the connection of a redirect whose body never comes, and follows it all the same', async () => {
    const body = randomBytes(64 * 1024);
    const target = await startRangeServer({ body });
    server = target;
    let redirectOpen = false;
    // Announces a body with its redirect and never sends it.
    const redirecting = createServer((socket) => {
      redirectOpen = true;
      socket.on('close', () => {
        redirectOpen = false;
      });
      socket.on('error', () => undefined);
      socket.once('data', () => {
        socket.write(`HTTP/1.1 302 Found\r\nLocation: ${target.url}\r\nContent-Length: 10\r\n\r\n`);
      });
    });
    mute = redirecting;
    await new Promise<void>((resolve) => redirecting.listen(0, '127.0.0.1', resolve));
    const { port } = redirecting.address() as AddressInfo;

    const stream = await source.open(`http://127.0.0.1:${String(port)}/file.bin`, {}, null, signal);
    const chunks: Uint8Array[] = [];
    for await (const chunk of stream) chunks.push(chunk);

    expect(Buffer.compare(Buffer.concat(chunks), body)).toBe(0);
    await until(() => !redirectOpen, 2000);
  });
});

describe("HttpSource and a visitor's cookies (#882)", () => {
  const source = new HttpSource('scia-test');
  const signal = new AbortController().signal;
  const body = randomBytes(1024);
  const HERE: VisitorCookie = {
    name: 'spec-visitor',
    value: 'spec-0000',
    domain: '127.0.0.1',
    path: '/',
    secure: false,
    hostOnly: true,
    expires: null,
  };
  const closing: (() => Promise<void>)[] = [];
  afterEach(async () => {
    await Promise.all(closing.splice(0).map((close) => close()));
  });
  afterAll(() => {
    source.close();
  });

  async function host(options: Partial<RangeServerOptions> = {}) {
    const server = await startRangeServer({ body, ...options });
    closing.push(() => server.close());
    return server;
  }
  // A host that sends every request to `location`, and what cookie each came with.
  async function redirectingTo(location: string) {
    const cookies: (string | undefined)[] = [];
    const server = createHttpServer((request, response) => {
      cookies.push(request.headers.cookie);
      response.writeHead(302, { location }).end();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    closing.push(
      () =>
        new Promise((resolve) => {
          server.closeAllConnections();
          server.close(() => {
            resolve();
          });
        }),
    );
    const { port } = server.address() as AddressInfo;
    return { url: `http://127.0.0.1:${String(port)}/file.bin`, cookies };
  }
  const WAYS: Record<string, (url: string, cookies?: readonly VisitorCookie[]) => Promise<void>> = {
    probe: async (url, cookies) => {
      await source.probe(url, {}, signal, cookies);
    },
    open: async (url, cookies) => {
      const chunks: Uint8Array[] = [];
      for await (const chunk of await source.open(url, {}, null, signal, cookies))
        chunks.push(chunk);
      expect(Buffer.concat(chunks)).toHaveLength(body.length);
    },
  };

  describe.each(Object.keys(WAYS))('%s', (way) => {
    const ask = WAYS[way]!;

    it('sends them to the address they are for, and on a redirect inside their domain', async () => {
      const file = await host();
      const redirecting = await redirectingTo(file.url);

      await ask(redirecting.url, [HERE]);

      expect(redirecting.cookies).toEqual(['spec-visitor=spec-0000']);
      expect(file.asked.map(({ cookie }) => cookie)).toEqual(['spec-visitor=spec-0000']);
    });

    it('sends none to a host a redirect leads to outside their domain', async () => {
      const file = await host();
      const redirecting = await redirectingTo(file.url.replace('127.0.0.1', 'localhost'));

      await ask(redirecting.url, [HERE]);

      expect(redirecting.cookies).toEqual(['spec-visitor=spec-0000']);
      expect(file.asked.map(({ cookie }) => cookie)).toEqual([undefined]);
    });

    it('sends no cookie header where there is none for the address', async () => {
      const file = await host();

      await ask(file.url);
      await ask(file.url, []);
      await ask(file.url, [{ ...HERE, domain: 'localhost' }]);

      expect(file.asked.map(({ cookie }) => cookie)).toEqual([undefined, undefined, undefined]);
    });
  });

  it('sends them each time a probe asks', async () => {
    const empty = await host({ body: Buffer.alloc(0) });
    const oneByte = await host({ firstByteAs200: 1 });

    await source.probe(empty.url, {}, signal, [HERE]);
    await source.probe(oneByte.url, {}, signal, [HERE]);

    for (const { asked } of [empty, oneByte]) {
      expect(asked.map(({ cookie }) => cookie)).toEqual([
        'spec-visitor=spec-0000',
        'spec-visitor=spec-0000',
      ]);
    }
  });
});
