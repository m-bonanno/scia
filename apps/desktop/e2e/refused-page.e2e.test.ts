import { startRangeServer } from '@scia/server/testing/range-server.ts';
import { describe, expect, it } from 'vitest';
import { paste, rowOf, useRun } from './scia.ts';

describe('the real app and a page whose host refuses it', () => {
  const run = useRun();

  it('asks yt-dlp about it, then says what the host answered', async () => {
    const site = run.keep(await startRangeServer({ body: Buffer.alloc(0), status: 403 }));
    const { page } = await run.launch(await run.profile());

    await paste(page, site.url);

    const row = rowOf(page, 'sample.bin');
    await row.getByText('Reading the page…').waitFor({ timeout: 60_000 });
    await row.getByText('The server denies access to this file.').waitFor({ timeout: 60_000 });
    expect(site.asked).toHaveLength(1);
  });
});
