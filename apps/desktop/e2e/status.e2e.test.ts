import { randomBytes } from 'node:crypto';
import { startRangeServer } from '@scia/server/testing/range-server.ts';
import { describe, expect, it } from 'vitest';
import { paste, toFront, until, useRun } from './scia.ts';

const KIB = 1024;

// What the list says to a screen reader, through the region the selection speaks in too (#336). It
// speaks with the window in front only, and Windows hides a covered window from its page (#612).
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
    const scia = await run.launch(profile);
    const { page } = scia;
    await toFront(scia);
    // Each sentence is a node of its own, and the next takes its place: every one is collected,
    // with each change of what hides the page, for a failure to show.
    await page.locator('main p[role="status"]').evaluate((region) => {
      const said: string[] = [];
      (window as unknown as { said: string[] }).said = said;
      new MutationObserver((records) => {
        for (const record of records)
          for (const node of record.addedNodes) said.push(node.textContent ?? '');
      }).observe(region, { childList: true });
      document.addEventListener('visibilitychange', () => {
        said.push(`[page ${document.visibilityState}]`);
      });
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

  // A modal dialog takes the rest of the page out of the accessibility tree: what the list says
  // while Settings is open is heard only from a region inside it. jsdom has no such tree, so the
  // spec reads Chromium's own.
  it('says what the list does while Settings is open, where a screen reader can reach it', async () => {
    // Twice as slow as above: completed well after Settings has opened.
    const notes = run.keep(
      await startRangeServer({
        body: randomBytes(512 * KIB),
        fileName: 'notes.txt',
        chunkBytes: 16 * KIB,
        chunkDelayMs: 200,
      }),
    );
    const profile = await run.profile();
    const scia = await run.launch(profile);
    const { page } = scia;
    await toFront(scia);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Accessibility.enable');

    await paste(page, notes.url);
    await page.getByRole('button', { name: 'Settings' }).click();
    await page.getByRole('dialog', { name: 'Settings' }).waitFor();

    // The sentence is in the page first, so that a tree without it means out of reach, not unsaid.
    const said = page.locator('[role="status"]', { hasText: 'Completed: notes.txt.' });
    await until(async () => (await said.count()) > 0, 20_000).catch(() => undefined);
    expect(await said.count()).toBeGreaterThan(0);
    // The nodes of the tree a screen reader reaches that say it: an inert one is pruned, or named
    // nothing.
    const reached = async () => {
      const { nodes } = (await cdp.send('Accessibility.getFullAXTree')) as {
        nodes: { ignored: boolean; name?: { value?: unknown } }[];
      };
      return nodes.filter(
        (node) =>
          !node.ignored &&
          typeof node.name?.value === 'string' &&
          node.name.value.includes('Completed: notes.txt.'),
      ).length;
    };
    await until(async () => (await reached()) > 0, 5_000).catch(() => undefined);
    expect(await page.getByRole('dialog', { name: 'Settings' }).isVisible()).toBe(true);
    expect(await reached()).toBeGreaterThan(0);
  });
});
