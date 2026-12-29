import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DownloadStatus } from '@scia/core';
import { startRangeServer } from '@scia/server/testing/range-server.ts';
import { describe, expect, it } from 'vitest';
import { downloadsOf, paste, rowOf, until, useRun } from './scia.ts';

const MIB = 1024 * 1024;

describe('a download whose host goes away (#724)', () => {
  const run = useRun();

  it('says that it waits, and completes whole by itself once the host is back', async () => {
    const profile = await run.profile();
    const body = randomBytes(4 * MIB + 7);
    const fileName = 'away.bin';
    const host = run.keep(await startRangeServer({ body, fileName, holdAfterBytes: 256 * 1024 }));
    const { page } = await run.launch(profile);
    await paste(page, host.url);
    await until(async () => ((await downloadsOf(page))[0]?.downloadedBytes ?? 0) > 0);

    await host.close();
    // Five attempts, a few seconds apart, come before the wait.
    await until(
      async () =>
        (await rowOf(page, fileName).innerText()).includes(
          'No answer from the server · Scia keeps trying',
        ),
      60_000,
    );

    run.keep(await startRangeServer({ body, fileName, port: Number(new URL(host.url).port) }));
    await until(
      async () => (await downloadsOf(page))[0]?.status === DownloadStatus.Completed,
      60_000,
    );
    expect(Buffer.compare(await readFile(join(profile.downloads, fileName)), body)).toBe(0);
  });
});
