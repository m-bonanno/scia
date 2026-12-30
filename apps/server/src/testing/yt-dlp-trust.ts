import { readdir, readFile } from 'node:fs/promises';
import { createServer } from 'node:https';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { YtDlp } from '../yt-dlp.ts';
import { certificatesForYtDlp } from '../yt-dlp-certificates.ts';
import { recordingLogger, scratchFolder } from './scratch.ts';
import { type Served, type TestAuthority, testAuthority } from './self-signed.ts';

const GENERIC = fileURLToPath(new URL('./generic-yt-dlp.mjs', import.meta.url));
// A runner's first start of yt-dlp, which unpacks itself at each one.
const READ_LIMIT_MS = 90_000;
const A_DAY_MS = 24 * 60 * 60 * 1000;

export const WAYS = ['ordinary', 'browser'] as const;
export type Way = (typeof WAYS)[number];

export interface YtDlpTrust {
  // What yt-dlp made of a host: the title of its video, or why it was refused, in its own words.
  readonly good: string;
  readonly expired: string;
  readonly otherName: string;
  readonly unknown: string;
  // The certificates yt-dlp was given, and those it had unpacked of its own while it ran.
  readonly given: string;
  readonly carried: string;
  // What Scia logged meanwhile.
  readonly logged: readonly string[];
}

// A host of one video that waits to answer until what is under way has been looked at.
async function hostOf(served: Served, beforeAnswer: () => Promise<void> = () => Promise.resolve()) {
  const body = Buffer.alloc(1024);
  const server = createServer(served, (request, response) => {
    void beforeAnswer().then(() => {
      response.writeHead(200, { 'content-type': 'video/mp4', 'content-length': body.length });
      response.end(request.method === 'HEAD' ? undefined : body);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    url: `https://127.0.0.1:${String((server.address() as AddressInfo).port)}/clip.mp4`,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => {
          resolve();
        });
        server.closeAllConnections();
      }),
  };
}

// The list yt-dlp unpacks as it starts, under a folder of a name of its own in the run's.
async function carriedIn(run: string): Promise<string> {
  const unpacked = (await readdir(run)).find((name) => name.startsWith('_MEI'));
  if (unpacked === undefined) throw new Error('yt-dlp has unpacked nothing in its folder.');
  return readFile(join(run, unpacked, 'certifi', 'cacert.pem'), 'utf8');
}

// What the real yt-dlp accepts and refuses when Scia gives it the computer's certificates, `computer`
// (#938). In both of the ways it connects: each has a library of its own that checks a certificate.
export async function trustOfYtDlp({
  program,
  way,
  computer,
  authority,
}: {
  readonly program: string;
  readonly way: Way;
  readonly computer: readonly string[];
  readonly authority: TestAuthority;
}): Promise<YtDlpTrust> {
  const folder = await scratchFolder();
  const logger = recordingLogger();
  const certificatesOf = certificatesForYtDlp({ computer, logger });
  const reader = new YtDlp({
    command: process.execPath,
    prefix: [GENERIC, program, folder.path, way],
    timeoutMs: READ_LIMIT_MS,
    tempDir: folder.path,
    runPrefix: 'run-',
    certificates: () => certificatesOf(program),
    logger,
  });
  const madeOf = async (served: Served, beforeAnswer?: () => Promise<void>) => {
    const host = await hostOf(served, beforeAnswer);
    try {
      const found = await reader.read(host.url, new AbortController().signal);
      return found?.title ?? 'read, with no title';
    } catch (error) {
      return String((error as Error).cause);
    } finally {
      await host.close();
    }
  };

  try {
    let carried: Promise<string> | undefined;
    const good = await madeOf(authority.signs(), async () => {
      carried ??= readFile(join(folder.path, 'folder'), 'utf8').then(carriedIn);
      await carried.catch(() => undefined);
    });
    if (carried === undefined) throw new Error(`yt-dlp never asked the good host: ${good}`);
    return {
      good,
      carried: await carried,
      given: await readFile(join(folder.path, 'given.pem'), 'utf8').catch(() => ''),
      expired: await madeOf(authority.signs({ until: new Date(Date.now() - A_DAY_MS) })),
      otherName: await madeOf(authority.signs({ names: ['other.example'] })),
      unknown: await madeOf(testAuthority().signs()),
      logged: logger.lines,
    };
  } finally {
    await folder.remove();
  }
}
