import { randomBytes } from 'node:crypto';
import { startRangeServer } from '@scia/server/testing/range-server.ts';
import { describe, expect, it } from 'vitest';
import { paste, until, useRun } from './scia.ts';

const KIB = 1024;

// What the list says to a screen reader, through the region the selection speaks in too (#336).
describe('what the status region says of the list', () => {
  const run = useRun();

  it('says a download completed and one failed', async () => {
    // Under a segment's least size, so one connection: thirty-two chunks a tenth of a second
    // apart, listed before it completes — one that arrives completed is said as added only.
    const notes = run.keep(
      await startRangeServer({
        body: randomBytes(512 * KIB),
        fileName: 'notes.txt',
        chunkBytes: 16 * KIB,
        chunkDelayMs: 100,
      }),
    );
    const gone = run.keep(await startRangeServer({ body: Buffer.alloc(0), status: 404 }));
    const profile = await run.profile();
    const { page } = await run.launch(profile);
    // Each sentence is a node of its own, and the next takes its place: every one is collected.
    await page.locator('main > p[role="status"]').evaluate((region) => {
      const said: string[] = [];
      (window as unknown as { said: string[] }).said = said;
      new MutationObserver((records) => {
        for (const record of records)
          for (const node of record.addedNodes) said.push(node.textContent ?? '');
      }).observe(region, { childList: true });
    });

    await paste(page, notes.url, gone.url.replace(/sample\.bin$/, 'photos.zip'));

    const heard = () =>
      page.evaluate(() => (window as unknown as { said: string[] }).said.join(' '));
    await until(async () => {
      const said = await heard();
      return (
        said.includes('Completed: notes.txt.') && said.includes('Download failed: photos.zip.')
      );
    }, 15_000).catch(() => undefined);
    const said = await heard();
    expect(said).toContain('Download failed: photos.zip.');
    expect(said).toContain('Completed: notes.txt.');
  });
});
