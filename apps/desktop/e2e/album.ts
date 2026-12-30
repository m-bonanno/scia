import { randomBytes } from 'node:crypto';
import { isSigned, startBunkrServer } from '@scia/server/testing/bunkr-server.ts';
import { startRangeServer } from '@scia/server/testing/range-server.ts';
import type { Run } from './scia.ts';

const KIB = 1024;
export const ALBUM = 'Holiday 2026';
export const FILES = ['Day 1.mp4', 'Day 2.mp4', 'Day 3.mp4'] as const;

interface AlbumOptions {
  // Of each file.
  readonly bytes: number;
  // Their names, three videos if absent.
  readonly names?: readonly string[];
  // Files still on their way until `release()`, once the engine has counted some of their bytes,
  // which it does every 256 KiB.
  readonly held?: boolean;
  // Files that go on filling, for a capture.
  readonly chunkDelayMs?: number;
  // Paths of the site answered with this status alone: a file it no longer has.
  readonly status?: Record<string, number>;
}

// An album of files on Bunkr's stand-in (`--bunkr=`, docs/adr/0024), each served by a file
// server that refuses a link not signed (#398): never Bunkr itself.
export async function albumOf(
  run: Run,
  { bytes, names = FILES, held = false, chunkDelayMs, status = {} }: AlbumOptions,
) {
  const hosts = await Promise.all(
    names.map(async () =>
      run.keep(
        await startRangeServer({
          body: randomBytes(bytes),
          accepts: isSigned,
          chunkBytes: 32 * KIB,
          ...(chunkDelayMs === undefined ? {} : { chunkDelayMs }),
          ...(held ? { holdAfterBytes: 256 * KIB } : {}),
        }),
      ),
    ),
  );
  const site = run.keep(
    await startBunkrServer({
      status,
      albums: {
        AbCd12: {
          title: ALBUM,
          files: names.map((original, n) => ({
            id: String(101 + n),
            slug: `day-${String(n + 1)}`,
            original,
            link: hosts[n]?.url ?? '',
          })),
        },
      },
    }),
  );
  const release = () => {
    for (const host of hosts) host.release();
  };
  return { site, link: `${site.url}/a/AbCd12`, release };
}
