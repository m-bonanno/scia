import { EventEmitter } from 'node:events';
import type { RequestOptions } from 'node:http';
import { Readable } from 'node:stream';
import { HttpExecutor } from 'builder-util-runtime';

// A request of electron-updater's, which answers when the spec says so and never by itself.
export class HeldRequest extends EventEmitter {
  readonly path: string;
  readonly #respond: (response: unknown) => void;
  aborted = false;

  constructor(path: string, respond: (response: unknown) => void) {
    super();
    this.path = path;
    this.#respond = respond;
  }

  // As Electron's: `abort`, never `error`, so whoever waits for the answer goes on waiting.
  abort(): void {
    this.aborted = true;
    this.emit('abort');
  }

  // Sent as it is made: the spec has it already.
  end(): void {
    this.emit('finish');
  }

  // Answers also when it was aborted: a late answer.
  answer(body: string): void {
    this.#respond(Object.assign(Readable.from([body]), { statusCode: 200, headers: {} }));
  }
}

class HeldExecutor extends HttpExecutor<HeldRequest> {
  readonly #requests: HeldRequest[];

  constructor(requests: HeldRequest[]) {
    super();
    this.#requests = requests;
  }

  createRequest(options: RequestOptions, callback: (response: unknown) => void): HeldRequest {
    const request = new HeldRequest(options.path ?? '', callback);
    this.#requests.push(request);
    return request;
  }
}

// GitHub's releases, as electron-updater asks for them: every request of every updater, in order.
export function releasesHost() {
  const requests: HeldRequest[] = [];
  return { requests, http: () => new HeldExecutor(requests) };
}

export const releasesFeed = (version: string): string =>
  `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <entry>
    <link rel="alternate" type="text/html" href="https://github.com/someone/scia/releases/tag/v${version}"/>
    <title>v${version}</title>
    <content type="html">Notes</content>
  </entry>
</feed>`;

export const latestRelease = (version: string): string =>
  JSON.stringify({ tag_name: `v${version}` });

export const latestYml = (version: string): string => `version: ${version}
files:
  - url: Scia-Setup-${version}.exe
    sha512: c2NpYQ==
    size: 4
path: Scia-Setup-${version}.exe
sha512: c2NpYQ==
releaseDate: '2026-12-30T00:00:00.000Z'
`;
