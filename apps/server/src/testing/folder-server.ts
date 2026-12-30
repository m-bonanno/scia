import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { resolve, sep } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

export interface FolderServerOptions {
  // What is served, by path under `/`.
  readonly root: string;
  // Paths answered 503 the first time each is asked.
  readonly failOnce?: readonly string[];
  // Paths whose connection is cut halfway through the body the first time each is asked.
  readonly cutOnce?: readonly string[];
  // How many bytes fewer, or more when it is below zero, than the range asked the host sends the
  // first `times` times one other than the first byte is asked, saying so.
  readonly missesRange?: { readonly by: number; readonly times: number };
  // The query each path is asked with, letter for letter: any other is answered 403, as a host
  // that signs its addresses does.
  readonly signature?: (path: string) => string;
  // The `Cookie` a path must be asked with, any other answered 403; undefined asks for none.
  readonly cookie?: (path: string) => string | undefined;
  // A wait before every answer.
  readonly delayMs?: number;
  // Requests past this many are counted and not answered until `release()`: a spec acts in the
  // middle of a stream however slowly the machine runs it.
  readonly holdAfter?: number;
}

export interface FolderServer {
  readonly url: string;
  // Every path asked, in order.
  readonly asked: string[];
  // The `Cookie` each came with.
  readonly cookies: { readonly path: string; readonly cookie: string | undefined }[];
  release(): void;
  close(): Promise<void>;
}

// A real HTTP host that serves a folder, and a Range of a file when asked one: the HLS specs fetch
// their pieces from it, over a socket.
export async function startFolderServer(options: FolderServerOptions): Promise<FolderServer> {
  const root = resolve(options.root);
  const asked: string[] = [];
  const cookies: FolderServer['cookies'][number][] = [];
  const failing = new Set(options.failOnce ?? []);
  const cutting = new Set(options.cutOnce ?? []);
  let missing = options.missesRange?.times ?? 0;
  const holding = Promise.withResolvers<undefined>();
  const server = createServer((request, response) => {
    void (async () => {
      let path: string;
      try {
        path = decodeURIComponent((request.url ?? '/').split('?')[0] ?? '/');
      } catch {
        response.writeHead(400).end();
        return;
      }
      asked.push(path);
      const { cookie } = request.headers;
      cookies.push({ path, cookie });
      if (options.holdAfter !== undefined && asked.length > options.holdAfter) {
        await holding.promise;
      }
      const query = (request.url ?? '').split('?')[1] ?? '';
      if (options.signature !== undefined && query !== options.signature(path)) {
        response.writeHead(403).end();
        return;
      }
      const wanted = options.cookie?.(path);
      if (wanted !== undefined && cookie !== wanted) {
        response.writeHead(403).end();
        return;
      }
      if (failing.delete(path)) {
        response.writeHead(503).end();
        return;
      }
      if (options.delayMs !== undefined) await sleep(options.delayMs);
      // A request may name a whole address (`GET http://host/../../x`), whose `..` no leading
      // slash stops.
      const file = resolve(root, path.replace(/^[/\\]+/, ''));
      if (!file.startsWith(`${root}${sep}`)) {
        response.writeHead(403).end();
        return;
      }
      let body: Buffer;
      try {
        body = await readFile(file);
      } catch {
        response.writeHead(404).end();
        return;
      }
      if (cutting.delete(path)) {
        response.writeHead(200, { 'content-length': body.length });
        response.write(body.subarray(0, body.length / 2), () => response.destroy());
        return;
      }
      const range = /^bytes=(\d+)-(\d+)$/.exec(request.headers.range ?? '');
      if (range === null) {
        response.writeHead(200, { 'content-length': body.length }).end(body);
        return;
      }
      const start = Number(range[1]);
      const firstByte = range[1] === '0' && range[2] === '0';
      const by = !firstByte && missing > 0 ? (options.missesRange?.by ?? 0) : 0;
      if (by !== 0) missing -= 1;
      const end = Math.min(Number(range[2]) - by, body.length - 1);
      response
        .writeHead(206, {
          'content-length': end - start + 1,
          'content-range': `bytes ${String(start)}-${String(end)}/${String(body.length)}`,
        })
        .end(body.subarray(start, end + 1));
    })();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address !== null ? address.port : 0;
  return {
    url: `http://127.0.0.1:${String(port)}`,
    asked,
    cookies,
    release: () => {
      holding.resolve(undefined);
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
