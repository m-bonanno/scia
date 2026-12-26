import { randomBytes } from 'node:crypto';
import { isSigned, startBunkrServer } from '@scia/server/testing/bunkr-server.ts';
import { startRangeServer } from '@scia/server/testing/range-server.ts';
import type { Run } from './scia.ts';

const KIB = 1024;
export const ALBUM = 'Holiday 2026';
export const FILES = ['Day 1.mp4', 'Day 2.mp4', 'Day 3.mp4'] as const;

// An album of three files on Bunkr's stand-in (`--bunkr=`, docs/adr/0024), each served slowly by a
// file server that refuses a link not signed (#398): never Bunkr itself.
export async function slowAlbum(
  run: Run,
  bytes: number,
  chunkDelayMs: number,
  // Paths of the site answered with this status alone: a file it no longer has.
  status: Record<string, number> = {},
) {
  const hosts = await Promise.all(
    FILES.map(async () =>
      run.keep(
        await startRangeServer({
          body: randomBytes(bytes),
          accepts: isSigned,
          chunkBytes: 32 * KIB,
          chunkDelayMs,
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
          files: FILES.map((original, n) => ({
            id: String(101 + n),
            slug: `day-${String(n + 1)}`,
            original,
            link: hosts[n]?.url ?? '',
          })),
        },
      },
    }),
  );
  return { site, link: `${site.url}/a/AbCd12` };
}
